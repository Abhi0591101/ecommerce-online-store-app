const Order = require('../models/Order');
const PaymentAttempt = require('../models/PaymentAttempt');
const {
  getKeys,
  isConfigured,
  getRazorpay,
  toPaise,
  verifyPaymentSignature,
  verifyWebhookSignature,
  mapRazorpayMethod
} = require('../utils/razorpayClient');
const crypto = require('crypto');
const { markVerified } = require('../utils/verifiedPayments');
const { quoteCheckout, round2 } = require('../utils/checkoutQuote');
const { HOLD_MS } = require('../utils/inventory');

const newAccessToken = () => crypto.randomBytes(24).toString('hex');

/** GET /api/payments/razorpay/config — public key + enabled flag (no secret) */
const getRazorpayConfig = async (req, res, next) => {
  try {
    const configured = await isConfigured();
    const keys = await getKeys();
    res.json({
      success: true,
      data: {
        enabled: configured,
        keyId: configured ? keys.keyId : '',
        currency: 'INR',
        companyName: keys.companyName || 'Japto.in'
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Resolve payable INR from purpose so clients cannot underpay fees.
 * purpose: checkout | seller_registration | franchise_registration
 * For checkout: amount is ALWAYS from server quote (storeId + items required).
 */
const resolvePayableAmount = async (reqBody = {}) => {
  const purpose = String(reqBody.purpose || 'checkout').trim();
  if (purpose === 'seller_registration' || purpose === 'franchise_registration') {
    const PlatformConfig = require('../models/PlatformConfig');
    const cfg = (await PlatformConfig.findOne({ key: 'default' }).lean()) || {};
    if (purpose === 'seller_registration') {
      const fee = Number(cfg.sellerRegistrationFee);
      return {
        purpose,
        amount: Number.isFinite(fee) && fee >= 0 ? fee : 500
      };
    }
    const fee = Number(cfg.franchiseRegistrationFee);
    return {
      purpose,
      amount: Number.isFinite(fee) && fee >= 0 ? fee : 500
    };
  }

  if (!reqBody.storeId || !Array.isArray(reqBody.items) || !reqBody.items.length) {
    const err = new Error(
      'Checkout payment requires storeId and items (server recalculates amount)'
    );
    err.statusCode = 400;
    throw err;
  }

  const quote = await quoteCheckout({
    storeId: reqBody.storeId,
    items: reqBody.items,
    orderType: reqBody.orderType || 'delivery',
    pincode: reqBody.pincode,
    city: reqBody.city,
    lat: reqBody.lat ?? reqBody.customerLat,
    lng: reqBody.lng ?? reqBody.customerLng,
    couponCode: reqBody.couponCode,
    walletUsed: reqBody.walletUsed,
    customerId: reqBody.customerId
  });

  if (!quote.ok) {
    const err = new Error(quote.message || 'Checkout not payable');
    err.statusCode = quote.statusCode || 400;
    err.quote = quote;
    throw err;
  }

  return {
    purpose: 'checkout',
    amount: round2(quote.grandTotal),
    quote
  };
};

async function linkReservationPayment(reservationId, { razorpayOrderId, paymentAttemptId }) {
  if (!reservationId || !razorpayOrderId) return;
  const InventoryReservation = require('../models/InventoryReservation');
  await InventoryReservation.updateOne(
    { _id: reservationId, status: 'held' },
    {
      $set: {
        razorpayOrderId,
        ...(paymentAttemptId ? { paymentAttemptId } : {})
      }
    }
  );
}

/**
 * POST /api/payments/razorpay/create-order
 */
const createRazorpayOrder = async (req, res, next) => {
  try {
    if (!(await isConfigured())) {
      return res.status(503).json({
        success: false,
        message:
          'Razorpay not configured. Admin → Settings → enter Razorpay Key Id and Key Secret, then Save.'
      });
    }
    const resolved = await resolvePayableAmount(req.body || {});
    const amount = Number(resolved.amount);
    if (!Number.isFinite(amount) || amount < 1) {
      return res.status(400).json({
        success: false,
        message:
          amount === 0
            ? 'Fee is ₹0 — payment not required'
            : 'amount (INR) must be at least 1',
        data: resolved.quote || undefined
      });
    }

    // Phase 3: checkout payments require a valid active inventory reservation
    let validatedReservation = null;
    if (resolved.purpose === 'checkout') {
      const reservationId = String(req.body.reservationId || '').trim();
      if (!reservationId) {
        return res.status(400).json({
          success: false,
          message: 'Active inventory reservation is required before payment'
        });
      }
      const { assertHoldActive, releaseInventoryHold } = require('../utils/inventory');
      const authUser =
        req.user?.role === 'customer' ? req.user._id || req.user.id : null;
      const holdCheck = await assertHoldActive(reservationId, req.body.storeId, {
        customerId: req.body.customerId || authUser,
        checkoutToken: req.body.checkoutToken,
        authUserId: authUser,
        items: req.body.items
      });
      if (!holdCheck.ok) {
        if (holdCheck.reason === 'expired') {
          await releaseInventoryHold(reservationId, 'expired');
        }
        return res.status(409).json({
          success: false,
          message: `Inventory reservation invalid (${holdCheck.reason})`
        });
      }
      // Quote vs hold store must match
      if (
        resolved.quote?.store?._id &&
        String(resolved.quote.store._id) !== String(holdCheck.hold.storeId)
      ) {
        return res.status(409).json({
          success: false,
          message: 'Reservation store does not match checkout quote'
        });
      }
      validatedReservation = holdCheck.hold;
    }

    // Recover existing open Razorpay order (refresh-safe + multi-click safe #4/#6)
    const attemptId = String(req.body.paymentAttemptId || '').trim();
    const accessToken = String(req.body.accessToken || '').trim();
    if (attemptId) {
      const existing = await PaymentAttempt.findById(attemptId);
      const tokenOk =
        !existing?.accessToken ||
        (accessToken && existing.accessToken === accessToken);
      if (
        existing &&
        tokenOk &&
        existing.status === 'pending_payment' &&
        existing.razorpayOrderId &&
        existing.expiresAt &&
        existing.expiresAt.getTime() > Date.now() &&
        Math.abs(Number(existing.amountPaise) - toPaise(amount)) <= 1
      ) {
        if (existing.reservationId) {
          await linkReservationPayment(existing.reservationId, {
            razorpayOrderId: existing.razorpayOrderId,
            paymentAttemptId: existing._id
          });
        }
        const keys = await getKeys();
        return res.json({
          success: true,
          data: {
            keyId: keys.keyId,
            purpose: resolved.purpose,
            razorpayOrderId: existing.razorpayOrderId,
            amount: existing.amountPaise,
            amountRupees: existing.amountPaise / 100,
            currency: 'INR',
            paymentAttemptId: existing._id,
            accessToken: existing.accessToken,
            reservationId: existing.reservationId,
            recovered: true,
            quote: resolved.quote || null
          }
        });
      }
    }

    // Same reservation already has an open attempt → reuse (spam clicks)
    const reservationId = String(
      req.body.reservationId || validatedReservation?._id || ''
    ).trim();
    if (reservationId && resolved.purpose === 'checkout') {
      const blocked = await blockingCheckoutAttempt(reservationId, amount);
      if (blocked) {
        return res.status(409).json({
          success: false,
          message:
            'A payment for this checkout is still unresolved. Wait for it to finish before trying again.',
          data: {
            paymentAttemptId: blocked._id,
            accessToken: blocked.accessToken,
            status: blocked.status,
            razorpayOrderId: blocked.razorpayOrderId,
            razorpayPaymentId: blocked.razorpayPaymentId || '',
            reservationId: blocked.reservationId
          }
        });
      }
      const open = await PaymentAttempt.findOne({
        reservationId,
        status: 'pending_payment',
        expiresAt: { $gt: new Date() },
        razorpayOrderId: { $ne: '' }
      }).sort({ createdAt: -1 });
      if (open) {
        await linkReservationPayment(reservationId, {
          razorpayOrderId: open.razorpayOrderId,
          paymentAttemptId: open._id
        });
        const keys = await getKeys();
        return res.json({
          success: true,
          data: {
            keyId: keys.keyId,
            purpose: resolved.purpose,
            razorpayOrderId: open.razorpayOrderId,
            amount: open.amountPaise,
            amountRupees: open.amountPaise / 100,
            currency: 'INR',
            paymentAttemptId: open._id,
            accessToken: open.accessToken,
            reservationId: open.reservationId,
            checkoutToken: req.body.checkoutToken || '',
            recovered: true,
            quote: resolved.quote || null
          }
        });
      }
    }

    const amountPaise = toPaise(amount);
    const receipt = `japto_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4)}`.slice(
      0,
      40
    );
    const rzp = await getRazorpay();
    const order = await rzp.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt,
        notes: {
        source: `japto_${resolved.purpose}`,
        purpose: resolved.purpose,
        customerName: String(req.body.customerName || '').slice(0, 80),
        customerPhone: String(req.body.customerPhone || '').slice(0, 20),
        ...(reservationId ? { reservationId: String(reservationId).slice(0, 40) } : {})
      }
    });

    let paymentAttemptId = null;
    let attemptAccessToken = null;
    if (resolved.purpose === 'checkout' && resolved.quote) {
      const q = resolved.quote;
      const expiresAt = new Date(Date.now() + (HOLD_MS || 10 * 60 * 1000));
      attemptAccessToken = newAccessToken();
      const attempt = await PaymentAttempt.create({
        status: 'pending_payment',
        storeId: req.body.storeId,
        customerName: req.body.customerName || '',
        customerPhone: req.body.customerPhone || '',
        deliveryAddress: req.body.deliveryAddress || '',
        pincode: req.body.pincode || '',
        city: req.body.city || '',
        orderType: req.body.orderType || 'delivery',
        timeSlot: req.body.timeSlot || '',
        items: (q.lines || []).map((l) => ({
          productId: l.productId,
          productName: l.name,
          unitSpec: l.unitSpec,
          quantity: l.quantity,
          unitPrice: l.unitPrice
        })),
        itemsTotal: q.itemsTotal,
        deliveryFee: q.deliveryFee,
        discountAmount: q.discount,
        walletUsed: q.walletApplied,
        grandTotal: q.grandTotal,
        amountPaise,
        couponCode: q.coupon?.valid ? q.coupon.code : '',
        reservationId: reservationId || validatedReservation?._id || undefined,
        checkoutTokenHash: validatedReservation?.checkoutTokenHash || '',
        customerId: validatedReservation?.customerId || req.body.customerId || undefined,
        razorpayOrderId: order.id,
        accessToken: attemptAccessToken,
        quoteSnapshot: {
          itemsTotal: q.itemsTotal,
          deliveryFee: q.deliveryFee,
          discount: q.discount,
          grandTotal: q.grandTotal
        },
        expiresAt
      });
      paymentAttemptId = attempt._id;
      if (reservationId) {
        await linkReservationPayment(reservationId, {
          razorpayOrderId: order.id,
          paymentAttemptId: attempt._id
        });
      }
    }

    const keys = await getKeys();
    res.status(201).json({
      success: true,
      data: {
        keyId: keys.keyId,
        purpose: resolved.purpose,
        razorpayOrderId: order.id,
        amount: order.amount,
        amountRupees: amountPaise / 100,
        currency: order.currency,
        receipt: order.receipt,
        paymentAttemptId,
        accessToken: attemptAccessToken,
        checkoutToken: req.body.checkoutToken || '',
        quote: resolved.quote
          ? {
              itemsTotal: resolved.quote.itemsTotal,
              deliveryFee: resolved.quote.deliveryFee,
              discount: resolved.quote.discount,
              grandTotal: resolved.quote.grandTotal,
              priceChanges: resolved.quote.priceChanges,
              stockCorrections: resolved.quote.stockCorrections
            }
          : null
      }
    });
  } catch (error) {
    if (error.quote) {
      return res.status(error.statusCode || 400).json({
        success: false,
        message: error.message,
        data: error.quote
      });
    }
    next(error);
  }
};

/**
 * POST /api/payments/razorpay/verify
 */
const verifyRazorpayPayment = async (req, res, next) => {
  try {
    if (!(await isConfigured())) {
      return res.status(503).json({
        success: false,
        message: 'Razorpay is not configured'
      });
    }
    const {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature
    } = req.body || {};

    if (!orderId || !paymentId || !signature) {
      return res.status(400).json({
        success: false,
        message: 'razorpay_order_id, razorpay_payment_id and razorpay_signature are required'
      });
    }

    const ok = await verifyPaymentSignature({ orderId, paymentId, signature });
    if (!ok) {
      return res.status(400).json({
        success: false,
        message: 'Invalid payment signature'
      });
    }

    let method = 'ONLINE';
    let amountPaise = null;
    try {
      const rzp = await getRazorpay();
      const payment = await rzp.payments.fetch(paymentId);
      method = mapRazorpayMethod(payment.method);
      amountPaise = Number(payment.amount);
      if (payment.status !== 'captured' && payment.status !== 'authorized') {
        return res.status(400).json({
          success: false,
          message: `Payment not successful (status: ${payment.status})`
        });
      }
    } catch {
      if (req.body.amount != null) amountPaise = toPaise(req.body.amount);
    }

    markVerified(paymentId, {
      amountPaise,
      orderId,
      method,
      source: 'verify'
    });

    // Link payment to persisted attempt (refresh / duplicate-safe)
    let paymentAttemptId = null;
    try {
      const attempt = await PaymentAttempt.findOneAndUpdate(
        {
          razorpayOrderId: orderId,
          status: { $in: ['pending_payment', 'paid'] }
        },
        {
          status: 'paid',
          razorpayPaymentId: paymentId
        },
        { new: true }
      );
      paymentAttemptId = attempt?._id || null;
    } catch {
      /* non-blocking */
    }

    res.json({
      success: true,
      data: {
        verified: true,
        paymentId,
        razorpayOrderId: orderId,
        paymentMode: method,
        paymentTxnId: paymentId,
        paymentAttemptId
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/payments/razorpay/webhook
 */
const razorpayWebhook = async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const raw =
      Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));

    const keys = await getKeys();
    // Signature verification is mandatory — reject if secret missing or signature invalid
    if (!keys.webhookSecret) {
      return res.status(503).json({
        success: false,
        message:
          'Razorpay webhook secret is not configured. Admin → Settings → set Webhook Secret.'
      });
    }
    if (!signature) {
      return res.status(400).json({
        success: false,
        message: 'Missing x-razorpay-signature header'
      });
    }
    const ok = await verifyWebhookSignature(raw, signature);
    if (!ok) {
      return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
    }

    const payload = Buffer.isBuffer(req.body)
      ? JSON.parse(req.body.toString('utf8'))
      : req.body;
    const event = payload?.event;
    const payment = payload?.payload?.payment?.entity;

    if (event === 'payment.captured' && payment?.id) {
      // Idempotent mark (#12) — duplicate webhooks are safe
      markVerified(payment.id, {
        amountPaise: Number(payment.amount),
        orderId: payment.order_id || '',
        method: mapRazorpayMethod(payment.method),
        source: 'webhook'
      });

      const order = await Order.findOneAndUpdate(
        {
          $or: [
            { paymentTxnId: payment.id },
            { razorpayPaymentId: payment.id },
            { razorpayOrderId: payment.order_id }
          ],
          paymentStatus: { $ne: 'paid' }
        },
        {
          $set: {
            paymentStatus: 'paid',
            paymentTxnId: payment.id,
            razorpayPaymentId: payment.id,
            ...(payment.order_id ? { razorpayOrderId: payment.order_id } : {}),
            paymentMode: mapRazorpayMethod(payment.method)
          }
        },
        { new: true }
      );

      // Claim attempt once — duplicate webhooks skip side effects
      const attempt = await PaymentAttempt.findOneAndUpdate(
        {
          $or: [
            { razorpayOrderId: payment.order_id },
            { razorpayPaymentId: payment.id }
          ],
          webhookProcessedAt: { $exists: false }
        },
        {
          $set: {
            razorpayPaymentId: payment.id,
            webhookProcessedAt: new Date(),
            ...(order
              ? { status: 'placed', orderId: order._id }
              : { status: 'paid' })
          }
        },
        { new: true }
      );

      if (attempt?.reservationId && payment.order_id && attempt.razorpayOrderId === payment.order_id) {
        const InventoryReservation = require('../models/InventoryReservation');
        await InventoryReservation.updateOne(
          {
            _id: attempt.reservationId,
            status: 'held',
            $or: [{ razorpayOrderId: '' }, { razorpayOrderId: payment.order_id }]
          },
          {
            $set: {
              razorpayOrderId: payment.order_id,
              paymentAttemptId: attempt._id
            }
          }
        );
      }

      if (attempt && !order && attempt.reservationId) {
        const { assertHoldActive } = require('../utils/inventory');
        const hold = await assertHoldActive(attempt.reservationId, attempt.storeId, {
          requireOwnership: false
        });
        if (!hold.ok) {
          // #13 payment success + reservation expiry → durable refund
          const { enqueueRefund } = require('../utils/refundService');
          await enqueueRefund({
            paymentId: payment.id,
            razorpayOrderId: payment.order_id || '',
            paymentAttemptId: attempt._id,
            amountPaise: Number(payment.amount),
            reason: 'Late payment after stock hold expired'
          });
          attempt.lastError = 'Auto-refund queued: reservation expired before order place';
          await attempt.save();
        }
      }
    }

    if (event === 'payment.failed' && payment?.id) {
      const order = await Order.findOne({
        $or: [{ razorpayOrderId: payment.order_id }, { paymentTxnId: payment.id }]
      });
      if (order && order.paymentStatus === 'pending') {
        order.paymentStatus = 'failed';
        await order.save();
      }
      await PaymentAttempt.updateMany(
        {
          $or: [{ razorpayOrderId: payment.order_id }, { razorpayPaymentId: payment.id }],
          status: 'pending_payment'
        },
        { status: 'failed' }
      );
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Razorpay webhook error:', error.message);
    res.status(500).json({ success: false, message: 'Webhook handler error' });
  }
};

async function blockingCheckoutAttempt(reservationId, amountRupees) {
  if (!reservationId) return null;
  const unresolved = await PaymentAttempt.findOne({
    reservationId,
    status: { $in: ['paid', 'placing'] },
    $or: [{ orderId: null }, { orderId: { $exists: false } }]
  }).sort({ createdAt: -1 });
  if (unresolved) return unresolved;
  const open = await PaymentAttempt.findOne({
    reservationId,
    status: 'pending_payment',
    expiresAt: { $gt: new Date() },
    razorpayOrderId: { $ne: '' }
  }).sort({ createdAt: -1 });
  if (!open) return null;
  if (Math.abs(Number(open.amountPaise) - toPaise(amountRupees)) > 1) return open;
  return null;
}

module.exports = {
  getRazorpayConfig,
  createRazorpayOrder,
  verifyRazorpayPayment,
  razorpayWebhook,
  blockingCheckoutAttempt
};
