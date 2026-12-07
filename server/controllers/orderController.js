const crypto = require('crypto');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Delivery = require('../models/Delivery');
const Store = require('../models/Store');
const Product = require('../models/Product');
const { notifyNewOrder, notifyOrderCancel } = require('../utils/sellerNotifications');
const {
  attachFranchiseCommissionToOrder,
  postFranchiseCommissionOnComplete
} = require('../utils/franchiseCommission');
const {
  HOLD_MS,
  validateCartInventory,
  reserveStockLine,
  releaseStockLine,
  releaseOrderStock,
  createInventoryHold,
  releaseInventoryHold,
  assertHoldActive,
  confirmInventoryHold,
  expireStaleReservations
} = require('../utils/inventory');
const { quoteCheckout, consumeCouponAtomic, round2 } = require('../utils/checkoutQuote');
const PaymentAttempt = require('../models/PaymentAttempt');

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

const assertStoreOrderable = async (storeId) => {
  const store = await Store.findById(storeId).select('name isOnline status isActive');
  if (!store) {
    const err = new Error('Store not found');
    err.statusCode = 404;
    throw err;
  }
  if (!store.isOnline || store.status !== 'approved' || store.isActive === false) {
    const err = new Error('Store is currently offline or unavailable');
    err.statusCode = 400;
    throw err;
  }
  return store;
};

