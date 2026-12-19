/**
 * Checkout token is required on the reservation and must survive place-order.
 * Isolated DB: japto_inventory_test. Deletes only rows this file creates.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { generateCheckoutToken, hashCheckoutToken } = require('../utils/checkoutOwnership');

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

describe('checkout token through place order', { concurrency: false }, () => {
  let Store;
  let Product;
  let StoreProductPricing;
  let Order;
  let InventoryReservation;
  let PaymentAttempt;
  let RefundJob;
  let inventory;
  let placeOrder;
  let blockingCheckoutAttempt;
  let markVerified;
  const created = { stores: [], products: [], orders: [], holds: [], payments: [] };
  const stamp = `${Date.now()}`;

  before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    Store = require('../models/Store');
    Product = require('../models/Product');
    StoreProductPricing = require('../models/StoreProductPricing');
    Order = require('../models/Order');
    InventoryReservation = require('../models/InventoryReservation');
    PaymentAttempt = require('../models/PaymentAttempt');
    RefundJob = require('../models/RefundJob');
    inventory = require('../utils/inventory');
    ({ placeOrder } = require('../controllers/orderController'));
    ({ blockingCheckoutAttempt } = require('../controllers/paymentController'));
    ({ markVerified } = require('../utils/verifiedPayments'));
  });

  after(async () => {
    if (mongoose.connection.readyState !== 1) return;
    await RefundJob.deleteMany({ paymentId: { $in: created.payments } });
    await PaymentAttempt.deleteMany({ reservationId: { $in: created.holds } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await InventoryReservation.deleteMany({ _id: { $in: created.holds } });
    await StoreProductPricing.deleteMany({ storeId: { $in: created.stores } });
    await Product.deleteMany({ _id: { $in: created.products } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await mongoose.disconnect();
  });

  async function shop(stock = 5) {
    const store = await Store.create({
      name: `Token Store ${stamp}`,
      phone: '9000001111',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      city: 'Noida',
      isOnline: true,
      isActive: true,
      status: 'approved',
      pickupAvailable: true,
      minOrderValue: 0,
      baseDeliveryFee: 0,
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    const product = await Product.create({
      categoryId: new mongoose.Types.ObjectId(),
      subcategoryId: new mongoose.Types.ObjectId(),
      name: 'Token Rice',
      unit: '1kg',
      photoUrl: 'https://example.com/p.jpg',
      mrp: 100,
      isActive: true,
      status: 'active',
      approvalStatus: 'approved'
    });
    created.products.push(product._id);
    await StoreProductPricing.create({
      storeId: store._id,
      productId: product._id,
      price: 80,
      stockQuantity: stock,
      isAvailable: true
    });
    return { store, product };
  }

  function invoke(body) {
    return new Promise((resolve) => {
      const req = { body, user: null, app: { get: () => null } };
      const res = {
        statusCode: 200,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          resolve({ status: this.statusCode, body: payload });
        }
      };
      placeOrder(req, res, (err) => {
        resolve({
          status: err?.statusCode || 500,
          body: { success: false, message: err?.message || 'failed' }
        });
      });
    });
  }

  function baseBody(store, product, extra = {}) {
    return {
      storeId: String(store._id),
      items: [{ productId: String(product._id), quantity: 1, name: 'Token Rice' }],
      orderType: 'pickup',
      customerName: 'Guest Buyer',
      customerPhone: '9999991111',
      deliveryAddress: 'Lane',
      pincode: '201301',
      paymentMode: 'COD',
      ...extra
    };
  }

  it('refunds a paid guest order once when the checkout token is missing', async () => {
    const { store, product } = await shop();
    const token = generateCheckoutToken();
    const hold = await inventory.createInventoryHold({
      storeId: store._id,
      items: [{ productId: product._id, quantity: 1 }],
      checkoutTokenHash: hashCheckoutToken(token),
      ttlMs: 600000
    });
    created.holds.push(hold._id);
    const paymentId = `pay_missing_${stamp}`;
    created.payments.push(paymentId);
    const result = await invoke(
      baseBody(store, product, {
        paymentMode: 'ONLINE',
        reservationId: String(hold._id),
        razorpayPaymentId: paymentId,
        razorpayOrderId: `order_missing_${stamp}`,
        paymentTxnId: paymentId
      })
    );
    assert.equal(result.status, 409);
    const message = result.body.message || '';
    assert.match(message, /checkout_token_required/);
    assert.equal(message.split('Payment auto-refund initiated').length - 1, 1);
    assert.equal(await RefundJob.countDocuments({ paymentId }), 1);
    assert.equal((await InventoryReservation.findById(hold._id)).status, 'held');
  });

  it('places COD for a guest when the checkout token matches the hold', async () => {
    const { store, product } = await shop();
    const token = generateCheckoutToken();
    const hold = await inventory.createInventoryHold({
      storeId: store._id,
      items: [{ productId: product._id, quantity: 1 }],
      checkoutTokenHash: hashCheckoutToken(token),
      ttlMs: 600000
    });
    created.holds.push(hold._id);
    const result = await invoke(
      baseBody(store, product, {
        reservationId: String(hold._id),
        checkoutToken: token,
        idempotencyKey: `cod-token-${stamp}`
      })
    );
    assert.equal(result.status, 201, result.body.message);
    created.orders.push(result.body.data.orderId);
    assert.equal(result.body.data.paymentMode, 'COD');
    assert.equal((await InventoryReservation.findById(hold._id)).status, 'confirmed');
    const stock = await StoreProductPricing.findOne({ storeId: store._id, productId: product._id });
    assert.equal(stock.stockQuantity, 4);
    const again = await invoke(
      baseBody(store, product, {
        reservationId: String(hold._id),
        checkoutToken: token,
        idempotencyKey: `cod-token-${stamp}`
      })
    );
    assert.equal(again.status, 200);
    assert.equal(again.body.data.idempotent, true);
    const stockAgain = await StoreProductPricing.findOne({ storeId: store._id, productId: product._id });
    assert.equal(stockAgain.stockQuantity, 4);
    assert.equal(await Order.countDocuments({ reservationId: hold._id }), 1);
  });

  it('places a verified online payment once when the Razorpay order is linked to the hold', async () => {
    const { store, product } = await shop();
    const token = generateCheckoutToken();
    const hash = hashCheckoutToken(token);
    const hold = await inventory.createInventoryHold({
      storeId: store._id,
      items: [{ productId: product._id, quantity: 1 }],
      checkoutTokenHash: hash,
      ttlMs: 600000
    });
    created.holds.push(hold._id);
    const paymentId = `pay_linked_${stamp}`;
    const razorpayOrderId = `order_linked_${stamp}`;
    created.payments.push(paymentId);
    await PaymentAttempt.create({
      status: 'paid',
      storeId: store._id,
      customerName: 'Guest Buyer',
      customerPhone: '9999991111',
      deliveryAddress: 'Lane',
      orderType: 'pickup',
      items: [{ productId: product._id, productName: 'Token Rice', quantity: 1, unitPrice: 80 }],
      grandTotal: 80,
      amountPaise: 8000,
      reservationId: hold._id,
      checkoutTokenHash: hash,
      razorpayOrderId,
      razorpayPaymentId: paymentId,
      accessToken: `access_${stamp}_linked`,
      expiresAt: new Date(Date.now() + 600000)
    });
    await InventoryReservation.updateOne({ _id: hold._id }, { $set: { razorpayOrderId } });
    markVerified(paymentId, { amountPaise: 8000, orderId: razorpayOrderId, method: 'UPI', source: 'verify' });
    const result = await invoke(
      baseBody(store, product, {
        paymentMode: 'ONLINE',
        reservationId: String(hold._id),
        razorpayPaymentId: paymentId,
        razorpayOrderId,
        paymentTxnId: paymentId
      })
    );
    assert.equal(result.status, 201, result.body.message);
    created.orders.push(result.body.data.orderId);
    assert.equal(result.body.data.paymentStatus, 'paid');
    assert.equal((await InventoryReservation.findById(hold._id)).status, 'confirmed');
    const stock = await StoreProductPricing.findOne({ storeId: store._id, productId: product._id });
    assert.equal(stock.stockQuantity, 4);
    const again = await invoke(
      baseBody(store, product, {
        paymentMode: 'ONLINE',
        reservationId: String(hold._id),
        razorpayPaymentId: paymentId,
        razorpayOrderId,
        paymentTxnId: paymentId
      })
    );
    assert.equal(again.status, 200);
    assert.equal(again.body.data.idempotent, true);
    const stockAgain = await StoreProductPricing.findOne({ storeId: store._id, productId: product._id });
    assert.equal(stockAgain.stockQuantity, 4);
    assert.equal(await Order.countDocuments({ razorpayPaymentId: paymentId }), 1);
  });

  it('blocks a new payment while the previous one is still unresolved', async () => {
    const reservationId = new mongoose.Types.ObjectId();
    created.holds.push(reservationId);
    await PaymentAttempt.create({
      status: 'paid',
      storeId: new mongoose.Types.ObjectId(),
      customerName: 'Buyer',
      customerPhone: '9999991111',
      deliveryAddress: 'Lane',
      orderType: 'pickup',
      grandTotal: 80,
      amountPaise: 8000,
      reservationId,
      razorpayOrderId: `order_block_${stamp}`,
      razorpayPaymentId: `pay_block_${stamp}`,
      accessToken: `access_${stamp}_block`,
      expiresAt: new Date(Date.now() + 600000)
    });
    const blocked = await blockingCheckoutAttempt(reservationId, 80);
    assert.equal(blocked.status, 'paid');
    await PaymentAttempt.updateOne({ reservationId }, { $set: { status: 'placed', orderId: new mongoose.Types.ObjectId() } });
    assert.equal(await blockingCheckoutAttempt(reservationId, 80), null);
  });
});
