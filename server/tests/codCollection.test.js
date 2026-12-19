/**
 * Authorized COD confirmation.
 * Isolated DB: japto_inventory_test. Deletes only rows this file creates.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { JWT_SECRET } = require('../middleware/auth');

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

function tokenFor(user) {
  return jwt.sign(
    { id: user._id, role: user.role, phone: user.phone, name: user.name },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function request(port, method, path, token, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = { raw: text };
          }
          resolve({ status: res.statusCode, body: json });
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

describe('COD collection confirmation', { concurrency: false }, () => {
  let server;
  let port;
  let User;
  let Store;
  let Order;
  let Delivery;
  let FinancialPosting;
  let recoverPendingFinancialPostings;
  const created = { users: [], stores: [], orders: [] };
  const stamp = `${Date.now()}`;

  before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    User = require('../models/User');
    Store = require('../models/Store');
    Order = require('../models/Order');
    Delivery = require('../models/Delivery');
    FinancialPosting = require('../models/FinancialPosting');
    ({ recoverPendingFinancialPostings } = require('../utils/financialPosting'));
    await FinancialPosting.syncIndexes();

    const app = express();
    app.use(express.json());
    app.use('/api/orders', require('../routes/orderRoutes'));
    app.use((err, req, res, next) => {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState !== 1) return;
    await FinancialPosting.deleteMany({ orderId: { $in: created.orders } });
    await Delivery.deleteMany({ orderId: { $in: created.orders } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function people(tag) {
    const seller = await User.create({
      name: `COD Owner ${tag}`,
      phone: `81${stamp.slice(-6)}${tag}`,
      role: 'store_owner',
      codCollected: 0
    });
    const otherSeller = await User.create({
      name: `COD Other ${tag}`,
      phone: `82${stamp.slice(-6)}${tag}`,
      role: 'store_owner',
      codCollected: 0
    });
    const rider = await User.create({
      name: `COD Rider ${tag}`,
      phone: `83${stamp.slice(-6)}${tag}`,
      role: 'driver',
      status: 'approved',
      codCollected: 0
    });
    const otherRider = await User.create({
      name: `COD Rider2 ${tag}`,
      phone: `84${stamp.slice(-6)}${tag}`,
      role: 'driver',
      status: 'approved',
      codCollected: 0
    });
    const customer = await User.create({
      name: `COD Customer ${tag}`,
      phone: `85${stamp.slice(-6)}${tag}`,
      role: 'customer'
    });
    created.users.push(seller._id, otherSeller._id, rider._id, otherRider._id, customer._id);
    const store = await Store.create({
      name: `COD Store ${tag}`,
      ownerId: seller._id,
      phone: '7000000091',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    return { seller, otherSeller, rider, otherRider, customer, store };
  }

  async function order(store, extra) {
    const row = await Order.create({
      orderNumber: `ORD-CASH${stamp.slice(-5)}${extra.tag}`,
      storeId: store._id,
      orderType: extra.orderType || 'delivery',
      customerName: 'Buyer',
      customerPhone: '9000000091',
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
      deliveryFee: 15,
      platformFee: 8,
      sellerEarning: 72,
      franchiseCommission: 2,
      grandTotal: 95,
      status: 'completed',
      otpCode: '4242',
      paymentMode: 'COD',
      paymentStatus: 'pending',
      deliveryMethod: 'japto',
      fulfillmentSelected: true,
      fulfillmentLock: 'japto',
      ...extra.fields
    });
    created.orders.push(row._id);
    return row;
  }

  async function fees(orderId) {
    const saved = await Order.findById(orderId);
    return {
      deliveryFee: saved.deliveryFee,
      platformFee: saved.platformFee,
      sellerEarning: saved.sellerEarning,
      franchiseCommission: saved.franchiseCommission,
      paymentStatus: saved.paymentStatus,
      paymentMode: saved.paymentMode
    };
  }

  it('collects once for the assigned rider and rejects the wrong caller, amount, and online payment', async () => {
    const { seller, rider, otherRider, customer, store } = await people('j');
    const row = await order(store, { tag: 'j' });
    await Delivery.create({
      orderId: row._id,
      driverId: rider._id,
      status: 'delivered',
      otpVerified: true,
      deliveryCharge: 15
    });
    const path = `/api/orders/${row._id}/cod-collection`;
    assert.equal((await FinancialPosting.countDocuments({ orderId: row._id, kind: 'cod_collection' })), 0);
    assert.equal((await Order.findById(row._id)).paymentStatus, 'pending');

    const anon = await request(port, 'POST', path, null, {});
    assert.equal(anon.status, 401);
    const customerRes = await request(port, 'POST', path, tokenFor(customer), {});
    assert.equal(customerRes.status, 403);
    const sellerRes = await request(port, 'POST', path, tokenFor(seller), {});
    assert.equal(sellerRes.status, 403);
    const wrongRider = await request(port, 'POST', path, tokenFor(otherRider), {});
    assert.equal(wrongRider.status, 403);
    const tamper = await request(port, 'POST', path, tokenFor(rider), { amount: 1 });
    assert.equal(tamper.status, 409);
    assert.equal((await Order.findById(row._id)).paymentStatus, 'pending');
    assert.equal((await User.findById(rider._id)).codCollected, 0);
    assert.equal(await FinancialPosting.countDocuments({ orderId: row._id, kind: 'cod_collection' }), 0);

    const ok = await request(port, 'POST', path, tokenFor(rider), { amount: 95, otp: '4242' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.amount, 95);
    assert.equal(ok.body.data.already, false);
    const saved = await fees(row._id);
    assert.equal(saved.paymentStatus, 'paid');
    assert.equal(saved.paymentMode, 'COD');
    assert.equal(saved.deliveryFee, 15);
    assert.equal(saved.platformFee, 8);
    assert.equal(saved.sellerEarning, 72);
    assert.equal(saved.franchiseCommission, 2);
    assert.equal((await User.findById(rider._id)).codCollected, 95);
    assert.equal((await User.findById(seller._id)).codCollected, 0);
    assert.equal(await FinancialPosting.countDocuments({ orderId: row._id, kind: 'cod_collection', status: 'applied' }), 1);

    const again = await request(port, 'POST', path, tokenFor(rider), { otp: '4242' });
    assert.equal(again.status, 200);
    assert.equal(again.body.data.already, true);
    assert.equal((await User.findById(rider._id)).codCollected, 95);
    assert.equal(await FinancialPosting.countDocuments({ orderId: row._id, kind: 'cod_collection' }), 1);

    const online = await order(store, {
      tag: 'o',
      fields: { paymentMode: 'UPI', paymentStatus: 'paid', paymentTxnId: 'pay_online_cod' }
    });
    const onlineRes = await request(port, 'POST', `/api/orders/${online._id}/cod-collection`, tokenFor(rider), {});
    assert.equal(onlineRes.status, 409);
    assert.equal((await Order.findById(online._id)).paymentMode, 'UPI');
    assert.equal(await FinancialPosting.countDocuments({ orderId: online._id, kind: 'cod_collection' }), 0);
  });

  it('lets the owning seller collect manual delivery and pickup, and blocks everyone else', async () => {
    const { seller, otherSeller, rider, store } = await people('s');
    const manual = await order(store, {
      tag: 's',
      fields: { deliveryMethod: 'seller_own', fulfillmentLock: 'seller_own' }
    });
    const manualPath = `/api/orders/${manual._id}/cod-collection`;
    assert.equal((await request(port, 'POST', manualPath, tokenFor(rider), {})).status, 403);
    assert.equal((await request(port, 'POST', manualPath, tokenFor(otherSeller), {})).status, 403);
    const manualOk = await request(port, 'POST', manualPath, tokenFor(seller), {});
    assert.equal(manualOk.status, 200);
    assert.equal((await User.findById(seller._id)).codCollected, 95);
    assert.equal((await User.findById(rider._id)).codCollected, 0);
    assert.equal((await fees(manual._id)).sellerEarning, 72);

    const pickup = await order(store, {
      tag: 'p',
      fields: { orderType: 'pickup', deliveryMethod: 'unselected', fulfillmentLock: 'pickup', deliveryFee: 0, grandTotal: 80 }
    });
    const pickupPath = `/api/orders/${pickup._id}/cod-collection`;
    assert.equal((await request(port, 'POST', pickupPath, tokenFor(rider), { amount: 80 })).status, 403);
    const pickupOk = await request(port, 'POST', pickupPath, tokenFor(seller), { amount: 1 });
    assert.equal(pickupOk.status, 409);
    assert.equal((await Order.findById(pickup._id)).paymentStatus, 'pending');
    const pickupPaid = await request(port, 'POST', pickupPath, tokenFor(seller), {});
    assert.equal(pickupPaid.status, 200);
    assert.equal(pickupPaid.body.data.amount, 80);
    assert.equal((await User.findById(seller._id)).codCollected, 175);
    assert.equal((await fees(pickup._id)).deliveryFee, 0);
  });

  it('rejects cancelled and incomplete orders and keeps a concurrent confirm to one record', async () => {
    const { seller, rider, store } = await people('c');
    const cancelled = await order(store, {
      tag: 'x',
      fields: { status: 'cancelled', deliveryMethod: 'seller_own', fulfillmentLock: 'seller_own' }
    });
    const cancelledRes = await request(port, 'POST', `/api/orders/${cancelled._id}/cod-collection`, tokenFor(seller), {});
    assert.equal(cancelledRes.status, 409);
    assert.equal((await Order.findById(cancelled._id)).paymentStatus, 'pending');

    const open = await order(store, {
      tag: 'n',
      fields: { status: 'packing', deliveryMethod: 'seller_own', fulfillmentLock: 'seller_own' }
    });
    const openRes = await request(port, 'POST', `/api/orders/${open._id}/cod-collection`, tokenFor(seller), {});
    assert.equal(openRes.status, 409);
    assert.equal((await Order.findById(open._id)).status, 'packing');
    assert.equal((await Order.findById(open._id)).paymentStatus, 'pending');

    const manual = await order(store, {
      tag: 'm',
      fields: { status: 'out_for_delivery', deliveryMethod: 'seller_own', fulfillmentLock: 'seller_own' }
    });
    const manualRes = await request(port, 'POST', `/api/orders/${manual._id}/cod-collection`, tokenFor(seller), {
      amount: 95
    });
    assert.equal(manualRes.status, 200);
    const manualSaved = await Order.findById(manual._id);
    assert.equal(manualSaved.status, 'completed');
    assert.equal(manualSaved.paymentStatus, 'paid');
    assert.equal(manualSaved.sellerEarning, 72);
    assert.equal(manualSaved.deliveryFee, 15);
    assert.equal(await FinancialPosting.countDocuments({ orderId: manual._id, kind: 'cod_collection' }), 1);
    assert.equal(await FinancialPosting.countDocuments({ orderId: manual._id, kind: 'seller_settlement' }), 1);

    const pickup = await order(store, {
      tag: 'k',
      fields: {
        status: 'ready_for_pickup',
        orderType: 'pickup',
        deliveryMethod: 'unselected',
        fulfillmentLock: 'pickup',
        deliveryFee: 0,
        grandTotal: 80
      }
    });
    const pickupRes = await request(port, 'POST', `/api/orders/${pickup._id}/cod-collection`, tokenFor(seller), {});
    assert.equal(pickupRes.status, 200);
    assert.equal(pickupRes.body.data.amount, 80);
    assert.equal((await Order.findById(pickup._id)).status, 'completed');
    assert.equal((await Order.findById(pickup._id)).paymentStatus, 'paid');
    assert.equal((await Order.findById(pickup._id)).platformFee, 8);

    const reached = await order(store, { tag: 'h', fields: { status: 'accepted' } });
    await Delivery.create({
      orderId: reached._id,
      driverId: rider._id,
      status: 'reached_customer',
      otpVerified: false
    });
    const reachedPath = `/api/orders/${reached._id}/cod-collection`;
    const missingOtp = await request(port, 'POST', reachedPath, tokenFor(rider), { amount: 95 });
    assert.equal(missingOtp.status, 400);
    const badOtp = await request(port, 'POST', reachedPath, tokenFor(rider), { otp: '0000', amount: 95 });
    assert.equal(badOtp.status, 400);
    assert.equal((await Order.findById(reached._id)).status, 'accepted');
    assert.equal((await Order.findById(reached._id)).paymentStatus, 'pending');
    assert.equal((await Delivery.findOne({ orderId: reached._id })).status, 'reached_customer');
    const sellerBlocked = await request(port, 'POST', reachedPath, tokenFor(seller), { otp: '4242' });
    assert.equal(sellerBlocked.status, 403);
    const goodOtp = await request(port, 'POST', reachedPath, tokenFor(rider), { otp: '4242', amount: 1 });
    assert.equal(goodOtp.status, 409);
    assert.equal((await Order.findById(reached._id)).paymentStatus, 'pending');
    const paidOtp = await request(port, 'POST', reachedPath, tokenFor(rider), { otp: '4242' });
    assert.equal(paidOtp.status, 200);
    assert.equal((await Order.findById(reached._id)).status, 'completed');
    assert.equal((await Order.findById(reached._id)).paymentStatus, 'paid');
    assert.equal((await Delivery.findOne({ orderId: reached._id })).status, 'delivered');
    assert.equal((await Order.findById(reached._id)).sellerEarning, 72);
    assert.equal((await User.findById(rider._id)).codCollected, 95);

    const row = await order(store, { tag: 'r' });
    await Delivery.create({
      orderId: row._id,
      driverId: rider._id,
      status: 'delivered',
      otpVerified: true
    });
    const path = `/api/orders/${row._id}/cod-collection`;
    const results = await Promise.all(
      Array.from({ length: 8 }, () => request(port, 'POST', path, tokenFor(rider), { amount: 95, otp: '4242' }))
    );
    assert.equal(results.every((res) => res.status === 200), true);
    assert.equal((await User.findById(rider._id)).codCollected, 190);
    assert.equal(await FinancialPosting.countDocuments({ orderId: row._id, kind: 'cod_collection' }), 1);
    const saved = await fees(row._id);
    assert.equal(saved.paymentStatus, 'paid');
    assert.equal(saved.sellerEarning, 72);
    assert.equal(saved.platformFee, 8);
  });

  it('finishes a collection that was saved as pending before the balance update', async () => {
    const { rider, store } = await people('v');
    const row = await order(store, { tag: 'v' });
    await Delivery.create({
      orderId: row._id,
      driverId: rider._id,
      status: 'delivered',
      otpVerified: true
    });
    const key = `cod-collection:${row._id}`;
    await FinancialPosting.create({
      idempotencyKey: key,
      kind: 'cod_collection',
      orderId: row._id,
      targetId: rider._id,
      amount: 95,
      status: 'pending',
      meta: { method: 'japto', grandTotal: 95 }
    });
    assert.equal((await Order.findById(row._id)).paymentStatus, 'pending');
    const recovered = await recoverPendingFinancialPostings(10, { orderId: row._id });
    assert.ok(recovered >= 1);
    assert.equal((await Order.findById(row._id)).paymentStatus, 'paid');
    assert.equal((await User.findById(rider._id)).codCollected, 95);
    assert.equal((await FinancialPosting.findOne({ idempotencyKey: key })).status, 'applied');
    await recoverPendingFinancialPostings(10, { orderId: row._id });
    assert.equal((await User.findById(rider._id)).codCollected, 95);
    assert.equal((await fees(row._id)).sellerEarning, 72);
  });
});
