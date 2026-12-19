/**
 * Return approval. Isolated DB. Approval does not restock or refund.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { JWT_SECRET } = require('../middleware/auth');
const { createReturnRequest } = require('../utils/returnRequest');

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

function tokenFor(user) {
  return jwt.sign({ id: user._id, role: user.role, phone: user.phone, name: user.name }, JWT_SECRET, { expiresIn: '1h' });
}

function request(port, method, path, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {})
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('return approval', { concurrency: false }, () => {
  let server;
  let port;
  let Order;
  let ReturnRequest;
  let ReturnLineHold;
  let RefundJob;
  let buyer;
  let seller;
  let otherSeller;
  let rider;
  let admin;
  let store;
  const created = { users: [], orders: [], stores: [], deliveries: [] };

  before(async () => {
    assert.equal(URI.includes('hyperlocal'), false);
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    const User = require('../models/User');
    const Store = require('../models/Store');
    const Delivery = require('../models/Delivery');
    Order = require('../models/Order');
    ReturnRequest = require('../models/ReturnRequest');
    ReturnLineHold = require('../models/ReturnLineHold');
    RefundJob = require('../models/RefundJob');
    const stamp = Date.now();
    buyer = await User.create({ name: 'Buyer', phone: `81${String(stamp).slice(-8)}`, role: 'customer', status: 'approved' });
    seller = await User.create({ name: 'Owner', phone: `82${String(stamp).slice(-8)}`, role: 'store_owner', status: 'approved' });
    otherSeller = await User.create({ name: 'Other', phone: `83${String(stamp).slice(-8)}`, role: 'store_owner', status: 'approved' });
    rider = await User.create({ name: 'Rider', phone: `84${String(stamp).slice(-8)}`, role: 'driver', status: 'approved' });
    admin = await User.create({ name: 'Admin', phone: `85${String(stamp).slice(-8)}`, role: 'superadmin', status: 'approved' });
    created.users.push(buyer._id, seller._id, otherSeller._id, rider._id, admin._id);
    store = await Store.create({
      name: 'Return Store',
      ownerId: seller._id,
      phone: '9000002222',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      city: 'Noida',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    const app = express();
    app.use(express.json());
    app.use('/api/customer', require('../routes/customerRoutes'));
    app.use('/api/seller', require('../routes/sellerRoutes'));
    app.use('/api/admin', require('../routes/adminRoutes'));
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    created.Delivery = Delivery;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState !== 1) return;
    await ReturnRequest.deleteMany({ orderId: { $in: created.orders } });
    await ReturnLineHold.deleteMany({ key: { $regex: created.orders.map((id) => String(id)).join('|') || 'none' } });
    await created.Delivery.deleteMany({ _id: { $in: created.deliveries } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    const Store = require('../models/Store');
    const User = require('../models/User');
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function openedReturn() {
    const order = await Order.create({
      orderNumber: `ORD-APR-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      customerId: buyer._id,
      storeId: store._id,
      customerName: 'Buyer',
      customerPhone: buyer.phone,
      deliveryAddress: 'Home',
      items: [{
        productId: new mongoose.Types.ObjectId(),
        productName: 'Rice',
        unitSpec: '1kg',
        quantity: 2,
        unitPrice: 40,
        totalPrice: 80,
        returnPolicy: {
          policySet: true,
          perishable: false,
          returnEligible: true,
          returnWindow: '7d',
          returnWindowHours: 168,
          damageComplaintAllowed: true
        }
      }],
      itemsTotal: 80,
      grandTotal: 80,
      status: 'completed',
      otpCode: '4242',
      inventoryRestoreStatus: 'none'
    });
    created.orders.push(order._id);
    const delivery = await created.Delivery.create({
      orderId: order._id,
      status: 'delivered',
      otpVerifiedAt: new Date()
    });
    created.deliveries.push(delivery._id);
    const saved = await Order.findById(order._id);
    const result = await createReturnRequest({
      customer: buyer,
      body: {
        idempotencyKey: `apr${saved._id.toString().slice(-8)}`,
        orderId: String(saved._id),
        lines: [{ orderItemId: String(saved.items[0]._id), quantity: 2, reason: 'unwanted' }]
      }
    });
    return { order: saved, ret: result.returnRequest };
  }

  it('lets only the owning seller decide, and records one concurrent decision', async () => {
    const { order, ret } = await openedReturn();
    const customerTry = await request(port, 'POST', `/api/seller/returns/${ret._id}/approve`, tokenFor(buyer), {
      reason: 'Customer cannot approve'
    });
    assert.equal(customerTry.status, 403);
    const riderTry = await request(port, 'POST', `/api/seller/returns/${ret._id}/approve`, tokenFor(rider), {
      reason: 'Rider cannot approve'
    });
    assert.equal(riderTry.status, 403);
    const otherTry = await request(port, 'POST', `/api/seller/returns/${ret._id}/approve`, tokenFor(otherSeller), {
      reason: 'Not this store'
    });
    assert.equal(otherTry.status, 403);
    const missingReason = await request(port, 'POST', `/api/seller/returns/${ret._id}/approve`, tokenFor(seller), {
      reason: 'short'
    });
    assert.equal(missingReason.status, 400);

    const calls = await Promise.all(
      [1, 2, 3, 4, 5, 6].map(() =>
        request(port, 'POST', `/api/seller/returns/${ret._id}/approve`, tokenFor(seller), {
          reason: 'Goods match the complaint'
        })
      )
    );
    assert.equal(calls.filter((row) => row.status === 200).length, 1);
    assert.equal(calls.filter((row) => row.status === 409).length, 5);
    const saved = await ReturnRequest.findById(ret._id).lean();
    assert.equal(saved.status, 'approved');
    const decision = saved.statusHistory.filter((row) => row.status === 'approved');
    assert.equal(decision.length, 1);
    assert.equal(String(decision[0].actorId), String(seller._id));
    assert.ok(decision[0].at);
    assert.equal(decision[0].reason, 'Goods match the complaint');
    const again = await request(port, 'POST', `/api/seller/returns/${ret._id}/reject`, tokenFor(seller), {
      reason: 'Too late to reject'
    });
    assert.equal(again.status, 409);

    const listed = await request(port, 'GET', '/api/seller/returns', tokenFor(seller));
    assert.equal(listed.body.data.some((row) => String(row._id) === String(ret._id)), true);
    const hidden = await request(port, 'GET', '/api/seller/returns', tokenFor(otherSeller));
    assert.equal(hidden.body.data.some((row) => String(row._id) === String(ret._id)), false);

    const orderAfter = await Order.findById(order._id).lean();
    assert.equal(orderAfter.status, 'completed');
    assert.equal(orderAfter.items[0].quantity, 2);
    assert.equal(await RefundJob.countDocuments({ orderId: order._id }), 0);
    const hold = await ReturnLineHold.findOne({ key: `return-qty:${order._id}:${order.items[0]._id}` }).lean();
    assert.equal(hold.reserved, 2);
  });

  it('releases reserved quantity once when an admin finally rejects a dispute', async () => {
    const { order, ret } = await openedReturn();
    const rejected = await request(port, 'POST', `/api/seller/returns/${ret._id}/reject`, tokenFor(seller), {
      reason: 'Item was not damaged'
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.data.status, 'seller_rejected');
    const stranger = await request(port, 'POST', `/api/customer/returns/${ret._id}/dispute`, tokenFor(otherSeller), {
      reason: 'This is not my return'
    });
    assert.equal(stranger.status, 403);
    const disputed = await request(port, 'POST', `/api/customer/returns/${ret._id}/dispute`, tokenFor(buyer), {
      reason: 'The packet arrived torn'
    });
    assert.equal(disputed.status, 200);
    assert.equal(disputed.body.data.status, 'disputed');
    const sellerAfter = await request(port, 'POST', `/api/seller/returns/${ret._id}/approve`, tokenFor(seller), {
      reason: 'Seller cannot override'
    });
    assert.equal(sellerAfter.status, 409);

    const calls = await Promise.all(
      [1, 2, 3, 4].map(() =>
        request(port, 'POST', `/api/admin/returns/${ret._id}/decide`, tokenFor(admin), {
          decision: 'rejected',
          reason: 'Evidence does not support the return'
        })
      )
    );
    assert.equal(calls.filter((row) => row.status === 200).length, 1);
    assert.equal(calls.filter((row) => row.status === 409).length, 3);
    const saved = await ReturnRequest.findById(ret._id).lean();
    assert.equal(saved.status, 'final_rejected');
    assert.equal(saved.quantityReleased, true);
    assert.equal(saved.statusHistory.filter((row) => row.status === 'final_rejected').length, 1);
    const hold = await ReturnLineHold.findOne({ key: `return-qty:${order._id}:${order.items[0]._id}` }).lean();
    assert.equal(hold.reserved, 0);
    const orderAfter = await Order.findById(order._id).lean();
    assert.equal(orderAfter.status, 'completed');
    assert.equal(await RefundJob.countDocuments({ orderId: order._id }), 0);
  });
});
