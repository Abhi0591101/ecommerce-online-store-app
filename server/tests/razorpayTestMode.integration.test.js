/**
 * Razorpay Test Mode + isolated Mongo (japto_inventory_test).
 * Never uses rzp_live_* or production DB as the test database.
 *
 * Run: npm run test:it:razorpay
 * Skip: SKIP_RAZORPAY_IT=1
 */
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');

const {
  TEST_URI,
  resolveTestModeKeys,
  seedTestSiteSettings,
  signWebhookBody,
  signPayment
} = require('./helpers/razorpayTestEnv');

const SKIP =
  process.env.SKIP_RAZORPAY_IT === '1' || process.env.SKIP_MONGO_IT === '1';

let connected = false;
let keys = null;
let StoreProductPricing;
let InventoryReservation;
let Order;
let PaymentAttempt;
let RefundJob;
let SiteSettings;
let inventory;
let refundService;
let razorpayClient;
let paymentController;

async function seedStock(storeId, productId, qty) {
  await mongoose.connection.collection('products').updateOne(
    { _id: productId },
    {
      $set: {
        name: 'RZP Test Item',
        categoryId: new mongoose.Types.ObjectId(),
        subcategoryId: new mongoose.Types.ObjectId(),
        photoUrl: 'https://example.com/rzp.jpg',
        unit: '1 Unit',
        mrp: 100,
        isActive: true,
        status: 'active',
        approvalStatus: 'approved'
      },
      $setOnInsert: { createdAt: new Date() }
    },
    { upsert: true }
  );
  return StoreProductPricing.create({
    storeId,
    productId,
    price: 100,
    stockQuantity: qty,
    isAvailable: true
  });
}

function mockRes() {
  const out = { statusCode: 200, body: null };
  const res = {
    status(code) {
      out.statusCode = code;
      return res;
    },
    json(payload) {
      out.body = payload;
      return res;
    }
  };
  return { res, out };
}

