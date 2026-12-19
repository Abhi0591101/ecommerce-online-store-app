/**
 * Remaining method-lock cases. Isolated DB: japto_inventory_test.
 * Deletes only rows this file creates.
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
    const data = JSON.stringify(body || {});
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          Authorization: `Bearer ${token}`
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
    req.write(data);
    req.end();
  });
}

describe('delivery method lock', { concurrency: false }, () => {
  let server;
  let port;
  let User;
  let Store;
  let Order;
  let Delivery;
  const created = { users: [], stores: [], orders: [] };

  before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    User = require('../models/User');
    Store = require('../models/Store');
    Order = require('../models/Order');
    Delivery = require('../models/Delivery');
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
    await Delivery.deleteMany({ orderId: { $in: created.orders } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function sellerStore(tag) {
    const seller = await User.create({
      name: `Lock Seller ${tag}`,
      phone: `7${Date.now().toString().slice(-8)}${tag}`,
      role: 'store_owner'
    });
    created.users.push(seller._id);
    const store = await Store.create({
      name: `Lock Store ${tag}`,
      ownerId: seller._id,
      phone: '7000000041',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    return { seller, store };
  }

  async function orderFor(storeId, tag, extra) {
    const order = await Order.create({
      orderNumber: `ORD-LK${Date.now().toString().slice(-6)}${tag}${Math.floor(Math.random() * 9)}`,
      storeId,
      orderType: 'delivery',
      customerName: 'Buyer',
      customerPhone: '9000000041',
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
      fulfillmentEpoch: 1,
      deliveryFee: 25,
      ...extra
    });
    created.orders.push(order._id);
    return order;
  }

  async function expectLocked(seller, order, deliveryStatus, toMethod) {
    const before = await Order.findById(order._id).lean();
    const jobBefore = await Delivery.findOne({ orderId: order._id }).lean();
    const res = await request(port, 'PATCH', `/api/orders/${order._id}/status`, tokenFor(seller), {
      status: before.status,
      deliveryMethod: toMethod
    });
    assert.ok(res.status === 400 || res.status === 409, `expected rejection, got ${res.status}`);
    const saved = await Order.findById(order._id).lean();
    const job = await Delivery.findOne({ orderId: order._id }).lean();
    assert.equal(saved.deliveryMethod, before.deliveryMethod);
    assert.equal(saved.fulfillmentLock, before.fulfillmentLock);
    assert.equal(saved.status, before.status);
    assert.equal(saved.fulfillmentEpoch, before.fulfillmentEpoch);
    assert.equal(saved.deliveryFee, before.deliveryFee);
    assert.equal(job.status, deliveryStatus);
    assert.equal(String(job.driverId), String(jobBefore.driverId));
    assert.equal(job.assignmentVersion, jobBefore.assignmentVersion);
  }

  it('rejects a method change after rider arrival, pickup, and completion', async () => {
    const { seller, store } = await sellerStore('a');
    const riderId = new mongoose.Types.ObjectId();
    const arrival = await orderFor(store._id, 'arr');
    await Delivery.create({
      orderId: arrival._id,
      status: 'reached_pickup',
      driverId: riderId,
      assignmentVersion: 2
    });
    await expectLocked(seller, arrival, 'reached_pickup', 'seller_own');

    const legacy = await orderFor(store._id, 'leg');
    await Delivery.create({
      orderId: legacy._id,
      status: 'arrived_at_store',
      driverId: riderId,
      assignmentVersion: 2
    });
    await expectLocked(seller, legacy, 'arrived_at_store', 'seller_own');

    const picked = await orderFor(store._id, 'pik', { status: 'out_for_delivery' });
    await Delivery.create({
      orderId: picked._id,
      status: 'picked_up',
      driverId: riderId,
      assignmentVersion: 3
    });
    await expectLocked(seller, picked, 'picked_up', 'seller_own');

    const done = await orderFor(store._id, 'don', { status: 'completed' });
    await Delivery.create({
      orderId: done._id,
      status: 'delivered',
      driverId: riderId,
      assignmentVersion: 4,
      otpVerified: true
    });
    await expectLocked(seller, done, 'delivered', 'seller_own');
  });

  it('keeps one method when two seller sessions choose together', async () => {
    const { seller, store } = await sellerStore('b');
    const token = tokenFor(seller);
    for (let i = 0; i < 8; i += 1) {
      const order = await orderFor(store._id, `r${i}`, {
        deliveryMethod: 'unselected',
        fulfillmentSelected: false,
        fulfillmentLock: 'none',
        fulfillmentEpoch: 0,
        status: 'ready_for_pickup'
      });
      const [japto, own] = await Promise.all([
        request(port, 'PATCH', `/api/orders/${order._id}/status`, token, {
          status: 'ready_for_pickup',
          deliveryMethod: 'japto'
        }),
        request(port, 'PATCH', `/api/orders/${order._id}/status`, token, {
          status: 'ready_for_pickup',
          deliveryMethod: 'seller_own'
        })
      ]);
      const saved = await Order.findById(order._id).lean();
      const jobs = await Delivery.find({ orderId: order._id }).lean();
      assert.ok(saved.deliveryMethod === 'japto' || saved.deliveryMethod === 'seller_own');
      assert.equal(saved.fulfillmentLock, saved.deliveryMethod);
      assert.equal(saved.fulfillmentSelected, true);
      const successes = [japto, own].filter((r) => r.status === 200);
      assert.ok(successes.length >= 1);
      for (const res of successes) {
        assert.equal(res.body.data.deliveryMethod, saved.deliveryMethod);
      }
      const active = jobs.filter((job) => !['cancelled', 'rejected'].includes(job.status));
      if (saved.deliveryMethod === 'seller_own') {
        assert.equal(active.length, 0);
      } else {
        assert.ok(active.length <= 1);
        assert.ok(active.every((job) => job.status === 'offered' || job.status === 'assigned'));
      }
    }
  });
});
