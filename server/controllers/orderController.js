const crypto = require('crypto');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Delivery = require('../models/Delivery');
const Store = require('../models/Store');
const Product = require('../models/Product');
const { notifyNewOrder, notifyOrderCancel } = require('../utils/sellerNotifications');
const { attachFranchiseCommissionToOrder } = require('../utils/franchiseCommission');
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
const { snapshotReturnPolicy } = require('../utils/returnPolicy');
const {
  generateViewToken,
  hashViewToken,
  assertStatusActor,
  assertStoreOwner,
  listScope,
  viewTokenMatches
} = require('../utils/orderAccess');
const {
  selectionChanged,
  ensureJaptoOffer,
  canCreateRiderOffer,
  commitMethodSwitch,
  cancelWithFulfillment,
  completionBlock,
  canonicalDeliveryStatus
} = require('../utils/fulfillmentExclusive');
const { emitOrderSync } = require('../utils/deliverySync');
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

/**
 * A verified Razorpay payment can prove the checkout that created its order.
 * The raw token is not required again when the attempt hash, reservation, and
 * Razorpay order id all match the hold that was checked before payment.
 */
async function verifiedPaymentLinksHold(hold, { paymentId, razorpayOrderId }) {
  if (!hold?.checkoutTokenHash || !paymentId) return false;
  const { peekVerifiedAsync } = require('../utils/verifiedPayments');
  const meta = await peekVerifiedAsync(paymentId);
  if (!meta || meta.used) return false;
  const orderId = String(razorpayOrderId || meta.orderId || '');
  if (!orderId || (meta.orderId && meta.orderId !== orderId)) return false;
  if (hold.razorpayOrderId && hold.razorpayOrderId !== orderId) return false;
  const attempt = await PaymentAttempt.findOne({
    reservationId: hold._id,
    razorpayOrderId: orderId,
    checkoutTokenHash: hold.checkoutTokenHash
  });
  if (!attempt) return false;
  if (attempt.razorpayPaymentId && attempt.razorpayPaymentId !== String(paymentId)) return false;
  if (
    hold.customerId &&
    attempt.customerId &&
    String(hold.customerId) !== String(attempt.customerId)
  ) {
    return false;
  }
  return true;
}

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
      const err = new Error(quote.message);
      err.statusCode = quote.statusCode || 400;
      err.refundPaymentId = paidId;
      throw err;
    }

    // Mandatory active reservation with ownership (no phone-only auth)
    if (!reservationId) {
      const err = new Error('Active inventory reservation is required before placing order');
      err.statusCode = 400;
      err.refundPaymentId = paidId;
      throw err;
    }
    const authUser =
      req.user?.role === 'customer' ? req.user._id || req.user.id : null;
    let active = await assertHoldActive(reservationId, storeId, {
      customerId: customerId || authUser,
      checkoutToken,
      authUserId: authUser,
      items: quote.lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity
      }))
    });
    if (!active.ok && active.reason === 'checkout_token_required' && paidId && active.hold) {
      const linked = await verifiedPaymentLinksHold(active.hold, {
        paymentId: paidId,
        razorpayOrderId
      });
      if (linked) active = { ok: true, hold: active.hold };
    }
    if (!active.ok) {
      if (active.reason === 'expired') {
        await releaseInventoryHold(reservationId, 'expired');
      }
      const err = new Error(`Inventory reservation invalid (${active.reason})`);
      err.statusCode = 409;
      err.refundPaymentId = paidId;
      throw err;
    }
    const stockMode = 'confirm_hold';
    let issuedViewToken = '';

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

      const policyQuery = Product.find({ _id: { $in: orderItems.map((item) => item.productId) } }).select(
        'perishable returnEligible returnWindow returnPolicyLocked'
      );
      if (session) policyQuery.session(session);
      const policyProducts = await policyQuery.lean();
      const policyById = new Map(policyProducts.map((row) => [String(row._id), row]));
      const capturedAt = new Date();
      for (const item of orderItems) {
        item.returnPolicy = snapshotReturnPolicy(policyById.get(String(item.productId)), capturedAt);
      }

      const otpCode = generateOtp();
      const orderNumber = generateOrderNumber();
      issuedViewToken = generateViewToken();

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
        viewTokenHash: hashViewToken(issuedViewToken),
        couponCode: couponCode ? String(couponCode).toUpperCase() : '',
        discountAmount: discount,
        walletUsed: wallet,
        status: orderType === 'pickup' ? 'accepted' : 'placed',
        otpCode,
        deliveryMethod: 'unselected',
        fulfillmentSelected: orderType === 'pickup',
        fulfillmentLock: orderType === 'pickup' ? 'pickup' : 'none',
        fulfillmentHistory:
          orderType === 'pickup'
            ? [{ method: 'pickup', at: new Date(), fromStatus: 'placed' }]
            : [],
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
        paymentTxnId: order.paymentTxnId,
        viewToken: issuedViewToken || undefined
      }
    });
  } catch (error) {
    // Paid but could not complete sale → auto refund
    const payId =
      error.refundPaymentId ||
      req.body?.razorpayPaymentId ||
      req.body?.paymentTxnId;
    const alreadyTold =
      typeof error.message === 'string' && error.message.includes('Payment auto-refund initiated');
    if (payId && !alreadyTold && (Number(error.statusCode) === 409 || error.refundPaymentId)) {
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

const orderListPopulate = 'name photoUrl phone address pincode city location';

// GET /api/orders/view?orderNumber=&viewToken=  — one order, no list
const getOrderByViewToken = async (req, res, next) => {
  try {
    const orderNumber = String(req.query.orderNumber || '').trim();
    const viewToken = String(req.query.viewToken || '').trim();
    if (!orderNumber || !viewToken) {
      return res.status(400).json({
        success: false,
        message: 'orderNumber and viewToken are required'
      });
    }
    const order = await Order.findOne({ orderNumber })
      .populate('storeId', orderListPopulate)
      .lean();
    if (!order || !viewTokenMatches(order.viewTokenHash, viewToken)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    delete order.viewTokenHash;
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
};

// GET /api/orders
const getOrders = async (req, res, next) => {
  try {
    const scope = listScope(req.user, req.query);
    if (!scope.ok) {
      return res.status(scope.status).json({ success: false, message: scope.message });
    }

    let filter = scope.filter;
    if (scope.mode === 'seller') {
      const owned = await Store.find({ ownerId: req.user._id }).select('_id').lean();
      const ids = owned.map((s) => s._id);
      if (scope.storeId) {
        const owns = ids.some((id) => String(id) === String(scope.storeId));
        if (!owns) {
          return res.status(403).json({ success: false, message: 'Not your store' });
        }
        filter = { storeId: scope.storeId };
      } else {
        filter = { storeId: { $in: ids } };
      }
      if (scope.status) filter.status = scope.status;
    }

    const orders = await Order.find(filter)
      .populate('storeId', orderListPopulate)
      .sort({ createdAt: -1 });
    const plain = orders.map((order) => order.toObject());
    const Delivery = require('../models/Delivery');
    const assignments = await Delivery.find({ orderId: { $in: plain.map((order) => order._id) } })
      .select('orderId status driverId driverName assignmentVersion')
      .lean();
    const byOrder = new Map(assignments.map((row) => [String(row.orderId), row]));
    for (const order of plain) {
      const row = byOrder.get(String(order._id));
      order.assignment = row
        ? {
            status: canonicalDeliveryStatus(row.status, row),
            driverName: row.driverName || '',
            assignmentVersion: row.assignmentVersion || 0
          }
        : null;
    }

    res.json({ success: true, data: plain });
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
        'name photoUrl phone address pincode city location ownerId'
      );
    }
    if (!order) {
      order = await Order.findOne({ orderNumber: req.params.id }).populate(
        'storeId',
        'name photoUrl phone address pincode city location ownerId'
      );
    }

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const { guardPaymentPatch } = require('../utils/codSafety');
    const paymentGuard = guardPaymentPatch(order, req.body);
    if (!paymentGuard.ok) {
      return res.status(paymentGuard.status).json({ success: false, message: paymentGuard.message });
    }

    const actor = assertStatusActor(req.user);
    if (!actor.ok) {
      return res.status(actor.status).json({ success: false, message: actor.message });
    }
    const storeOwnerId = order.storeId?.ownerId || null;
    const own = assertStoreOwner(req.user, storeOwnerId);
    if (!own.ok) {
      return res.status(own.status).json({ success: false, message: own.message });
    }

    if (req.body.orderType && req.body.orderType !== order.orderType) {
      return res.status(400).json({
        success: false,
        message: 'orderType is chosen by the customer and cannot be changed'
      });
    }

    const isPickup = order.orderType === 'pickup';
    if (isPickup && deliveryMethod && deliveryMethod !== order.deliveryMethod) {
      return res.status(400).json({
        success: false,
        message: 'Pickup orders do not use Japto or seller delivery'
      });
    }
    if (isPickup && status === 'out_for_delivery') {
      return res.status(400).json({
        success: false,
        message: 'Pickup orders cannot be marked out for delivery'
      });
    }

    let methodCommitted = false;
    if (!isPickup && (deliveryMethod === 'japto' || deliveryMethod === 'seller_own') && selectionChanged(order, deliveryMethod)) {
      const switched = await commitMethodSwitch(order, deliveryMethod, {
        onRevoked: async (revoked) => {
          if (revoked.previousDriverId) {
            try {
              const RiderNotification = require('../models/RiderNotification');
              await RiderNotification.create({
                riderId: revoked.previousDriverId,
                type: 'cancellation',
                title: 'Delivery offer cancelled',
                body: `Order ${order.orderNumber} will be delivered by the seller`,
                meta: { orderId: order._id, deliveryId: revoked.delivery?._id }
              });
            } catch {
              /* notification must not activate manual delivery early */
            }
          }
          const io = req.app.get('io');
          if (io) {
          emitOrderSync(io, order, 'delivery:revoked', {
            orderId: order._id,
            orderNumber: order.orderNumber,
            deliveryId: revoked.delivery?._id,
            assignmentVersion: revoked.delivery?.assignmentVersion,
            driverId: revoked.previousDriverId
          });
          io.to('riders').emit('delivery:revoked', {
            orderId: order._id,
            orderNumber: order.orderNumber,
            deliveryId: revoked.delivery?._id,
            assignmentVersion: revoked.delivery?.assignmentVersion
          });
          }
        }
      });
      if (!switched.ok) {
        return res.status(switched.status).json({ success: false, message: switched.message });
      }
      if (switched.order) {
        order = await Order.findById(switched.order._id).populate(
          'storeId',
          'name photoUrl phone address pincode city location ownerId'
        );
      }
      methodCommitted = true;
    }

    if (isPickup) {
      const Delivery = require('../models/Delivery');
      const delivery = await Delivery.findOne({ orderId: order._id });
      const riderLocked = new Set([
        'accepted',
        'reached_pickup',
        'picked_up',
        'on_the_way',
        'reached_customer',
        'delivered'
      ]);
      if (delivery && riderLocked.has(delivery.status) && status === 'completed') {
        return res.status(409).json({
          success: false,
          message: 'Customer pickup cannot be confirmed while a rider assignment is active'
        });
      }
      if (delivery && (delivery.status === 'offered' || delivery.status === 'assigned')) {
        await Delivery.findByIdAndUpdate(delivery._id, {
          status: 'cancelled',
          $push: { statusHistory: { status: 'cancelled', at: new Date() } }
        });
      }
    }

    if (status === 'cancelled' || status === 'rejected') {
      const result = await cancelWithFulfillment({
        orderId: order._id,
        toStatus: status,
        actorType: req.user?.role === 'superadmin' ? 'admin' : 'seller',
        actorId: req.user?._id || null,
        reason: req.body.reason || `${req.user?.role || 'seller'} ${status}`,
        onRevoked: async (revoked) => {
          const io = req.app.get('io');
          if (!io || !revoked.delivery) return;
          emitOrderSync(io, order, 'delivery:revoked', {
            orderId: order._id,
            orderNumber: order.orderNumber,
            deliveryId: revoked.delivery._id,
            assignmentVersion: revoked.delivery.assignmentVersion,
            driverId: revoked.previousDriverId
          });
          io.to('riders').emit('delivery:revoked', {
            orderId: order._id,
            orderNumber: order.orderNumber,
            deliveryId: revoked.delivery._id,
            assignmentVersion: revoked.delivery.assignmentVersion
          });
        }
      });
      order = await Order.findById(result.order._id).populate(
        'storeId',
        'name photoUrl phone address pincode city location ownerId'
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

      if (status === 'completed') {
        const Delivery = require('../models/Delivery');
        const delivery = await Delivery.findOne({ orderId: order._id }).lean();
        const block = completionBlock(order, delivery);
        if (block?.already) {
          const { postDeliveryFinancials } = require('../utils/financialPosting');
          await postDeliveryFinancials({ order, delivery });
          return res.json({ success: true, data: order });
        }
        if (block) {
          return res.status(block.status).json({ success: false, message: block.message });
        }
      }
      if (
        status === 'out_for_delivery' &&
        !isPickup &&
        (order.deliveryMethod === 'japto' || order.fulfillmentLock === 'japto')
      ) {
        return res.status(409).json({
          success: false,
          message: 'Handing an order to a Japto rider does not mark it out for delivery or delivered'
        });
      }

      const methodPatch =
        !methodCommitted &&
        !isPickup &&
        (deliveryMethod === 'japto' || deliveryMethod === 'seller_own')
          ? deliveryMethod
          : null;
      const setFields = { status };
      const updateDoc = { $set: setFields };
      if (methodPatch) {
        setFields.deliveryMethod = methodPatch;
        if (selectionChanged(order, methodPatch)) {
          setFields.fulfillmentLock = methodPatch;
          setFields.fulfillmentSelected = true;
          updateDoc.$push = {
            fulfillmentHistory: {
              method: methodPatch,
              at: new Date(),
              fromStatus: order.status
            }
          };
        }
      }

      const updated = await Order.findOneAndUpdate(
        {
          _id: order._id,
          status: order.status
        },
        updateDoc,
        { new: true }
      ).populate('storeId', 'name photoUrl phone address pincode city location ownerId');
      if (!updated) {
        return res.status(409).json({
          success: false,
          message: 'Order status changed concurrently — refresh and retry'
        });
      }
      order = updated;
      try {
        await ensureJaptoOffer(order);
      } catch {
        /* offer create must not roll back the status write */
      }
      if (status === 'completed') {
        const deliveryRow = await Delivery.findOne({ orderId: order._id });
        const { postDeliveryFinancials } = require('../utils/financialPosting');
        await postDeliveryFinancials({ order, delivery: deliveryRow });
      }
    }

    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      emitOrderSync(io, order, 'order:status', payload);

      if (canCreateRiderOffer(order)) {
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

const confirmCodCollection = async (req, res, next) => {
  try {
    const { confirmOrderCodCollection } = require('../utils/codCollection');
    const result = await confirmOrderCodCollection({
      orderId: req.params.id,
      actor: req.user,
      amount: req.body ? req.body.amount : undefined,
      otp: req.body ? req.body.otp : undefined
    });
    if (!result.ok) {
      return res.status(result.status).json({ success: false, message: result.message });
    }
    res.json({ success: true, data: result.data });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  placeOrder,
  getOrders,
  getOrderByViewToken,
  updateOrderStatus,
  confirmCodCollection,
  validateOrderStock,
  quoteOrderCheckout,
  getPaymentAttempt,
  reserveOrderStock,
  releaseOrderReservation
};
