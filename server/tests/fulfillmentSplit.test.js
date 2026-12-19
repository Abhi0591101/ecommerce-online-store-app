/**
 * DM-005, DM-012, DM-013, DM-023 — pickup vs home delivery.
 * Pure cases always run. Handler cases use japto_inventory_test and delete only rows they create.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { assertStoreServiceable } = require('../utils/checkoutQuote');
const { riderOfferAllowed } = require('../controllers/deliveryBoyController');

describe('fulfillment split policy', () => {
  it('rejects pickup when the store disabled it', async () => {
    const denied = await assertStoreServiceable(
      { pickupAvailable: false },
      { orderType: 'pickup' }
    );
    assert.equal(denied.ok, false);
    const allowed = await assertStoreServiceable(
      { pickupAvailable: true },
      { orderType: 'pickup' }
    );
    assert.equal(allowed.ok, true);
  });

  it('does not offer pickup or seller-own orders to riders', () => {
    assert.equal(riderOfferAllowed({ orderType: 'pickup', deliveryMethod: 'japto', status: 'accepted' }), false);
    assert.equal(riderOfferAllowed({ orderType: 'delivery', deliveryMethod: 'seller_own', status: 'accepted' }), false);
    assert.equal(riderOfferAllowed({ orderType: 'delivery', deliveryMethod: 'japto', status: 'accepted' }), true);
    assert.equal(riderOfferAllowed(null), false);
  });
});

const URI =
  process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

describe('fulfillment split handlers', { concurrency: false }, () => {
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
      console.warn('[fulfillment-split] Mongo unavailable — handler tests skipped:', err.message);
    }
  });

  after(async () => {
    if (!connected) return;
    await Delivery.deleteMany({ _id: { $in: created.deliveries } });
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

  function line() {
    return {
      productId: new mongoose.Types.ObjectId(),
      productName: 'Rice',
      unitSpec: '1kg',
      quantity: 1,
      unitPrice: 100,
      totalPrice: 100
    };
  }

  it('keeps pickup separate from Japto assignment and seller completion', async () => {
    if (!connected) return;
    const seller = await User.create({
      name: 'Split Seller',
      phone: `7${Date.now().toString().slice(-9)}`,
      role: 'store_owner'
    });
    const rider = await User.create({
      name: 'Split Rider',
      phone: `6${Date.now().toString().slice(-9)}`,
      role: 'driver',
      status: 'approved',
      isActive: true
    });
    created.users.push(seller._id, rider._id);
    const store = await Store.create({
      name: 'Split Store',
      ownerId: seller._id,
      phone: '7000000011',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      pickupAvailable: true,
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);

    const pickup = await Order.create({
      orderNumber: `ORD-PK${Date.now().toString().slice(-6)}`,
      storeId: store._id,
      orderType: 'pickup',
      customerName: 'Buyer',
      customerPhone: '9000000001',
      deliveryAddress: 'Store counter',
      items: [line()],
      itemsTotal: 100,
      grandTotal: 100,
      status: 'ready_for_pickup',
      otpCode: '1111',
      deliveryMethod: 'japto'
    });
    const home = await Order.create({
      orderNumber: `ORD-HM${Date.now().toString().slice(-6)}`,
      storeId: store._id,
      orderType: 'delivery',
      customerName: 'Buyer',
      customerPhone: '9000000002',
      deliveryAddress: 'Home',
      items: [line()],
      itemsTotal: 100,
      grandTotal: 120,
      status: 'accepted',
      otpCode: '2222',
      deliveryMethod: 'japto'
    });
    created.orders.push(pickup._id, home._id);
    const pickupJob = await Delivery.create({ orderId: pickup._id, status: 'offered' });
    const homeJob = await Delivery.create({ orderId: home._id, status: 'offered' });
    created.deliveries.push(pickupJob._id, homeJob._id);

    const typeChange = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(pickup._id) },
      body: { status: 'ready_for_pickup', orderType: 'delivery' }
    });
    assert.equal(typeChange.statusCode, 400);

    const methodChange = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(pickup._id) },
      body: { status: 'ready_for_pickup', deliveryMethod: 'seller_own' }
    });
    assert.equal(methodChange.statusCode, 400);

    const picked = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(pickup._id) },
      body: { status: 'completed' }
    });
    assert.equal(picked.statusCode, 200);
    assert.equal(picked.payload.data.orderType, 'pickup');
    const pickupJobAfter = await Delivery.findById(pickupJob._id);
    assert.equal(pickupJobAfter.status, 'cancelled');

    const switched = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(home._id) },
      body: { status: 'accepted', deliveryMethod: 'seller_own' }
    });
    assert.equal(switched.statusCode, 200);
    assert.equal(switched.payload.data.deliveryMethod, 'seller_own');
    assert.equal(switched.payload.data.orderType, 'delivery');
    const homeJobAfter = await Delivery.findById(homeJob._id);
    assert.equal(homeJobAfter.status, 'cancelled');

    const readyHome = await Order.create({
      orderNumber: `ORD-RD${Date.now().toString().slice(-6)}`,
      storeId: store._id,
      orderType: 'delivery',
      customerName: 'Buyer',
      customerPhone: '9000000003',
      deliveryAddress: 'Home',
      items: [line()],
      itemsTotal: 100,
      grandTotal: 120,
      status: 'ready_for_pickup',
      otpCode: '3333',
      deliveryMethod: 'japto'
    });
    created.orders.push(readyHome._id);
    const deniedComplete = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(readyHome._id) },
      body: { status: 'completed' }
    });
    assert.equal(deniedComplete.statusCode, 409);
    const still = await Order.findById(readyHome._id);
    assert.equal(still.status, 'ready_for_pickup');

    const lockedPickup = await Order.create({
      orderNumber: `ORD-LK${Date.now().toString().slice(-6)}`,
      storeId: store._id,
      orderType: 'pickup',
      customerName: 'Buyer',
      customerPhone: '9000000004',
      deliveryAddress: 'Counter',
      items: [line()],
      itemsTotal: 100,
      grandTotal: 100,
      status: 'ready_for_pickup',
      otpCode: '4444'
    });
    created.orders.push(lockedPickup._id);
    const lockedJob = await Delivery.create({
      orderId: lockedPickup._id,
      status: 'accepted',
      driverId: rider._id
    });
    created.deliveries.push(lockedJob._id);
    const blockedPickup = await invoke(updateOrderStatus, {
      user: seller,
      params: { id: String(lockedPickup._id) },
      body: { status: 'completed' }
    });
    assert.equal(blockedPickup.statusCode, 409);

    const freshOffer = await Delivery.create({
      orderId: readyHome._id,
      status: 'offered'
    });
    created.deliveries.push(freshOffer._id);
    await Order.updateOne({ _id: readyHome._id }, { $set: { orderType: 'pickup' } });
    const accepted = await invoke(acceptDelivery, {
      user: rider,
      params: { id: String(freshOffer._id) },
      body: {}
    });
    assert.equal(accepted.statusCode, 409);
    const freshAfter = await Delivery.findById(freshOffer._id);
    assert.equal(freshAfter.status, 'cancelled');
  });
});
