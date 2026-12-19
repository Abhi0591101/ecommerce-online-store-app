/**
 * One active fulfillment method. Rider offers only after explicit Japto confirm + ready_for_pickup.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const {
  canCreateRiderOffer,
  selectionChanged,
  riderOfferAllowed,
  isExplicitJapto
} = require('../utils/fulfillmentExclusive');

describe('fulfillment exclusivity policy', () => {
  it('treats unselected as different from legacy japto', () => {
    const unselected = {
      orderType: 'delivery',
      deliveryMethod: 'unselected',
      fulfillmentSelected: false,
      fulfillmentLock: 'none',
      status: 'ready_for_pickup'
    };
    const legacy = {
      orderType: 'delivery',
      deliveryMethod: 'japto',
      fulfillmentSelected: false,
      fulfillmentLock: 'none',
      status: 'ready_for_pickup'
    };
    const confirmed = {
      ...legacy,
      fulfillmentSelected: true,
      fulfillmentLock: 'japto'
    };
    assert.equal(isExplicitJapto(unselected), false);
    assert.equal(canCreateRiderOffer(unselected), false);
    assert.equal(canCreateRiderOffer(legacy), false);
    assert.equal(riderOfferAllowed(legacy), true);
    assert.equal(riderOfferAllowed(unselected), false);
    assert.equal(canCreateRiderOffer(confirmed), true);
    assert.equal(canCreateRiderOffer({ ...confirmed, status: 'accepted' }), false);
    assert.equal(canCreateRiderOffer({ ...confirmed, orderType: 'pickup' }), false);
    assert.equal(selectionChanged(confirmed, 'japto'), false);
    assert.equal(selectionChanged(confirmed, 'seller_own'), true);
    assert.equal(selectionChanged(unselected, 'japto'), true);
  });
});

const URI =
  process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

describe('fulfillment exclusivity handlers', { concurrency: false }, () => {
  let connected = false;
  let User;
  let Store;
  let Order;
  let Delivery;
  let updateOrderStatus;
  let acceptDelivery;
  const created = { users: [], stores: [], orders: [], deliveries: [] };

  before(async () => {
    try {
      await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
      connected = true;
      User = require('../models/User');
      Store = require('../models/Store');
      Order = require('../models/Order');
      Delivery = require('../models/Delivery');
      ({ updateOrderStatus } = require('../controllers/orderController'));
      ({ acceptDelivery } = require('../controllers/deliveryBoyController'));
    } catch (err) {
      console.warn('[fulfillment-exclusive] Mongo unavailable — handler tests skipped:', err.message);
    }
  });

  after(async () => {
    if (!connected) return;
    const extra = await Delivery.find({ orderId: { $in: created.orders } }).select('_id');
    await Delivery.deleteMany({ _id: { $in: [...created.deliveries, ...extra.map((d) => d._id)] } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function invoke(handler, { user, params, body } = {}) {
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
    await handler(
      { user, params: params || {}, body: body || {}, app: { get: () => null } },
      res,
      (err) => {
        throw err;
      }
    );
    return res;
  }

  it('creates one Japto offer only after confirm and ready, and ignores repeats', async () => {
    if (!connected) return;
    const seller = await User.create({
      name: 'Exclusive Seller',
      phone: `7${Date.now().toString().slice(-9)}`,
      role: 'store_owner'
    });
    const riderA = await User.create({
      name: 'Rider A',
      phone: `6${Date.now().toString().slice(-9)}`,
      role: 'driver',
      status: 'approved'
    });
    const riderB = await User.create({
      name: 'Rider B',
      phone: `5${Date.now().toString().slice(-9)}`,
      role: 'driver',
      status: 'approved'
    });
    created.users.push(seller._id, riderA._id, riderB._id);
    const store = await Store.create({
      name: 'Exclusive Store',
      ownerId: seller._id,
      phone: '7000000021',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);

    const order = await Order.create({
      orderNumber: `ORD-EX${Date.now().toString().slice(-6)}`,
      storeId: store._id,
      orderType: 'delivery',
      deliveryMethod: 'unselected',
      fulfillmentSelected: false,
      fulfillmentLock: 'none',
      customerName: 'Buyer',
      customerPhone: '9000000011',
      deliveryAddress: 'Home',
      items: [
        {
          productId: new mongoose.Types.ObjectId(),
          productName: 'Rice',
          unitSpec: '1kg',
          quantity: 1,
          unitPrice: 50,
          totalPrice: 50
        }
      ],
      itemsTotal: 50,
      grandTotal: 50,
      status: 'placed',
      otpCode: '1212'
    });
    created.orders.push(order._id);

    const accepted = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(order._id) },
      body: { status: 'accepted', deliveryMethod: 'japto' }
    });
    assert.equal(accepted.statusCode, 200);
    assert.equal(accepted.payload.data.fulfillmentLock, 'japto');
    assert.equal(await Delivery.countDocuments({ orderId: order._id }), 0);

    const again = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(order._id) },
      body: { status: 'accepted', deliveryMethod: 'japto' }
    });
    assert.equal(again.statusCode, 200);
    assert.equal(again.payload.data.fulfillmentHistory.length, 1);

    const ready = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(order._id) },
      body: { status: 'ready_for_pickup' }
    });
    assert.equal(ready.statusCode, 200);
    const jobs = await Delivery.find({ orderId: order._id });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].status, 'offered');
    created.deliveries.push(jobs[0]._id);

    const readyAgain = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(order._id) },
      body: { status: 'ready_for_pickup' }
    });
    assert.equal(readyAgain.statusCode, 200);
    const jobsAfter = await Delivery.find({ orderId: order._id });
    assert.equal(jobsAfter.length, 1);
    assert.equal(jobsAfter[0].statusHistory.filter((h) => h.status === 'offered').length, 1);

    const own = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(order._id) },
      body: { status: 'ready_for_pickup', deliveryMethod: 'seller_own' }
    });
    assert.equal(own.statusCode, 200);
    assert.equal(own.payload.data.fulfillmentLock, 'seller_own');
    assert.equal((await Delivery.findById(jobs[0]._id)).status, 'cancelled');

    const back = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(order._id) },
      body: { status: 'ready_for_pickup', deliveryMethod: 'japto' }
    });
    assert.equal(back.statusCode, 200);
    const reopened = await Delivery.find({ orderId: order._id });
    assert.equal(reopened.length, 1);
    assert.equal(reopened[0].status, 'offered');

    const first = await invoke(acceptDelivery, {
      user: riderA,
      params: { id: String(reopened[0]._id) },
      body: {}
    });
    const second = await invoke(acceptDelivery, {
      user: riderB,
      params: { id: String(reopened[0]._id) },
      body: {}
    });
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 409);
    const assigned = await Delivery.findById(reopened[0]._id);
    assert.equal(String(assigned.driverId), String(riderA._id));
    assert.equal(assigned.assignmentVersion, 3);
  });
});
