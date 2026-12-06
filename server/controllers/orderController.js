const crypto = require('crypto');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Delivery = require('../models/Delivery');
const Store = require('../models/Store');
const StoreProductPricing = require('../models/StoreProductPricing');
const { notifyNewOrder, notifyOrderCancel } = require('../utils/sellerNotifications');
const {
  attachFranchiseCommissionToOrder,
  postFranchiseCommissionOnComplete
} = require('../utils/franchiseCommission');

const generateOrderNumber = () => {
  const hex = crypto.randomBytes(3).toString('hex').toUpperCase();
  const suffix = Math.floor(100 + Math.random() * 900);
  return `ORD-${hex}${suffix}`;
};

const generateOtp = () => String(Math.floor(1000 + Math.random() * 9000));

const isTxnUnsupportedError = (err) =>
  /replica set|mongos|transaction numbers|transactions are not supported/i.test(
    String(err?.message || err || '')
  );

/** Run fn(session|null). Uses a transaction on replica set; falls back on standalone Mongo. */
const withOptionalTransaction = async (fn) => {
  let session = null;
  try {
    session = await mongoose.startSession();
    session.startTransaction();
    const result = await fn(session);
    await session.commitTransaction();
    return result;
  } catch (err) {
    if (session) {
      try {
        await session.abortTransaction();
      } catch {
        /* ignore */
      }
      try {
        session.endSession();
      } catch {
        /* ignore */
      }
      session = null;
    }
    if (isTxnUnsupportedError(err)) {
      // Standalone local Mongo — no multi-doc transactions
      return fn(null);
    }
    throw err;
  } finally {
    if (session) {
      try {
        session.endSession();
      } catch {
        /* ignore */
      }
    }
  }
};

const sessOpts = (session, extra = {}) => (session ? { ...extra, session } : { ...extra });

