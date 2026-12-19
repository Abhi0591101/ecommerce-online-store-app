/**
 * DM-014 / DM-031 — sequential rider steps and separate completion flows.
 * Isolated DB: japto_inventory_test. Deletes only rows this file creates.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const {
  canonicalDeliveryStatus,
  nextRiderStatus,
  completionBlock
} = require('../utils/fulfillmentExclusive');

describe('rider transition policy', () => {
  it('follows one canonical sequence and maps legacy aliases', () => {
    assert.equal(nextRiderStatus('offered'), 'accepted');
    assert.equal(nextRiderStatus('accepted'), 'reached_pickup');
    assert.equal(nextRiderStatus('reached_pickup'), 'picked_up');
    assert.equal(nextRiderStatus('picked_up'), 'on_the_way');
    assert.equal(nextRiderStatus('on_the_way'), 'reached_customer');
    assert.equal(nextRiderStatus('reached_customer'), 'delivered');
    assert.equal(nextRiderStatus('delivered'), null);
    assert.equal(canonicalDeliveryStatus('arrived_at_store'), 'reached_pickup');
    assert.equal(canonicalDeliveryStatus('out_for_delivery'), 'on_the_way');
    assert.equal(canonicalDeliveryStatus('assigned', { driverId: 'r1' }), 'accepted');
    assert.equal(canonicalDeliveryStatus('assigned', {}), 'offered');
    assert.equal(nextRiderStatus('arrived_at_store'), 'picked_up');
    assert.equal(nextRiderStatus('out_for_delivery'), 'reached_customer');
  });

  it('keeps Japto, seller, and pickup completion separate', () => {
    const ready = { status: 'ready_for_pickup', orderType: 'delivery' };
    assert.equal(
      completionBlock(
        { ...ready, deliveryMethod: 'japto', fulfillmentLock: 'japto' },
        { status: 'accepted', otpVerified: false }
      ).status,
      409
    );
    assert.equal(
      completionBlock(
        { status: 'out_for_delivery', deliveryMethod: 'seller_own', fulfillmentLock: 'seller_own' },
        null
      ),
      null
    );
    assert.equal(
      completionBlock(
        { status: 'ready_for_pickup', deliveryMethod: 'seller_own', fulfillmentLock: 'seller_own' },
        null
      ).status,
      409
    );
    assert.equal(
      completionBlock({ status: 'ready_for_pickup', orderType: 'pickup', fulfillmentLock: 'pickup' }, null),
      null
    );
    assert.equal(completionBlock({ status: 'completed', deliveryMethod: 'japto' }, null).already, true);
    assert.equal(
      completionBlock({ status: 'cancelled', orderType: 'pickup' }, null).message.includes('cancelled'),
      true
    );
  });
});

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

describe('rider transition handlers', { concurrency: false }, () => {
  let connected = false;
  let User;
  let Store;
  let Order;
  let Delivery;
  let Franchise;
  let advanceRiderStatus;
  let acceptOfferAtomic;
  let confirmPickupAtomic;
  let completeAssignedDelivery;
  let updateLocation;
  let updateOrderStatus;
  let postFranchiseCommissionOnComplete;
  const created = { users: [], stores: [], orders: [], franchises: [] };

  before(async () => {
    try {
      await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
      connected = true;
      User = require('../models/User');
      Store = require('../models/Store');
      Order = require('../models/Order');
      Delivery = require('../models/Delivery');
      Franchise = require('../models/Franchise');
      ({
        advanceRiderStatus,
        acceptOfferAtomic,
        confirmPickupAtomic,
        completeAssignedDelivery
      } = require('../utils/fulfillmentExclusive'));
      ({ updateLocation } = require('../controllers/deliveryController'));
      ({ updateOrderStatus } = require('../controllers/orderController'));
      ({ postFranchiseCommissionOnComplete } = require('../utils/franchiseCommission'));
    } catch (err) {
      console.warn('[rider-transition] skipped:', err.message);
    }
  });

  after(async () => {
    if (!connected) return;
    await Delivery.deleteMany({ orderId: { $in: created.orders } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await Franchise.deleteMany({ _id: { $in: created.franchises } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function seed(tag, orderExtra) {
    const seller = await User.create({
      name: `Step Seller ${tag}`,
      phone: `7${Date.now().toString().slice(-8)}${tag}`,
      role: 'store_owner'
    });
    const rider = await User.create({
      name: `Step Rider ${tag}`,
      phone: `6${Date.now().toString().slice(-8)}${tag}`,
      role: 'driver',
      status: 'approved',
      todayEarnings: 0,
      monthEarnings: 0,
      pendingPayout: 0,
      completedDeliveries: 0
    });
    created.users.push(seller._id, rider._id);
    const store = await Store.create({
      name: `Step Store ${tag}`,
      ownerId: seller._id,
      phone: '7000000011',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    const order = await Order.create({
      orderNumber: `ORD-ST${Date.now().toString().slice(-7)}${tag}`,
      storeId: store._id,
      orderType: 'delivery',
      customerName: 'Buyer',
      customerPhone: '9000000011',
      deliveryAddress: 'Home',
      items: [
        {
          productId: new mongoose.Types.ObjectId(),
          productName: 'Rice',
          unitSpec: '1kg',
          quantity: 1,
          unitPrice: 40,
          totalPrice: 40
        }
      ],
      itemsTotal: 40,
      grandTotal: 40,
      status: 'ready_for_pickup',
      otpCode: '4242',
      deliveryMethod: 'japto',
      fulfillmentSelected: true,
      fulfillmentLock: 'japto',
      ...orderExtra
    });
    created.orders.push(order._id);
    return { seller, rider, store, order };
  }

  async function invoke(handler, { user, params, body }) {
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
    await handler({ user, params, body, app: { get: () => null } }, res, (err) => {
      throw err;
    });
    return res;
  }

  it('accepts without rewinding a ready order and walks one step at a time', async () => {
    if (!connected) return;
    const { rider, order } = await seed('a');
    const job = await Delivery.create({
      orderId: order._id,
      status: 'offered',
      assignmentVersion: 0,
      deliveryCharge: 30
    });
    const accepted = await acceptOfferAtomic({
      deliveryId: job._id,
      rider,
      expectedVersion: 0
    });
    assert.equal(accepted.ok, true);
    assert.equal((await Order.findById(order._id)).status, 'ready_for_pickup');

    const skip = await advanceRiderStatus({
      deliveryId: job._id,
      riderId: rider._id,
      requestedStatus: 'picked_up'
    });
    assert.equal(skip.status, 409);
    assert.equal((await Delivery.findById(job._id)).status, 'accepted');

    for (const status of ['reached_pickup', 'picked_up', 'on_the_way']) {
      const step = await advanceRiderStatus({
        deliveryId: job._id,
        riderId: rider._id,
        requestedStatus: status
      });
      assert.equal(step.ok, true, status);
      assert.equal(step.delivery.status, status);
    }
    assert.equal((await Order.findById(order._id)).status, 'out_for_delivery');
    const earlyOtp = await completeAssignedDelivery({ deliveryId: job._id, riderId: rider._id });
    assert.equal(earlyOtp.status, 409);
    const reached = await advanceRiderStatus({
      deliveryId: job._id,
      riderId: rider._id,
      requestedStatus: 'reached_customer'
    });
    assert.equal(reached.ok, true);
    const rewind = await advanceRiderStatus({
      deliveryId: job._id,
      riderId: rider._id,
      requestedStatus: 'picked_up'
    });
    assert.equal(rewind.status, 409);
    const done = await completeAssignedDelivery({ deliveryId: job._id, riderId: rider._id });
    assert.equal(done.ok, true);
    assert.equal(done.delivery.status, 'delivered');
    assert.equal(done.order.status, 'completed');
    const again = await completeAssignedDelivery({ deliveryId: job._id, riderId: rider._id });
    assert.equal(again.already, true);
    const reopen = await advanceRiderStatus({
      deliveryId: job._id,
      riderId: rider._id,
      requestedStatus: 'on_the_way'
    });
    assert.equal(reopen.status, 409);
    assert.equal((await Order.findById(order._id)).status, 'completed');
  });

  it('normalizes legacy aliases and does not change status on a location ping', async () => {
    if (!connected) return;
    const { rider, order } = await seed('b');
    const job = await Delivery.create({
      orderId: order._id,
      status: 'arrived_at_store',
      assignmentVersion: 2,
      driverId: rider._id
    });
    const picked = await confirmPickupAtomic({ deliveryId: job._id, riderId: rider._id, expectedVersion: 2 });
    assert.equal(picked.ok, true);
    assert.equal(picked.delivery.status, 'picked_up');
    const ping = await invoke(updateLocation, {
      user: rider,
      params: {},
      body: { orderId: String(order._id), lat: 28.5, lng: 77.3 }
    });
    assert.equal(ping.statusCode, 200);
    assert.equal((await Delivery.findById(job._id)).status, 'picked_up');

    const legacy = await Delivery.create({
      orderId: (await seed('b2')).order._id,
      status: 'out_for_delivery',
      driverId: rider._id,
      assignmentVersion: 1
    });
    const reached = await advanceRiderStatus({
      deliveryId: legacy._id,
      riderId: rider._id,
      requestedStatus: 'reached_customer'
    });
    assert.equal(reached.ok, true);
    assert.equal(reached.delivery.status, 'reached_customer');
  });

  it('rejects rider completion of cancelled, seller, and pickup orders', async () => {
    if (!connected) return;
    const { rider, order } = await seed('c');
    const job = await Delivery.create({
      orderId: order._id,
      status: 'reached_customer',
      driverId: rider._id
    });
    await Order.updateOne({ _id: order._id }, { status: 'cancelled' });
    const cancelled = await completeAssignedDelivery({ deliveryId: job._id, riderId: rider._id });
    assert.equal(cancelled.status, 409);
    assert.notEqual((await Delivery.findById(job._id)).status, 'delivered');

    const own = await seed('c2', {
      deliveryMethod: 'seller_own',
      fulfillmentLock: 'seller_own',
      status: 'out_for_delivery'
    });
    const ownJob = await Delivery.create({
      orderId: own.order._id,
      status: 'reached_customer',
      driverId: rider._id
    });
    const ownDone = await completeAssignedDelivery({ deliveryId: ownJob._id, riderId: rider._id });
    assert.equal(ownDone.status, 409);

    const sellerReady = await invoke(updateOrderStatus, {
      user: own.seller,
      params: { id: String(own.order._id) },
      body: { status: 'completed' }
    });
    assert.equal(sellerReady.statusCode, 200);
    assert.equal(sellerReady.payload.data.status, 'completed');

    const pickup = await seed('c3', {
      orderType: 'pickup',
      deliveryMethod: 'unselected',
      fulfillmentLock: 'pickup',
      fulfillmentSelected: true,
      status: 'ready_for_pickup'
    });
    const picked = await invoke(updateOrderStatus, {
      user: pickup.seller,
      params: { id: String(pickup.order._id) },
      body: { status: 'completed' }
    });
    assert.equal(picked.statusCode, 200);
    assert.equal(picked.payload.data.status, 'completed');

    const live = await seed('c4');
    const handed = await invoke(updateOrderStatus, {
      user: live.seller,
      params: { id: String(live.order._id) },
      body: { status: 'out_for_delivery' }
    });
    assert.equal(handed.statusCode, 409);
  });

  it('posts franchise commission once', async () => {
    if (!connected) return;
    const { order } = await seed('d', { status: 'completed' });
    const franchise = await Franchise.create({
      name: 'Step Franchise',
      phone: `8${Date.now().toString().slice(-9)}`,
      city: 'Noida'
    });
    created.franchises.push(franchise._id);
    await Order.updateOne(
      { _id: order._id },
      { franchiseId: franchise._id, franchiseCommission: 12, franchiseCommissionPosted: false }
    );
    const fresh = await Order.findById(order._id);
    await Promise.all([
      postFranchiseCommissionOnComplete(fresh),
      postFranchiseCommissionOnComplete(fresh)
    ]);
    const saved = await Franchise.findById(franchise._id);
    assert.equal(saved.commissionLedger.length, 1);
    assert.equal((await Order.findById(order._id)).franchiseCommissionPosted, true);
  });
});
