/**
 * DM-009 / DM-027 authorization.
 * Pure cases always run. Mongo cases use japto_inventory_test and delete only rows they create.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const {
  hashViewToken,
  assertStatusActor,
  assertStoreOwner,
  listScope,
  viewTokenMatches
} = require('../utils/orderAccess');

const oid = () => new mongoose.Types.ObjectId();

describe('order access policy', () => {
  it('rejects anonymous and non-seller status changes', () => {
    assert.equal(assertStatusActor(null).status, 401);
    assert.equal(assertStatusActor({ role: 'customer', _id: oid() }).status, 403);
    assert.equal(assertStatusActor({ role: 'driver', _id: oid() }).status, 403);
    assert.equal(assertStatusActor({ role: 'store_owner', _id: oid() }).ok, true);
    assert.equal(assertStatusActor({ role: 'superadmin', _id: oid() }).ok, true);
  });

  it('store owner can mutate only their store; admin can mutate any', () => {
    const owner = oid();
    const seller = { role: 'store_owner', _id: owner };
    assert.equal(assertStoreOwner(seller, owner).ok, true);
    assert.equal(assertStoreOwner(seller, oid()).status, 403);
    assert.equal(assertStoreOwner(seller, null).status, 403);
    assert.equal(assertStoreOwner({ role: 'superadmin', _id: oid() }, oid()).ok, true);
    assert.equal(assertStoreOwner({ role: 'customer', _id: owner }, owner).status, 403);
  });

  it('customer list ignores foreign customerId and phone', () => {
    const me = oid();
    const scope = listScope(
      { role: 'customer', _id: me },
      { customerId: String(oid()), phone: '9999999999', status: 'placed' }
    );
    assert.equal(String(scope.filter.customerId), String(me));
    assert.equal(scope.filter.customerPhone, undefined);
    assert.equal(scope.filter.status, 'placed');
  });

  it('seller list does not accept a client customerId widen', () => {
    const scope = listScope(
      { role: 'store_owner', _id: oid() },
      { storeId: 'abc', customerId: 'other', phone: '999' }
    );
    assert.equal(scope.mode, 'seller');
    assert.equal(scope.storeId, 'abc');
    assert.equal(scope.filter, undefined);
  });

  it('driver cannot list; admin list may filter', () => {
    assert.equal(listScope({ role: 'driver', _id: oid() }, {}).status, 403);
    assert.equal(listScope(null, {}).status, 401);
    const admin = listScope(
      { role: 'superadmin', _id: oid() },
      { phone: '9000000000', status: 'placed' }
    );
    assert.equal(admin.filter.customerPhone, '9000000000');
    assert.equal(admin.filter.status, 'placed');
  });

  it('view token matches only its hash', () => {
    const token = 'a'.repeat(64);
    const hash = hashViewToken(token);
    assert.equal(viewTokenMatches(hash, token), true);
    assert.equal(viewTokenMatches(hash, 'b'.repeat(64)), false);
    assert.equal(viewTokenMatches('', token), false);
    assert.equal(viewTokenMatches(hash, ''), false);
  });
});

const URI =
  process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

describe('order access handlers', { concurrency: false }, () => {
  let connected = false;
  let User;
  let Store;
  let Order;
  let getOrders;
  let getOrderByViewToken;
  let updateOrderStatus;
  const created = { users: [], stores: [], orders: [] };

  before(async () => {
    try {
      await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
      connected = true;
      User = require('../models/User');
      Store = require('../models/Store');
      Order = require('../models/Order');
      ({ getOrders, getOrderByViewToken, updateOrderStatus } = require('../controllers/orderController'));
    } catch (err) {
      console.warn('[order-access] Mongo unavailable — handler tests skipped:', err.message);
    }
  });

  after(async () => {
    if (!connected) return;
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function invoke(handler, { user, query, params, body } = {}) {
    const res = {
      statusCode: 200,
      payload: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.payload = body;
        return this;
      }
    };
    await handler(
      { user, query: query || {}, params: params || {}, body: body || {}, app: { get: () => null } },
      res,
      (err) => {
        throw err;
      }
    );
    return res;
  }

  async function seed() {
    const customer = await User.create({
      name: 'Access Customer',
      phone: `9${Date.now().toString().slice(-9)}`,
      role: 'customer'
    });
    const otherCustomer = await User.create({
      name: 'Other Customer',
      phone: `8${Date.now().toString().slice(-9)}`,
      role: 'customer'
    });
    const seller = await User.create({
      name: 'Access Seller',
      phone: `7${Date.now().toString().slice(-9)}`,
      role: 'store_owner'
    });
    const otherSeller = await User.create({
      name: 'Other Seller',
      phone: `6${Date.now().toString().slice(-9)}`,
      role: 'store_owner'
    });
    const admin = await User.create({
      name: 'Access Admin',
      phone: `5${Date.now().toString().slice(-9)}`,
      role: 'superadmin'
    });
    created.users.push(customer._id, otherCustomer._id, seller._id, otherSeller._id, admin._id);

    const store = await Store.create({
      name: 'Access Store',
      ownerId: seller._id,
      phone: '7000000001',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Test lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    const otherStore = await Store.create({
      name: 'Other Store',
      ownerId: otherSeller._id,
      phone: '7000000002',
      photoUrl: 'https://example.com/o.jpg',
      address: 'Other lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.4, 28.54] }
    });
    created.stores.push(store._id, otherStore._id);

    const token = 'viewtokenviewtokenviewtokenviewtoken';
    const mine = await Order.create({
      orderNumber: `ORD-ACC${Date.now().toString().slice(-6)}`,
      customerId: customer._id,
      storeId: store._id,
      customerName: 'Access Customer',
      customerPhone: customer.phone,
      deliveryAddress: 'Home',
      items: [
        {
          productId: new mongoose.Types.ObjectId(),
          productName: 'Rice',
          unitSpec: '1kg',
          quantity: 1,
          unitPrice: 100,
          totalPrice: 100
        }
      ],
      itemsTotal: 100,
      grandTotal: 100,
      status: 'placed',
      otpCode: '1234',
      viewTokenHash: hashViewToken(token)
    });
    const foreign = await Order.create({
      orderNumber: `ORD-FOR${Date.now().toString().slice(-6)}`,
      customerId: otherCustomer._id,
      storeId: otherStore._id,
      customerName: 'Other Customer',
      customerPhone: '9000000099',
      deliveryAddress: 'Away',
      items: [
        {
          productId: new mongoose.Types.ObjectId(),
          productName: 'Oil',
          unitSpec: '1L',
          quantity: 1,
          unitPrice: 200,
          totalPrice: 200
        }
      ],
      itemsTotal: 200,
      grandTotal: 200,
      status: 'placed',
      otpCode: '5678'
    });
    created.orders.push(mine._id, foreign._id);
    return { customer, otherCustomer, seller, otherSeller, admin, store, otherStore, mine, foreign, token };
  }

  it('scopes list and blocks foreign status, cancel, and complete', async () => {
    if (!connected) return;
    const fx = await seed();

    const asCustomer = await invoke(getOrders, {
      user: fx.customer,
      query: { customerId: String(fx.otherCustomer._id), phone: '9000000099' }
    });
    assert.equal(asCustomer.statusCode, 200);
    assert.equal(asCustomer.payload.data.length, 1);
    assert.equal(asCustomer.payload.data[0].orderNumber, fx.mine.orderNumber);

    const asOtherSeller = await invoke(getOrders, {
      user: fx.otherSeller,
      query: { storeId: String(fx.store._id) }
    });
    assert.equal(asOtherSeller.statusCode, 403);

    const asSeller = await invoke(getOrders, {
      user: fx.seller,
      query: { storeId: String(fx.store._id) }
    });
    assert.equal(asSeller.statusCode, 200);
    assert.equal(asSeller.payload.data.length, 1);

    const asAdmin = await invoke(getOrders, { user: fx.admin, query: { phone: '9000000099' } });
    assert.equal(asAdmin.statusCode, 200);
    assert.ok(asAdmin.payload.data.some((o) => o.orderNumber === fx.foreign.orderNumber));

    const view = await invoke(getOrderByViewToken, {
      query: { orderNumber: fx.mine.orderNumber, viewToken: fx.token }
    });
    assert.equal(view.statusCode, 200);
    assert.equal(view.payload.data.orderNumber, fx.mine.orderNumber);
    assert.equal(view.payload.data.viewTokenHash, undefined);

    const badView = await invoke(getOrderByViewToken, {
      query: { orderNumber: fx.mine.orderNumber, viewToken: 'wrongwrongwrongwrongwrongwrongwrong' }
    });
    assert.equal(badView.statusCode, 404);

    for (const [user, status] of [
      [fx.customer, 'cancelled'],
      [fx.otherSeller, 'cancelled'],
      [fx.otherSeller, 'completed'],
      [null, 'cancelled']
    ]) {
      const denied = await invoke(updateOrderStatus, {
        user,
        params: { id: String(fx.mine._id) },
        body: { status }
      });
      assert.ok(denied.statusCode === 401 || denied.statusCode === 403, denied.statusCode);
    }

    const still = await Order.findById(fx.mine._id);
    assert.equal(still.status, 'placed');
    assert.equal(still.inventoryRestoreStatus, 'none');

    const allowed = await invoke(updateOrderStatus, {
      user: fx.seller,
      params: { id: String(fx.mine._id) },
      body: { status: 'packing' }
    });
    assert.equal(allowed.statusCode, 200);
    assert.equal(allowed.payload.data.status, 'packing');

    const adminCancel = await invoke(updateOrderStatus, {
      user: fx.admin,
      params: { id: String(fx.foreign._id) },
      body: { status: 'rejected' }
    });
    assert.equal(adminCancel.statusCode, 200);
    assert.equal(adminCancel.payload.data.status, 'rejected');
  });
});