// POST /api/orders
const placeOrder = async (req, res, next) => {
  try {
    const {
      storeId,
      items,
      orderType = 'delivery',
      timeSlot,
      customerName,
      customerPhone,
      deliveryAddress,
      pincode = '201301',
      paymentMode = 'COD',
      customerId,
      deliveryFee: clientDeliveryFee,
      couponCode = '',
      discountAmount = 0,
      walletUsed = 0,
      paymentTxnId = '',
      razorpayOrderId = '',
      razorpayPaymentId = ''
    } = req.body;

    if (!storeId || !Array.isArray(items) || items.length === 0) {
      const err = new Error('storeId and items are required');
      err.statusCode = 400;
      throw err;
    }

    if (!customerName || !customerPhone || !deliveryAddress) {
      const err = new Error('customerName, customerPhone and deliveryAddress are required');
      err.statusCode = 400;
      throw err;
    }

    const { order, store } = await withOptionalTransaction(async (session) => {
      const storeQuery = Store.findById(storeId);
      if (session) storeQuery.session(session);
      const storeDoc = await storeQuery;
      if (!storeDoc) {
        const err = new Error('Fulfilling store not found');
        err.statusCode = 404;
        throw err;
      }
      if (!storeDoc.isOnline || storeDoc.status !== 'approved') {
        const err = new Error('Store is currently offline or unavailable');
        err.statusCode = 400;
        throw err;
      }

      const orderItems = [];
      let itemsTotal = 0;

      for (const item of items) {
        const quantity = Number(item.quantity) || 1;
        const productId = item.productId;

        const pricing = await StoreProductPricing.findOneAndUpdate(
          {
            storeId,
            productId,
            isAvailable: true,
            stockQuantity: { $gte: quantity }
          },
          { $inc: { stockQuantity: -quantity } },
          sessOpts(session, { new: true })
        );

        if (!pricing) {
          const err = new Error(`Out of stock: ${item.productName || item.name || productId}`);
          err.statusCode = 400;
          throw err;
        }

        const unitPrice = Number(item.unitPrice ?? item.price ?? pricing.price);
        const totalPrice = unitPrice * quantity;
        itemsTotal += totalPrice;

        orderItems.push({
          productId,
          productName: item.productName || item.name,
          unitSpec: item.unitSpec || item.unit || '1 Unit',
          quantity,
          unitPrice,
          totalPrice
        });
      }

      const { getOrCreateConfig } = require('./adminController');
      const { computeDeliveryFee } = require('../utils/deliveryFee');
      const cfg = await getOrCreateConfig();

      let deliveryFee = 0;
      if (orderType === 'delivery') {
        const pin = String(pincode || req.body.pincode || '').trim();
        const city = String(req.body.city || storeDoc.city || '').trim();
        const rules = cfg.deliveryCharges || [];
        deliveryFee = computeDeliveryFee(itemsTotal, storeDoc, {
          rules,
          pincode: pin,
          city
        });
        if (
          !rules.some((r) => r && r.isActive !== false) &&
          typeof clientDeliveryFee === 'number' &&
          clientDeliveryFee >= 0
        ) {
          deliveryFee = clientDeliveryFee;
        }
      }

      const discount = Math.max(0, Number(discountAmount) || 0);
      const wallet = Math.max(0, Number(walletUsed) || 0);
      const grandTotal = Math.max(0, itemsTotal + deliveryFee - discount - wallet);
      const commissionPct = Number(cfg.sellerCommissionPct ?? 1) / 100;
      const gstPct = Number(cfg.defaultGstPct ?? 0);
      const platformFee = Math.round(itemsTotal * commissionPct * 100) / 100;
      const sellerEarning = Math.round((itemsTotal - platformFee) * 100) / 100;
      const gstAmount = Math.round(itemsTotal * (gstPct / 100) * 100) / 100;

      // Online payments: only mark paid if Razorpay signature was verified server-side.
      // peek (not consume) here so a failed placeOrder can retry without re-paying.
      let resolvedPaymentStatus = 'pending';
      let resolvedPaymentMode = paymentMode || 'COD';
      let verifiedMeta = null;
      const txnId = String(razorpayPaymentId || paymentTxnId || '').trim();
      if (resolvedPaymentMode !== 'COD' && txnId) {
        const { peekVerified } = require('../utils/verifiedPayments');
        verifiedMeta = peekVerified(txnId);
        if (verifiedMeta) {
          resolvedPaymentStatus = 'paid';
          if (verifiedMeta.method) resolvedPaymentMode = verifiedMeta.method;
          if (
            verifiedMeta.amountPaise != null &&
            Math.abs(verifiedMeta.amountPaise - Math.round(grandTotal * 100)) > 500
          ) {
            console.warn(
              `[payments] Amount mismatch payment=${txnId} rzp=${verifiedMeta.amountPaise} order=${Math.round(grandTotal * 100)}`
            );
          }
        } else {
          resolvedPaymentStatus = 'pending';
        }
      }

      if (couponCode) {
        const Coupon = require('../models/Coupon');
        await Coupon.updateOne(
          { code: String(couponCode).toUpperCase(), isActive: true },
          { $inc: { usageCount: 1 } },
          sessOpts(session)
        );
      }

      const otpCode = generateOtp();
      const orderNumber = generateOrderNumber();

      const orderDraft = {
        orderNumber,
        customerId: customerId || undefined,
        storeId,
        orderType,
        timeSlot: timeSlot || (orderType === 'pickup'
          ? '🏬 Instant Store Pickup (Ready in 15 mins)'
          : '⚡ Express Delivery (15-25 Mins)'),
        customerName,
        customerPhone,
        deliveryAddress,
        pincode,
        items: orderItems,
        itemsTotal,
        deliveryFee,
        grandTotal,
        platformFee,
        sellerEarning,
        gstAmount,
        gstPct,
        paymentMode: resolvedPaymentMode,
        paymentStatus: resolvedPaymentStatus,
        paymentTxnId: txnId,
        razorpayOrderId: razorpayOrderId || '',
        razorpayPaymentId: razorpayPaymentId || paymentTxnId || '',
        couponCode: couponCode ? String(couponCode).toUpperCase() : '',
        discountAmount: discount,
        walletUsed: wallet,
        status: orderType === 'pickup' ? 'accepted' : 'placed',
        otpCode,
        franchiseCommission: 0,
        franchiseCommissionPct: 0,
        franchiseCommissionPosted: false
      };

      try {
        await attachFranchiseCommissionToOrder(orderDraft);
      } catch {
        /* non-blocking */
      }

      const created = session
        ? await Order.create([orderDraft], { session })
        : [await Order.create(orderDraft)];
      const orderDoc = created[0];

      if (txnId && verifiedMeta) {
        try {
          const { consumeVerified } = require('../utils/verifiedPayments');
          consumeVerified(txnId, null);
        } catch {
          /* ignore */
        }
      }

      if (wallet > 0 && customerId) {
        const User = require('../models/User');
        const WalletLedger = require('../models/WalletLedger');
        const userQuery = User.findById(customerId);
        if (session) userQuery.session(session);
        const user = await userQuery;
        if (user && (user.walletBalance || 0) >= wallet) {
          user.walletBalance = Math.round(((user.walletBalance || 0) - wallet) * 100) / 100;
          await user.save(sessOpts(session));
          if (session) {
            await WalletLedger.create(
              [
                {
                  userId: user._id,
                  type: 'debit',
                  amount: wallet,
                  balanceAfter: user.walletBalance,
                  reason: 'Order payment',
                  orderId: orderDoc._id
                }
              ],
              { session }
            );
          } else {
            await WalletLedger.create({
              userId: user._id,
              type: 'debit',
              amount: wallet,
              balanceAfter: user.walletBalance,
              reason: 'Order payment',
              orderId: orderDoc._id
            });
          }
        }
      }

      if (customerId) {
        try {
          const { pushNotify } = require('./customerController');
          await pushNotify(customerId, {
            type: 'order_placed',
            title: 'Order placed',
            body: `Order ${orderDoc.orderNumber} placed successfully.`,
            meta: { orderId: orderDoc._id, orderNumber: orderDoc.orderNumber }
          });
        } catch {
          /* ignore */
        }
      }

      const [lng, lat] = storeDoc.location?.coordinates || [77.3649, 28.6280];
      const deliveryDoc = {
        orderId: orderDoc._id,
        status: 'offered',
        deliveryCharge: deliveryFee || 0,
        packageCount: orderItems.length || 1,
        statusHistory: [{ status: 'offered', at: new Date() }],
        currentLat: lat,
        currentLng: lng,
        etaMins: storeDoc.estDeliveryMins || 15,
        distanceRemainingKm: 1.5,
        lastPingAt: new Date()
      };
      if (session) {
        await Delivery.create([deliveryDoc], { session });
      } else {
        await Delivery.create(deliveryDoc);
      }

      return { order: orderDoc, store: storeDoc };
    });

    const populated = await Order.findById(order._id)
      .populate('storeId', 'name photoUrl phone address pincode city location');

    await notifyNewOrder(order, store);

    const io = req.app.get('io');
    if (io) {
      const payload = populated?.toObject ? populated.toObject() : order.toObject();
      io.to(`store_${storeId}`).emit('order:new', payload);
      io.emit('order:placed', payload);
    }

    res.status(201).json({
      success: true,
      data: {
        orderNumber: order.orderNumber,
        grandTotal: order.grandTotal,
        otpCode: order.otpCode,
        status: order.status,
        orderId: order._id,
        deliveryFee: order.deliveryFee,
        itemsTotal: order.itemsTotal,
        orderType: order.orderType,
        timeSlot: order.timeSlot,
        storeId: order.storeId,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        deliveryAddress: order.deliveryAddress,
        paymentMode: order.paymentMode,
        paymentStatus: order.paymentStatus,
        paymentTxnId: order.paymentTxnId
      }
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/orders
const getOrders = async (req, res, next) => {
  try {
    const { customerId, storeId, phone, status } = req.query;
    const filter = {};

    if (customerId) filter.customerId = customerId;
    if (storeId) filter.storeId = storeId;
    if (phone) filter.customerPhone = phone;
    if (status) filter.status = status;

    const orders = await Order.find(filter)
      .populate('storeId', 'name photoUrl phone address pincode city location')
      .sort({ createdAt: -1 });

    res.json({ success: true, data: orders });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/orders/:id/status
const updateOrderStatus = async (req, res, next) => {
  try {
    const { status, deliveryMethod } = req.body;
    const allowed = [
      'placed',
      'accepted',
      'packing',
      'out_for_delivery',
      'ready_for_pickup',
      'completed',
      'cancelled',
      'rejected'
    ];

    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }

    let order = null;
    if (mongoose.isValidObjectId(req.params.id)) {
      order = await Order.findById(req.params.id).populate(
        'storeId',
        'name photoUrl phone address pincode city location'
      );
    }
    if (!order) {
      order = await Order.findOne({ orderNumber: req.params.id }).populate(
        'storeId',
        'name photoUrl phone address pincode city location'
      );
    }

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const prevStatus = order.status;
    order.status = status;
    if (deliveryMethod === 'japto' || deliveryMethod === 'seller_own') {
      order.deliveryMethod = deliveryMethod;
    }
    await order.save();

    if (status === 'completed' && prevStatus !== 'completed') {
      try {
        await postFranchiseCommissionOnComplete(order);
      } catch {
        /* non-blocking */
      }
    }

    if (status === 'cancelled' && prevStatus !== 'cancelled') {
      const storeDoc = await Store.findById(order.storeId._id || order.storeId);
      if (storeDoc) await notifyOrderCancel(order, storeDoc);
    }

    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      io.to(`store_${order.storeId._id || order.storeId}`).emit('order:status', payload);
      io.to(`order_${order._id}`).emit('order:status', payload);

      // Ready for pickup → ping all on-duty riders
      if (status === 'ready_for_pickup') {
        io.to('riders').emit('order:radar', {
          ...payload,
          payout: Math.floor(45 + (order.deliveryFee || 15) * 1.5)
        });
      }
    }

    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
};

module.exports = { placeOrder, getOrders, updateOrderStatus };
