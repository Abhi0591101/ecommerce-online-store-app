/**
 * DM-020 — COD safety that does not assign a collector.
 * Isolated DB: japto_inventory_test. Deletes only rows this file creates.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const {
  isOnlinePaid,
  isUnpaidCod,
  approvedCodCollector,
  codCollectionOnComplete,
  guardPaymentPatch,
  COLLECTOR_APPROVAL
} = require('../utils/codSafety');

describe('COD safety policy', () => {
  it('does not treat an online payment as unpaid COD', () => {
    assert.equal(isOnlinePaid({ paymentMode: 'UPI', paymentStatus: 'paid' }), true);
    assert.equal(isUnpaidCod({ paymentMode: 'UPI', paymentStatus: 'paid' }), false);
    assert.equal(isUnpaidCod({ paymentMode: 'COD', paymentStatus: 'pending', razorpayPaymentId: 'pay_1' }), false);
    assert.equal(isUnpaidCod({ paymentMode: 'COD', paymentStatus: 'pending' }), true);
    assert.equal(isUnpaidCod({ paymentMode: 'COD', paymentStatus: 'paid' }), false);
  });

  it('names the collector and does not collect on completion', () => {
    assert.equal(approvedCodCollector('japto'), 'driver');
    assert.equal(approvedCodCollector('seller_own'), 'store_owner');
    assert.equal(approvedCodCollector('pickup'), 'store_owner');
    assert.equal(approvedCodCollector('unselected'), null);
    for (const order of [
      { paymentMode: 'COD', paymentStatus: 'pending', deliveryMethod: 'japto', fulfillmentLock: 'japto' },
      { paymentMode: 'COD', paymentStatus: 'pending', deliveryMethod: 'seller_own', fulfillmentLock: 'seller_own' },
      { paymentMode: 'COD', paymentStatus: 'pending', orderType: 'pickup', fulfillmentLock: 'pickup' }
    ]) {
      const decision = codCollectionOnComplete(order);
      assert.equal(decision.collect, false);
      assert.equal(decision.reason, 'confirmation_required');
    }
    const open = codCollectionOnComplete({
      paymentMode: 'COD',
      paymentStatus: 'pending',
      deliveryMethod: 'unselected',
      fulfillmentLock: 'none'
    });
    assert.equal(open.collect, false);
    assert.equal(open.needsApproval, true);
    assert.equal(open.message, COLLECTOR_APPROVAL);
    const online = codCollectionOnComplete({ paymentMode: 'CARD', paymentStatus: 'paid', deliveryMethod: 'japto' });
    assert.equal(online.collect, false);
    assert.equal(online.reason, 'online_paid');
  });

  it('blocks payment rewrites and a COD paid mark', () => {
    const cod = { paymentMode: 'COD', paymentStatus: 'pending', paymentTxnId: '' };
    const online = { paymentMode: 'UPI', paymentStatus: 'paid', paymentTxnId: 'pay_1' };
    assert.equal(guardPaymentPatch(cod, { status: 'completed' }).ok, true);
    assert.equal(guardPaymentPatch(cod, { paymentMode: 'UPI' }).ok, false);
    assert.equal(guardPaymentPatch(cod, { paymentStatus: 'paid' }).needsApproval, true);
    assert.equal(guardPaymentPatch(online, { paymentStatus: 'pending' }).ok, false);
    assert.match(guardPaymentPatch(online, { paymentStatus: 'pending' }).message, /Online-paid/);
    assert.equal(guardPaymentPatch(online, { paymentStatus: 'paid', paymentMode: 'UPI' }).ok, true);
  });
});

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

describe('COD fulfillment handlers', { concurrency: false }, () => {
  let connected = false;
  let User;
  let Store;
  let Order;
  let Delivery;
  let FinancialPosting;
  let completeAssignedDelivery;
  let commitMethodSwitch;
  let updateOrderStatus;
  let postDeliveryFinancials;
  const created = { users: [], stores: [], orders: [] };

  before(async () => {
    try {
      await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
      connected = true;
      User = require('../models/User');
      Store = require('../models/Store');
      Order = require('../models/Order');
      Delivery = require('../models/Delivery');
      FinancialPosting = require('../models/FinancialPosting');
      ({ completeAssignedDelivery, commitMethodSwitch } = require('../utils/fulfillmentExclusive'));
      ({ updateOrderStatus } = require('../controllers/orderController'));
      ({ postDeliveryFinancials } = require('../utils/financialPosting'));
      await FinancialPosting.syncIndexes();
    } catch (err) {
      console.warn('[cod-safety] skipped:', err.message);
    }
  });

  after(async () => {
    if (!connected) return;
    await FinancialPosting.deleteMany({ orderId: { $in: created.orders } });
    await Delivery.deleteMany({ orderId: { $in: created.orders } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function seed(tag, orderExtra) {
    const seller = await User.create({
      name: `COD Seller ${tag}`,
      phone: `7${Date.now().toString().slice(-8)}${tag}`,
      role: 'store_owner'
    });
    const rider = await User.create({
      name: `COD Rider ${tag}`,
      phone: `6${Date.now().toString().slice(-8)}${tag}`,
      role: 'driver',
      status: 'approved',
      codCollected: 0,
      pendingPayout: 0,
      todayEarnings: 0,
      monthEarnings: 0,
      completedDeliveries: 0
    });
    created.users.push(seller._id, rider._id);
    const store = await Store.create({
      name: `COD Store ${tag}`,
      ownerId: seller._id,
      phone: '7000000021',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    const order = await Order.create({
      orderNumber: `ORD-COD${Date.now().toString().slice(-6)}${tag}`,
      storeId: store._id,
      orderType: 'delivery',
      customerName: 'Buyer',
      customerPhone: '9000000021',
      deliveryAddress: 'Home',
      items: [
        {
          productId: new mongoose.Types.ObjectId(),
          productName: 'Rice',
          unitSpec: '1kg',
          quantity: 1,
          unitPrice: 80,
          totalPrice: 80
        }
      ],
      itemsTotal: 80,
      platformFee: 8,
      sellerEarning: 72,
      grandTotal: 80,
      status: 'ready_for_pickup',
      otpCode: '4242',
      paymentMode: 'COD',
      paymentStatus: 'pending',
      deliveryMethod: 'japto',
      fulfillmentSelected: true,
      fulfillmentLock: 'japto',
      ...orderExtra
    });
    created.orders.push(order._id);
    return { seller, rider, store, order };
  }

  async function invoke(user, orderId, body) {
    const res = {
      statusCode: 200,
      payload: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.payload = payload;
        return this;
      }
    };
    await updateOrderStatus({ user, params: { id: String(orderId) }, body, app: { get: () => null } }, res, (err) => {
      throw err;
    });
    return res;
  }

  it('completes COD and online orders without collecting cash or changing the payment method', async () => {
    if (!connected) return;
    const cod = await seed('a');
    const job = await Delivery.create({
      orderId: cod.order._id,
      driverId: cod.rider._id,
      status: 'reached_customer',
      deliveryCharge: 20
    });
    const done = await completeAssignedDelivery({ deliveryId: job._id, riderId: cod.rider._id });
    assert.equal(done.ok, true);
    const saved = await Order.findById(cod.order._id);
    assert.equal(saved.status, 'completed');
    assert.equal(saved.paymentMode, 'COD');
    assert.equal(saved.paymentStatus, 'pending');
    assert.equal((await User.findById(cod.rider._id)).codCollected, 0);

    const online = await seed('b', { paymentMode: 'UPI', paymentStatus: 'paid', paymentTxnId: 'pay_online' });
    const onlineJob = await Delivery.create({
      orderId: online.order._id,
      driverId: online.rider._id,
      status: 'reached_customer',
      deliveryCharge: 20
    });
    const onlineDone = await completeAssignedDelivery({
      deliveryId: onlineJob._id,
      riderId: online.rider._id
    });
    assert.equal(onlineDone.ok, true);
    const onlineSaved = await Order.findById(online.order._id);
    assert.equal(onlineSaved.paymentMode, 'UPI');
    assert.equal(onlineSaved.paymentStatus, 'paid');
    assert.equal(isUnpaidCod(onlineSaved), false);
  });

  it('keeps the payment method when fulfillment changes and rejects a rewrite', async () => {
    if (!connected) return;
    const { seller, order } = await seed('c', { paymentMode: 'CARD', paymentStatus: 'paid' });
    const switched = await commitMethodSwitch(order, 'seller_own');
    assert.equal(switched.ok, true);
    let saved = await Order.findById(order._id);
    assert.equal(saved.deliveryMethod, 'seller_own');
    assert.equal(saved.paymentMode, 'CARD');
    assert.equal(saved.paymentStatus, 'paid');

    const echoed = await invoke(seller, order._id, {
      status: 'ready_for_pickup',
      paymentMode: 'CARD',
      paymentStatus: 'paid'
    });
    assert.equal(echoed.statusCode, 200);
    saved = await Order.findById(order._id);
    assert.equal(saved.paymentMode, 'CARD');

    const blocked = await invoke(seller, order._id, { status: 'ready_for_pickup', paymentMode: 'COD' });
    assert.equal(blocked.statusCode, 409);
    saved = await Order.findById(order._id);
    assert.equal(saved.paymentMode, 'CARD');
    assert.equal(saved.paymentStatus, 'paid');
  });

  it('posts seller settlement once and does not mark COD paid', async () => {
    if (!connected) return;
    const { rider, order } = await seed('d');
    const job = await Delivery.create({
      orderId: order._id,
      driverId: rider._id,
      status: 'reached_customer',
      deliveryCharge: 20,
      otpVerified: false
    });
    const done = await completeAssignedDelivery({ deliveryId: job._id, riderId: rider._id });
    const fresh = await Order.findById(order._id);
    const delivery = await Delivery.findById(job._id);
    await Promise.all([
      postDeliveryFinancials({ order: fresh, delivery }),
      postDeliveryFinancials({ order: fresh, delivery })
    ]);
    assert.equal(done.order.paymentStatus, 'pending');
    assert.equal(await FinancialPosting.countDocuments({ orderId: order._id, kind: 'seller_settlement' }), 1);
    assert.equal((await Order.findById(order._id)).paymentStatus, 'pending');
    assert.equal((await User.findById(rider._id)).codCollected, 0);
  });
});