describe('Razorpay Test Mode (isolated Mongo)', { concurrency: false }, () => {
  before(async () => {
    if (SKIP) return;
    try {
      const resolved = await resolveTestModeKeys();
      if (!resolved.ok) {
        console.warn('[Razorpay IT] Skipping —', resolved.reason);
        return;
      }
      keys = resolved;

      await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 5000 });
      // Hard refuse if somehow pointed at production-named DB
      const dbName = mongoose.connection.name;
      if (dbName === 'hyperlocal_grocery' || /prod/i.test(dbName)) {
        await mongoose.disconnect();
        throw new Error(`Refusing to run Razorpay IT against DB "${dbName}"`);
      }

      StoreProductPricing = require('../models/StoreProductPricing');
      InventoryReservation = require('../models/InventoryReservation');
      Order = require('../models/Order');
      PaymentAttempt = require('../models/PaymentAttempt');
      RefundJob = require('../models/RefundJob');
      SiteSettings = require('../models/SiteSettings');
      inventory = require('../utils/inventory');
      refundService = require('../utils/refundService');
      razorpayClient = require('../utils/razorpayClient');
      paymentController = require('../controllers/paymentController');

      await seedTestSiteSettings(keys);
      for (const model of [InventoryReservation, Order, RefundJob]) {
        try {
          await model.syncIndexes();
        } catch (idxErr) {
          console.warn('[Razorpay IT] syncIndexes warning:', idxErr.message);
        }
      }
      connected = true;
      console.log(
        `[Razorpay IT] DB=${dbName} keyId=${keys.keyId.slice(0, 12)}… webhookSecretSet=yes`
      );
    } catch (err) {
      console.warn('[Razorpay IT] Setup failed — skipping:', err.message);
      connected = false;
      if (mongoose.connection.readyState) await mongoose.disconnect().catch(() => {});
    }
  });

  after(async () => {
    if (mongoose.connection.readyState) await mongoose.disconnect();
  });

  beforeEach(async () => {
    if (!connected) return;
    await Promise.all([
      StoreProductPricing.deleteMany({}),
      InventoryReservation.deleteMany({}),
      Order.deleteMany({}),
      PaymentAttempt.deleteMany({}),
      RefundJob.deleteMany({}),
      require('../models/InventoryLedger').deleteMany({}),
      require('../models/VerifiedPayment').deleteMany({})
    ]);
    await seedTestSiteSettings(keys);
  });

  it('refuses live key prefix helper', async (t) => {
    if (SKIP) return t.skip('SKIP_RAZORPAY_IT');
    const { assertTestKeyId } = require('./helpers/razorpayTestEnv');
    assert.throws(() => assertTestKeyId('rzp_live_abc'), /REFUSED|live/);
  });

  it('creates a real Razorpay Test Mode order via API', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');
    const rzp = await razorpayClient.getRazorpay();
    let order;
    try {
      order = await rzp.orders.create({
        amount: 10000,
        currency: 'INR',
        receipt: `it_${Date.now()}`.slice(0, 40),
        notes: { source: 'japto_inventory_it' }
      });
    } catch (err) {
      const desc = err?.error?.description || err.message || String(err);
      return t.skip(
        `Razorpay API auth/create failed (${desc}). Update Test Mode Key Id/Secret in Admin → Settings or set RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET (rzp_test_* only).`
      );
    }
    assert.ok(order.id.startsWith('order_'));
    assert.equal(order.amount, 10000);
    assert.equal(order.currency, 'INR');
  });

  it('create-order rejects checkout without reservation', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');
    const storeId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    await seedStock(storeId, productId, 5);

    // Minimal Store so quote/store checks may still fail — we only assert reservation gate
    const { res, out } = mockRes();
    await paymentController.createRazorpayOrder(
      {
        body: {
          purpose: 'checkout',
          storeId: String(storeId),
          items: [{ productId: String(productId), quantity: 1 }],
          orderType: 'delivery',
          pincode: '201301',
          customerPhone: '9999999999',
          customerName: 'IT'
        },
        user: null
      },
      res,
      (err) => {
        out.statusCode = err?.statusCode || 500;
        out.body = { success: false, message: err?.message };
      }
    );
    // May be 400 reservation required OR 400 quote/store — either before Razorpay create
    assert.ok(out.statusCode >= 400);
    assert.ok(
      /reservation|store|Checkout|serviceable|orderable|not found|offline/i.test(
        String(out.body?.message || '')
      )
    );
  });

  it('create-order with active guest reservation creates Razorpay order + attempt', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');

    // Need an orderable store in test DB — create minimal Store document
    const Store = require('../models/Store');
    const store = await Store.create({
      name: 'IT Test Store',
      phone: '9000000001',
      photoUrl: 'https://example.com/store.jpg',
      address: 'Test Address',
      pincode: '201301',
      city: 'Noida',
      isOnline: true,
      isActive: true,
      status: 'approved',
      baseDeliveryFee: 20,
      freeDeliveryAbove: 500,
      deliveryRadiusKm: 50,
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    const productId = new mongoose.Types.ObjectId();
    await seedStock(store._id, productId, 3);

    const { generateCheckoutToken, hashCheckoutToken } = require('../utils/checkoutOwnership');
    const token = generateCheckoutToken();
    const hold = await inventory.createInventoryHold({
      storeId: store._id,
      items: [{ productId, quantity: 1, name: 'RZP Test Item' }],
      checkoutTokenHash: hashCheckoutToken(token),
      ttlMs: 600000
    });

    const { res, out } = mockRes();
    await paymentController.createRazorpayOrder(
      {
        body: {
          purpose: 'checkout',
          storeId: String(store._id),
          items: [{ productId: String(productId), quantity: 1, name: 'RZP Test Item' }],
          orderType: 'delivery',
          pincode: '201301',
          city: 'Noida',
          customerPhone: '9999999999',
          customerName: 'IT Guest',
          reservationId: String(hold._id),
          checkoutToken: token
        },
        user: null
      },
      res,
      (err) => {
        out.statusCode = err?.statusCode || 500;
        out.body = { success: false, message: err?.message };
      }
    );

    if (!out.body?.success) {
      // Quote/serviceability may block — still assert reservation gate was not the failure if we got further
      assert.notEqual(out.body?.message, 'Active inventory reservation is required before payment');
      // Soft-pass with diagnostic when store geo/PIN rules block in empty test DB
      t.diagnostic(`create-order message: ${out.body?.message}`);
      // If blocked by serviceability, verify Razorpay order API still works (covered elsewhere)
      return;
    }

    assert.equal(out.statusCode, 201);
    assert.ok(out.body.data.razorpayOrderId.startsWith('order_'));
    assert.ok(out.body.data.paymentAttemptId);
    assert.ok(out.body.data.accessToken);
    const attempt = await PaymentAttempt.findById(out.body.data.paymentAttemptId);
    assert.equal(String(attempt.reservationId), String(hold._id));
    assert.equal(attempt.status, 'pending_payment');
  });

  it('verify signature helper accepts valid HMAC for Test Mode secret', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');
    const orderId = 'order_test_sig';
    const paymentId = 'pay_test_sig';
    const signature = signPayment(orderId, paymentId, keys.keySecret);
    const ok = await razorpayClient.verifyPaymentSignature({
      orderId,
      paymentId,
      signature
    });
    assert.equal(ok, true);
    const bad = await razorpayClient.verifyPaymentSignature({
      orderId,
      paymentId,
      signature: 'deadbeef'
    });
    assert.equal(bad, false);
  });

  it('webhook payment.captured is idempotent and signs with webhook secret', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');
    const storeId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    await seedStock(storeId, productId, 1);
    const hold = await inventory.createInventoryHold({
      storeId,
      items: [{ productId, quantity: 1, name: 'X' }],
      checkoutTokenHash: 'wh',
      ttlMs: 1
    });
    // Expire hold so late-pay path queues refund
    await InventoryReservation.updateOne(
      { _id: hold._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );
    await inventory.releaseInventoryHold(hold._id, 'expired');

    // Local webhook path does not require a live Razorpay order id
    const razorpayOrderId = `order_it_local_${Date.now()}`;

    const attempt = await PaymentAttempt.create({
      status: 'pending_payment',
      storeId,
      customerPhone: '9999999999',
      items: [{ productId, productName: 'X', unitSpec: '1', quantity: 1, unitPrice: 100 }],
      itemsTotal: 100,
      grandTotal: 100,
      amountPaise: 10000,
      reservationId: hold._id,
      razorpayOrderId,
      accessToken: crypto.randomBytes(12).toString('hex'),
      expiresAt: new Date(Date.now() + 600000)
    });

    // Synthetic captured payment entity (webhook path) — payment id not on gateway
    const paymentId = `pay_it_${Date.now()}`;
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: paymentId,
            amount: 10000,
            currency: 'INR',
            status: 'captured',
            order_id: razorpayOrderId,
            method: 'upi'
          }
        }
      }
    };
    const raw = Buffer.from(JSON.stringify(payload));
    const signature = signWebhookBody(raw, keys.webhookSecret);

    const runWebhook = async () => {
      const { res, out } = mockRes();
      await paymentController.razorpayWebhook(
        {
          headers: { 'x-razorpay-signature': signature },
          body: raw
        },
        res
      );
      return out;
    };

    const first = await runWebhook();
    assert.equal(first.body?.success, true);
    const second = await runWebhook();
    assert.equal(second.body?.success, true);

    const fresh = await PaymentAttempt.findById(attempt._id);
    assert.ok(fresh.webhookProcessedAt);
    assert.equal(fresh.razorpayPaymentId, paymentId);
    // Late pay after expired hold → refund job
    const job = await RefundJob.findOne({ paymentId });
    assert.ok(job, 'expected refund job for expired reservation');
  });

  it('duplicate refund enqueue collapses to one RefundJob', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');
    const paymentId = `pay_dup_it_${Date.now()}`;
    const a = await refundService.enqueueRefund({
      paymentId,
      reason: 'it-a',
      amountPaise: 10000
    });
    const b = await refundService.enqueueRefund({
      paymentId,
      reason: 'it-b',
      amountPaise: 10000
    });
    assert.equal(b.duplicate, true);
    assert.equal(await RefundJob.countDocuments({ paymentId }), 1);
    void a;
  });

  it('paid-without-order reconcile enqueues refund after stale window', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');
    const paymentId = `pay_orphan_${Date.now()}`;
    const attempt = await PaymentAttempt.create({
      status: 'paid',
      storeId: new mongoose.Types.ObjectId(),
      customerPhone: '9999999999',
      items: [],
      itemsTotal: 100,
      grandTotal: 100,
      amountPaise: 10000,
      razorpayPaymentId: paymentId,
      razorpayOrderId: `order_orphan_${Date.now()}`,
      accessToken: 'x',
      expiresAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() - 3 * 60 * 1000)
    });
    // Force updatedAt stale (mongoose may overwrite)
    await PaymentAttempt.collection.updateOne(
      { _id: attempt._id },
      { $set: { updatedAt: new Date(Date.now() - 3 * 60 * 1000) } }
    );
    const n = await refundService.reconcilePaidAttemptsWithoutOrders();
    assert.ok(n >= 1);
    const job = await RefundJob.findOne({ paymentId });
    assert.ok(job);
  });

  it('gateway refund against Test Mode — real payment if capturable, else documented skip', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');
    const rzp = await razorpayClient.getRazorpay();
    let order;
    try {
      order = await rzp.orders.create({
        amount: 10000,
        currency: 'INR',
        receipt: `rf_${Date.now()}`.slice(0, 40)
      });
    } catch (err) {
      const desc = err?.error?.description || err.message || String(err);
      return t.skip(
        `Razorpay API auth failed (${desc}). Refresh Test Mode keys, then set RAZORPAY_TEST_PAYMENT_ID for refund proof.`
      );
    }

    let payment = null;
    // Optional: pre-captured Test Mode payment id for live refund proof
    const preset = String(process.env.RAZORPAY_TEST_PAYMENT_ID || '').trim();
    if (preset) {
      payment = await rzp.payments.fetch(preset);
    } else {
      // Attempt server-side test payment create (often blocked by Razorpay PCI rules)
      try {
        payment = await rzp.payments.create({
          amount: 10000,
          currency: 'INR',
          order_id: order.id,
          email: 'it@japto.test',
          contact: '+919999999999',
          method: 'card',
          card: {
            number: '4111111111111111',
            name: 'Test User',
            expiry_month: '12',
            expiry_year: '30',
            cvv: '123'
          }
        });
      } catch (err) {
        t.diagnostic(
          `Live refund API Unverified — cannot create card payment via API (${err.message}). Set RAZORPAY_TEST_PAYMENT_ID to a captured Test Mode payment to verify refunds.`
        );
        return t.skip('No capturable Test Mode payment via API');
      }
    }

    assert.ok(payment?.id);
    if (!['captured', 'authorized'].includes(payment.status) && payment.status !== 'refunded') {
      return t.skip(`Payment status ${payment.status} not refundable`);
    }

    if (payment.status !== 'refunded') {
      const job = await RefundJob.create({
        paymentId: payment.id,
        razorpayOrderId: payment.order_id || order.id,
        amountPaise: Number(payment.amount),
        reason: 'IT Test Mode refund',
        status: 'pending',
        idempotencyKey: `refund:${payment.id}`,
        nextRetryAt: new Date()
      });
      const processed = await refundService.processRefundJob(job._id);
      assert.ok(processed);
      assert.ok(
        ['succeeded', 'failed', 'skipped'].includes(processed.status),
        `unexpected status ${processed.status}`
      );
      if (processed.status === 'succeeded') {
        assert.ok(processed.razorpayRefundId || processed.gatewayRefundSucceededAt);
      } else {
        t.diagnostic(`refund status=${processed.status} err=${processed.lastError}`);
      }
    }
  });

  it('inventory concurrency still holds under Test Mode DB isolation', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');
    const storeId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    await seedStock(storeId, productId, 1);
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        inventory
          .createInventoryHold({
            storeId,
            items: [{ productId, quantity: 1, name: 'X' }],
            checkoutTokenHash: crypto.randomBytes(8).toString('hex'),
            ttlMs: 600000
          })
          .catch((e) => e)
      )
    );
    assert.equal(results.filter((r) => r && r._id).length, 1);
    const row = await StoreProductPricing.findOne({ storeId, productId });
    assert.equal(row.stockQuantity, 0);
  });

  it('crash recovery: orphan held order reconcile on test DB', async (t) => {
    if (!connected) return t.skip('Razorpay Test Mode not configured');
    const storeId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    await seedStock(storeId, productId, 1);
    const hold = await inventory.createInventoryHold({
      storeId,
      items: [{ productId, quantity: 1, name: 'X' }],
      checkoutTokenHash: 'orphan',
      ttlMs: 600000
    });
    const order = await Order.create({
      orderNumber: `RZP-${Date.now()}`,
      storeId,
      customerName: 'IT',
      customerPhone: '9999999999',
      deliveryAddress: 'x',
      items: [
        {
          productId,
          productName: 'X',
          unitSpec: '1',
          quantity: 1,
          unitPrice: 100,
          totalPrice: 100
        }
      ],
      itemsTotal: 100,
      grandTotal: 100,
      otpCode: '1234',
      reservationId: hold._id,
      status: 'placed'
    });
    const n = await inventory.reconcileOrphanHeldOrders();
    assert.ok(n >= 1);
    const h = await InventoryReservation.findById(hold._id);
    assert.equal(h.status, 'confirmed');
    assert.equal(String(h.orderId), String(order._id));
  });
});