/** POST /api/orders/validate-stock — read-only recheck (no hold) */
const validateOrderStock = async (req, res, next) => {
  try {
    await expireStaleReservations();
    const { storeId, items } = req.body || {};
    if (!storeId || !Array.isArray(items) || !items.length) {
      return res.status(400).json({
        success: false,
        message: 'storeId and items are required'
      });
    }

    await assertStoreOrderable(storeId);
    const check = await validateCartInventory(storeId, items);
    if (!check.ok) {
      return res.status(409).json({
        success: false,
        message: check.message,
        data: { storeOk: true, lines: check.lines }
      });
    }

    res.json({
      success: true,
      data: { storeOk: true, lines: check.lines }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/orders/quote
 * Authoritative prices, stock corrections, coupon, delivery fee, min order, serviceability.
 */
const quoteOrderCheckout = async (req, res, next) => {
  try {
    await expireStaleReservations();
    const body = req.body || {};
    const quote = await quoteCheckout({
      storeId: body.storeId,
      items: body.items,
      orderType: body.orderType || 'delivery',
      pincode: body.pincode,
      city: body.city,
      lat: body.lat ?? body.customerLat,
      lng: body.lng ?? body.customerLng,
      couponCode: body.couponCode,
      walletUsed: body.walletUsed,
      customerId: body.customerId,
      clientPrices: body.clientPrices || null
    });

    if (!quote.serviceable) {
      return res.status(400).json({ success: false, message: quote.message, data: quote });
    }
    if (quote.lines?.some((l) => !l.ok)) {
      return res.status(409).json({ success: false, message: quote.message, data: quote });
    }
    if (!quote.minOrderOk) {
      return res.status(400).json({ success: false, message: quote.message, data: quote });
    }

    res.json({ success: true, data: quote });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/orders/payment-attempt/:id?token=...
 * Requires accessToken — blocks cross-customer access (#15).
 */
const getPaymentAttempt = async (req, res, next) => {
  try {
    const token = String(req.query.token || req.headers['x-checkout-token'] || '').trim();
    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Checkout access token required'
      });
    }

    const attempt = await PaymentAttempt.findById(req.params.id).lean();
    if (!attempt) {
      return res.status(404).json({ success: false, message: 'Payment attempt not found' });
    }

    // Constant-time-ish compare
    if (!attempt.accessToken || attempt.accessToken !== token) {
      return res.status(403).json({
        success: false,
        message: 'Not allowed to access this checkout session'
      });
    }

    if (attempt.expiresAt && new Date(attempt.expiresAt).getTime() < Date.now()) {
      if (attempt.status === 'pending_payment') {
        await PaymentAttempt.updateOne({ _id: attempt._id }, { status: 'expired' });
        if (attempt.reservationId) {
          try {
            await releaseInventoryHold(attempt.reservationId, 'expired');
          } catch {
            /* ignore */
          }
        }
      }
      return res.status(410).json({ success: false, message: 'Checkout session expired' });
    }

    // Never expose accessToken again in full dump to other clients
    const { accessToken: _t, ...safe } = attempt;
    res.json({
      success: true,
      data: { ...safe, accessToken: token }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/orders/reserve-stock
 * Atomic hold for ~10 minutes before/during payment. Cart add does NOT reserve.
 */
const reserveOrderStock = async (req, res, next) => {
  try {
    await expireStaleReservations();
    const {
      storeId,
      items,
      customerPhone,
      customerId,
      paymentAttemptId,
      previousReservationId,
      checkoutToken
    } = req.body || {};
    if (!storeId || !Array.isArray(items) || !items.length) {
      return res.status(400).json({
        success: false,
        message: 'storeId and items are required'
      });
    }

    await assertStoreOrderable(storeId);

    const { resolveOwnership, verifyHoldOwnership } = require('../utils/checkoutOwnership');
    const authUser =
      req.user?.role === 'customer' ? req.user._id || req.user.id : null;
    const ownership = resolveOwnership({
      customerId: authUser || customerId || null,
      checkoutToken: checkoutToken || null,
      isAuthenticated: !!authUser
    });

    // Replace previous open hold only if caller owns it
    if (previousReservationId) {
      try {
        const InventoryReservation = require('../models/InventoryReservation');
        const prev = await InventoryReservation.findById(previousReservationId);
        if (prev) {
          const own = verifyHoldOwnership(prev, {
            customerId: ownership.customerId,
            checkoutToken: ownership.checkoutToken || checkoutToken,
            authUserId: authUser
          });
          if (own.ok) {
            await releaseInventoryHold(previousReservationId, 'released');
          }
        }
      } catch {
        /* ignore */
      }
    }

    const hold = await createInventoryHold({
      storeId,
      items,
      customerPhone: customerPhone || '',
      customerId: ownership.customerId,
      checkoutTokenHash: ownership.checkoutTokenHash,
      paymentAttemptId: paymentAttemptId || null,
      ttlMs: HOLD_MS
    });

    res.status(201).json({
      success: true,
      data: {
        reservationId: hold._id,
        expiresAt: hold.expiresAt,
        holdMinutes: Math.round(HOLD_MS / 60000),
        items: hold.items,
        /** Guest must persist and resend this token — never authorize by phone alone */
        checkoutToken: ownership.checkoutToken || undefined
      }
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/orders/release-reservation — payment cancelled / abandoned */
const releaseOrderReservation = async (req, res, next) => {
  try {
    const { reservationId, checkoutToken, customerId } = req.body || {};
    if (!reservationId) {
      return res.status(400).json({ success: false, message: 'reservationId required' });
    }
    const InventoryReservation = require('../models/InventoryReservation');
    const { verifyHoldOwnership } = require('../utils/checkoutOwnership');
    const hold = await InventoryReservation.findById(reservationId);
    if (!hold) {
      return res.status(404).json({ success: false, message: 'Reservation not found' });
    }
    const authUser =
      req.user?.role === 'customer' ? req.user._id || req.user.id : null;
    const own = verifyHoldOwnership(hold, {
      customerId: customerId || null,
      checkoutToken,
      authUserId: authUser
    });
    if (!own.ok) {
      return res.status(403).json({
        success: false,
        message: `Unauthorized reservation release (${own.reason})`
      });
    }
    const result = await releaseInventoryHold(reservationId, 'released');
    res.json({ success: true, data: result.hold || result });
  } catch (error) {
    next(error);
  }
};

/** Durable refund enqueue (never console-only). */
const tryAutoRefund = async (paymentId, reason = '', extra = {}) => {
  if (!paymentId) return { ok: false, skipped: true };
  try {
    const { enqueueRefund } = require('../utils/refundService');
    const res = await enqueueRefund({
      paymentId,
      reason: reason || 'Stock unavailable after payment',
      razorpayOrderId: extra.razorpayOrderId || '',
      orderId: extra.orderId || null,
      paymentAttemptId: extra.paymentAttemptId || null,
      amountPaise: extra.amountPaise ?? null
    });
    return { ok: true, job: res.job, duplicate: res.duplicate };
  } catch (err) {
    console.error(`[payments] enqueue refund failed ${paymentId}:`, err.message);
    try {
      const { pushAdminAlert } = require('../utils/adminAlerts');
      await pushAdminAlert({
        type: 'refund_enqueue_failed',
        title: 'Refund enqueue failed',
        body: `${paymentId}: ${err.message}`,
        entityType: 'payment',
        entityId: paymentId,
        linkTab: 'payments',
        dedupeKey: `refund_enq:${paymentId}`
      });
    } catch {
      /* ignore */
    }
    return { ok: false, message: err.message };
  }
};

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
      pincode = '',
      paymentMode = 'COD',
      customerId,
      deliveryFee: clientDeliveryFee,
      couponCode = '',
      discountAmount = 0,
      walletUsed = 0,
      paymentTxnId = '',
      razorpayOrderId = '',
      razorpayPaymentId = '',
      reservationId = '',
      idempotencyKey = '',
      paymentAttemptId = '',
      checkoutToken = ''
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

    await expireStaleReservations();

    const {
      orderPayloadFingerprint
    } = require('../utils/checkoutOwnership');
    const payloadFp = orderPayloadFingerprint(req.body);

    // COD / client idempotency key — scoped + payload-bound
    const idem = String(idempotencyKey || '').trim();
    if (idem) {
      const byKey = await Order.findOne({ idempotencyKey: idem }).select(
        'orderNumber grandTotal otpCode status _id paymentMode paymentStatus paymentTxnId idempotencyPayloadHash'
      );
      if (byKey) {
        if (
          byKey.idempotencyPayloadHash &&
          byKey.idempotencyPayloadHash !== payloadFp
        ) {
          return res.status(409).json({
            success: false,
            message:
              'idempotencyKey reused with a different order payload — generate a new key'
          });
        }
        return res.status(200).json({
          success: true,
          data: {
            orderNumber: byKey.orderNumber,
            grandTotal: byKey.grandTotal,
            otpCode: byKey.otpCode,
            status: byKey.status,
            orderId: byKey._id,
            paymentMode: byKey.paymentMode,
            paymentStatus: byKey.paymentStatus,
            paymentTxnId: byKey.paymentTxnId,
            idempotent: true
          }
        });
      }
    }

    // Idempotent place: same Razorpay payment must not create two orders
    const paidId = String(razorpayPaymentId || paymentTxnId || '').trim();
    if (paidId) {
      const existing = await Order.findOne({
        $or: [{ razorpayPaymentId: paidId }, { paymentTxnId: paidId }]
      }).select('orderNumber grandTotal otpCode status _id paymentMode paymentStatus paymentTxnId');
      if (existing) {
        return res.status(200).json({
          success: true,
          data: {
            orderNumber: existing.orderNumber,
            grandTotal: existing.grandTotal,
            otpCode: existing.otpCode,
            status: existing.status,
            orderId: existing._id,
            paymentMode: existing.paymentMode,
            paymentStatus: existing.paymentStatus,
            paymentTxnId: existing.paymentTxnId,
            idempotent: true
          }
        });
      }
      const priorAttempt = await PaymentAttempt.findOne({
        razorpayPaymentId: paidId,
        status: 'placed',
        orderId: { $ne: null }
      });
      if (priorAttempt?.orderId) {
        const existingOrder = await Order.findById(priorAttempt.orderId);
        if (existingOrder) {
          return res.status(200).json({
            success: true,
            data: {
              orderNumber: existingOrder.orderNumber,
              grandTotal: existingOrder.grandTotal,
              otpCode: existingOrder.otpCode,
              status: existingOrder.status,
              orderId: existingOrder._id,
              paymentMode: existingOrder.paymentMode,
              paymentStatus: existingOrder.paymentStatus,
              paymentTxnId: existingOrder.paymentTxnId,
              idempotent: true
            }
          });
        }
      }
    }

    // Server-authoritative quote — ignore client prices / discount / deliveryFee
    const quote = await quoteCheckout({
      storeId,
      items,
      orderType,
      pincode,
      city: req.body.city || '',
      lat: req.body.lat ?? req.body.customerLat,
      lng: req.body.lng ?? req.body.customerLng,
      couponCode,
      walletUsed,
      customerId,
      clientPrices: null
    });

    if (!quote.serviceable || !quote.ok) {
      const refund = await tryAutoRefund(paidId, quote.message);
      const err = new Error(
        refund.ok ? `${quote.message}. Payment auto-refund initiated.` : quote.message
      );
      err.statusCode = quote.statusCode || 400;
      throw err;
    }

    // Mandatory active reservation with ownership (no phone-only auth)
    if (!reservationId) {
      const refund = await tryAutoRefund(paidId, 'Order requires inventory reservation');
      const err = new Error(
        refund.ok
          ? 'Active inventory reservation is required before placing order. Payment auto-refund initiated.'
          : 'Active inventory reservation is required before placing order'
      );
      err.statusCode = 400;
      throw err;
    }
    const authUser =
      req.user?.role === 'customer' ? req.user._id || req.user.id : null;
    const active = await assertHoldActive(reservationId, storeId, {
      customerId: customerId || authUser,
      checkoutToken,
      authUserId: authUser,
      items: quote.lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity
      }))
    });
    if (!active.ok) {
      if (active.reason === 'expired') {
        await releaseInventoryHold(reservationId, 'expired');
      }
      const refund = await tryAutoRefund(
        paidId,
        `Inventory reservation invalid (${active.reason})`
      );
      const err = new Error(
        refund.ok
          ? `Inventory reservation invalid (${active.reason}). Payment auto-refund initiated.`
          : `Inventory reservation invalid (${active.reason})`
      );
      err.statusCode = 409;
      throw err;
    }
    const stockMode = 'confirm_hold';

    const { order, store } = await withOptionalTransaction(async (session) => {
      const storeQuery = Store.findById(storeId);
      if (session) storeQuery.session(session);
      const storeDoc = await storeQuery;
      if (!storeDoc) {
        const err = new Error('Fulfilling store not found');
        err.statusCode = 404;
        throw err;
      }
      if (!storeDoc.isOnline || storeDoc.status !== 'approved' || storeDoc.isActive === false) {
        const err = new Error('Store is currently offline or unavailable');
        err.statusCode = 400;
        throw err;
      }

      const orderItems = [];
      let itemsTotal = 0;
      /** @type {{ productId: any, quantity: number }[]} */
      const reserved = [];

      try {
        for (const line of quote.lines) {
          const quantity = Math.max(1, Number(line.quantity) || 1);
          const productId = line.productId;
          // Always use DB price from quote — never client unitPrice
          const unitPrice = round2(line.unitPrice);

          if (stockMode !== 'confirm_hold') {
            const pricing = await reserveStockLine({
              storeId,
              productId,
              quantity,
              session
            });
            if (!pricing) {
              const err = new Error(`Out of stock: ${line.name || productId}`);
              err.statusCode = 409;
              throw err;
            }
            reserved.push({ productId, quantity });
          }

          const totalPrice = round2(unitPrice * quantity);
          itemsTotal = round2(itemsTotal + totalPrice);

          orderItems.push({
            productId,
            productName: line.name,
            unitSpec: line.unitSpec || '1 Unit',
            quantity,
            unitPrice,
            totalPrice
          });
        }
      } catch (innerErr) {
        if (!session && reserved.length) {
          for (const row of reserved) {
            try {
              await releaseStockLine({
                storeId,
                productId: row.productId,
                quantity: row.quantity,
                session: null
              });
            } catch {
              /* best-effort */
            }
          }
        }
        throw innerErr;
      }

      // Totals from authoritative quote (recomputed above for session consistency)
      const deliveryFee = round2(quote.deliveryFee);
      const discount = round2(quote.discount);
      const wallet = round2(quote.walletApplied);
      const grandTotal = round2(Math.max(0, itemsTotal + deliveryFee - discount - wallet));
      const platformFee = round2(quote.platformFee);
      const sellerEarning = round2(quote.sellerEarning);
      const gstAmount = round2(quote.gstAmount);
      const gstPct = quote.gstPct;

      if (couponCode && discount > 0) {
        const consumed = await consumeCouponAtomic(couponCode, customerId, session);
        if (!consumed.ok) {
          const err = new Error(consumed.message || 'Coupon could not be applied');
          err.statusCode = 400;
          throw err;
        }
      }

      // silence unused client fields (never trusted)
      void clientDeliveryFee;
      void discountAmount;

      // Online payments: only mark paid if Razorpay signature was verified server-side.
      // peek (not consume) here so a failed placeOrder can retry without re-paying.
      let resolvedPaymentStatus = 'pending';
      let resolvedPaymentMode = paymentMode || 'COD';
      let verifiedMeta = null;
      const txnId = String(razorpayPaymentId || paymentTxnId || '').trim();
      if (resolvedPaymentMode !== 'COD' && txnId) {
        const { peekVerified, peekVerifiedAsync } = require('../utils/verifiedPayments');
        verifiedMeta = peekVerified(txnId) || (await peekVerifiedAsync(txnId));
        if (verifiedMeta) {
          const expectedPaise = Math.round(grandTotal * 100);
          if (
            verifiedMeta.amountPaise != null &&
            Math.abs(verifiedMeta.amountPaise - expectedPaise) > 1
          ) {
            const err = new Error(
              `Paid amount does not match order total ₹${grandTotal}`
            );
            err.statusCode = 409;
            err.refundPaymentId = txnId;
            throw err;
          }
          resolvedPaymentStatus = 'paid';
          if (verifiedMeta.method) resolvedPaymentMode = verifiedMeta.method;
        } else {
          resolvedPaymentStatus = 'pending';
        }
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
        reservationId: reservationId || undefined,
        idempotencyKey: idem || undefined,
        idempotencyPayloadHash: idem ? payloadFp : undefined,
        couponCode: couponCode ? String(couponCode).toUpperCase() : '',
        discountAmount: discount,
        walletUsed: wallet,
        status: orderType === 'pickup' ? 'accepted' : 'placed',
        otpCode,
        franchiseCommission: 0,
        franchiseCommissionPct: 0,
        franchiseCommissionPosted: false,
        inventoryRestoreStatus: 'none'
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

      const [lng, lat] = storeDoc.location?.coordinates || [];
      const deliveryDoc = {
        orderId: orderDoc._id,
        status: 'offered',
        deliveryCharge: deliveryFee || 0,
        packageCount: orderItems.length || 1,
        statusHistory: [{ status: 'offered', at: new Date() }],
        ...(lat != null && lng != null
          ? { currentLat: lat, currentLng: lng, lastPingAt: new Date() }
          : {}),
        ...(storeDoc.estDeliveryMins
          ? { etaMins: Number(storeDoc.estDeliveryMins) }
          : {})
      };
      if (session) {
        await Delivery.create([deliveryDoc], { session });
      } else {
        await Delivery.create(deliveryDoc);
      }

      return { order: orderDoc, store: storeDoc };
    });

    // Phase 1: never acknowledge success while reservation incorrectly still "held"
    if (reservationId && stockMode === 'confirm_hold') {
      const conf = await confirmInventoryHold(reservationId, order._id);
      if (!conf.ok) {
        await Order.updateOne(
          { _id: order._id },
          {
            $set: {
              status: 'cancelled',
              inventoryRestoreStatus: 'not_applicable',
              refundNote: `Inventory hold confirm failed: ${conf.reason}`
            }
          }
        );
        if (conf.hold?.status === 'held') {
          await releaseInventoryHold(reservationId, 'released');
        }
        const refund = await tryAutoRefund(paidId, `Hold confirm failed: ${conf.reason}`, {
          razorpayOrderId,
          orderId: order._id,
          paymentAttemptId: paymentAttemptId || undefined
        });
        const err = new Error(
          refund.ok
            ? `Could not confirm stock reservation (${conf.reason}). Payment refund queued.`
            : `Could not confirm stock reservation (${conf.reason})`
        );
        err.statusCode = 409;
        throw err;
      }
    }

    try {
      const attemptFilter = {
        $or: [
          ...(paidId ? [{ razorpayPaymentId: paidId }] : []),
          ...(paymentAttemptId ? [{ _id: paymentAttemptId }] : []),
          ...(req.body?.paymentAttemptId
            ? [{ _id: req.body.paymentAttemptId }]
            : []),
          ...(razorpayOrderId ? [{ razorpayOrderId }] : [])
        ].filter(Boolean)
      };
      if (attemptFilter.$or.length) {
        await PaymentAttempt.updateMany(attemptFilter, {
          status: 'placed',
          orderId: order._id,
          razorpayPaymentId: paidId || undefined,
          reservationId: reservationId || undefined
        });
      }
    } catch {
      /* non-blocking */
    }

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
    // Paid but could not complete sale → auto refund
    const payId =
      error.refundPaymentId ||
      req.body?.razorpayPaymentId ||
      req.body?.paymentTxnId;
    if (Number(error.statusCode) === 409 && payId) {
      const refund = await tryAutoRefund(payId, error.message);
      if (refund.ok) {
        error.message = `${error.message}. Payment auto-refund initiated.`;
        try {
          await PaymentAttempt.updateMany(
            { razorpayPaymentId: String(payId) },
            { status: 'refunded', lastError: error.message }
          );
        } catch {
          /* ignore */
        }
      }
    }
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

    if (status === 'cancelled' || status === 'rejected') {
      const { cancelOrderAndRestore } = require('../utils/orderCancelService');
      const result = await cancelOrderAndRestore({
        orderId: order._id,
        toStatus: status,
        actorType: 'seller',
        reason: req.body.reason || `Seller ${status}`
      });
      order = await Order.findById(result.order._id).populate(
        'storeId',
        'name photoUrl phone address pincode city location'
      );
      if (status === 'cancelled' && order?.storeId) {
        await notifyOrderCancel(order, order.storeId);
      }
    } else {
      const { canTransition } = require('../utils/orderCancelService');
      if (!canTransition(order.status, status) && order.status !== status) {
        return res.status(400).json({
          success: false,
          message: `Invalid transition ${order.status} → ${status}`
        });
      }
      const updated = await Order.findOneAndUpdate(
        {
          _id: order._id,
          status: order.status
        },
        {
          $set: {
            status,
            ...(deliveryMethod === 'japto' || deliveryMethod === 'seller_own'
              ? { deliveryMethod }
              : {})
          }
        },
        { new: true }
      ).populate('storeId', 'name photoUrl phone address pincode city location');
      if (!updated) {
        return res.status(409).json({
          success: false,
          message: 'Order status changed concurrently — refresh and retry'
        });
      }
      order = updated;
      if (status === 'completed') {
        try {
          await postFranchiseCommissionOnComplete(order);
        } catch {
          /* non-blocking */
        }
      }
    }

    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      io.to(`store_${order.storeId._id || order.storeId}`).emit('order:status', payload);
      io.to(`order_${order._id}`).emit('order:status', payload);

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

module.exports = {
  placeOrder,
  getOrders,
  updateOrderStatus,
  validateOrderStock,
  quoteOrderCheckout,
  getPaymentAttempt,
  reserveOrderStock,
  releaseOrderReservation
};
