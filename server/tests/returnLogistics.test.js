/**
 * Return logistics. Isolated DB. Does not reopen the original delivery or change its fees.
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

describe('return logistics', { concurrency: false }, () => {
  let server;
  let port;
  let Order;
  let Delivery;
  let ReturnRequest;
  let ReturnLogistics;
  let FinancialPosting;
  let buyer;
  let seller;
  let otherSeller;
  let rider;
  let otherRider;
  let pendingRider;
  const created = { users: [], orders: [], stores: [], deliveries: [], returns: [] };

  before(async () => {
    assert.equal(URI.includes('hyperlocal'), false);
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    const User = require('../models/User');
    const Store = require('../models/Store');
    Order = require('../models/Order');
    Delivery = require('../models/Delivery');
    ReturnRequest = require('../models/ReturnRequest');
    ReturnLogistics = require('../models/ReturnLogistics');
    FinancialPosting = require('../models/FinancialPosting');
    const stamp = Date.now();
    buyer = await User.create({ name: 'Buyer', phone: `86${String(stamp).slice(-8)}`, role: 'customer', status: 'approved' });
    seller = await User.create({ name: 'Owner', phone: `87${String(stamp).slice(-8)}`, role: 'store_owner', status: 'approved' });
    otherSeller = await User.create({ name: 'Other', phone: `88${String(stamp).slice(-8)}`, role: 'store_owner', status: 'approved' });
    rider = await User.create({ name: 'Rider', phone: `89${String(stamp).slice(-8)}`, role: 'driver', status: 'approved', earningCreditKeys: ['rider-earning:original'] });
    otherRider = await User.create({ name: 'Other rider', phone: `71${String(stamp).slice(-8)}`, role: 'driver', status: 'approved' });
    pendingRider = await User.create({ name: 'Pending rider', phone: `72${String(stamp).slice(-8)}`, role: 'driver', status: 'pending' });
    created.users.push(buyer._id, seller._id, otherSeller._id, rider._id, otherRider._id, pendingRider._id);
    const store = await Store.create({
      name: 'Logistics Store',
      ownerId: seller._id,
      phone: '9000003333',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      city: 'Noida',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    created.store = store;
    const app = express();
    app.use(express.json());
    app.use('/api/customer', require('../routes/customerRoutes'));
    app.use('/api/seller', require('../routes/sellerRoutes'));
    app.use('/api/delivery-boy', require('../routes/deliveryBoyRoutes'));
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState !== 1) return;
    await ReturnLogistics.deleteMany({ orderId: { $in: created.orders } });
    await ReturnRequest.deleteMany({ orderId: { $in: created.orders } });
    const ReturnLineHold = require('../models/ReturnLineHold');
    await ReturnLineHold.deleteMany({ key: { $regex: created.orders.map((id) => String(id)).join('|') || 'none' } });
    await Delivery.deleteMany({ _id: { $in: created.deliveries } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    const Store = require('../models/Store');
    const User = require('../models/User');
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function approvedReturn() {
    const order = await Order.create({
      orderNumber: `ORD-LOG-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      customerId: buyer._id,
      storeId: created.store._id,
      customerName: 'Buyer',
      customerPhone: buyer.phone,
      deliveryAddress: 'Home',
      items: [{
        productId: new mongoose.Types.ObjectId(),
        productName: 'Rice',
        unitSpec: '1kg',
        quantity: 1,
        unitPrice: 40,
        totalPrice: 40,
        returnPolicy: {
          policySet: true,
          perishable: false,
          returnEligible: true,
          returnWindow: '7d',
          returnWindowHours: 168,
          damageComplaintAllowed: true
        }
      }],
      itemsTotal: 40,
      deliveryFee: 40,
      sellerEarning: 70,
      franchiseCommission: 5,
      grandTotal: 80,
      status: 'completed',
      otpCode: '4242',
      deliveryMethod: 'japto',
      fulfillmentLock: 'japto',
      inventoryRestoreStatus: 'none'
    });
    created.orders.push(order._id);
    const delivery = await Delivery.create({
      orderId: order._id,
      driverId: rider._id,
      status: 'delivered',
      deliveryCharge: 40,
      otpVerified: true,
      otpVerifiedAt: new Date(),
      earningPaid: true,
      assignmentVersion: 2,
      statusHistory: [{ status: 'delivered', at: new Date() }]
    });
    created.deliveries.push(delivery._id);
    const saved = await Order.findById(order._id);
    const result = await createReturnRequest({
      customer: buyer,
      body: {
        idempotencyKey: `log${saved._id.toString().slice(-10)}`,
        orderId: String(saved._id),
        lines: [{ orderItemId: String(saved.items[0]._id), quantity: 1, reason: 'unwanted' }]
      }
    });
    created.returns.push(result.returnRequest._id);
    await ReturnRequest.updateOne({ _id: result.returnRequest._id }, { $set: { status: 'approved' } });
    return { order: saved, delivery, ret: result.returnRequest };
  }

  async function unchangedMoney(orderId, deliveryId) {
    const order = await Order.findById(orderId).lean();
    const delivery = await Delivery.findById(deliveryId).lean();
    const riderAfter = await require('../models/User').findById(rider._id).lean();
    assert.equal(order.status, 'completed');
    assert.equal(order.deliveryFee, 40);
    assert.equal(order.sellerEarning, 70);
    assert.equal(order.franchiseCommission, 5);
    assert.equal(delivery.status, 'delivered');
    assert.equal(delivery.deliveryCharge, 40);
    assert.equal(delivery.earningPaid, true);
    assert.equal(delivery.assignmentVersion, 2);
    assert.equal(String(delivery.driverId), String(rider._id));
    assert.deepEqual(riderAfter.earningCreditKeys, ['rider-earning:original']);
    assert.equal(await FinancialPosting.countDocuments({ orderId }), 0);
  }

  it('locks one return method and keeps the original delivery closed', async () => {
    const { order, delivery, ret } = await approvedReturn();
    await ReturnRequest.updateOne({ _id: ret._id }, { $set: { status: 'requested' } });
    const tooEarly = await request(port, 'POST', `/api/seller/returns/${ret._id}/logistics`, tokenFor(seller), {
      method: 'japto'
    });
    assert.equal(tooEarly.status, 409);
    await ReturnRequest.updateOne({ _id: ret._id }, { $set: { status: 'approved' } });

    const customerTry = await request(port, 'POST', `/api/seller/returns/${ret._id}/logistics`, tokenFor(buyer), {
      method: 'dropoff'
    });
    assert.equal(customerTry.status, 403);
    const calls = await Promise.all([
      request(port, 'POST', `/api/seller/returns/${ret._id}/logistics`, tokenFor(seller), {
        method: 'japto',
        returnPickupCharge: 18
      }),
      request(port, 'POST', `/api/seller/returns/${ret._id}/logistics`, tokenFor(seller), {
        method: 'dropoff'
      }),
      request(port, 'POST', `/api/seller/returns/${ret._id}/logistics`, tokenFor(otherSeller), {
        method: 'seller_own'
      })
    ]);
    assert.equal(calls.filter((row) => row.status === 200).length, 1);
    assert.equal(calls.filter((row) => row.status === 403).length, 1);
    assert.equal(calls.filter((row) => row.status === 409).length, 1);
    const saved = await ReturnLogistics.findOne({ returnRequestId: ret._id }).lean();
    assert.ok(saved.method === 'japto' || saved.method === 'dropoff');
    assert.equal(saved.statusHistory.length, 1);
    if (saved.method === 'japto') assert.equal(saved.returnPickupCharge, 18);
    if (saved.method === 'dropoff') assert.equal(saved.returnPickupCharge, undefined);
    const otherMethod = saved.method === 'japto' ? 'dropoff' : 'japto';
    const conflict = await request(port, 'POST', `/api/seller/returns/${ret._id}/logistics`, tokenFor(seller), {
      method: otherMethod
    });
    assert.equal(conflict.status, 409);
    const replayBody = { method: saved.method };
    if (saved.method === 'japto') replayBody.returnPickupCharge = 99;
    const replay = await request(port, 'POST', `/api/seller/returns/${ret._id}/logistics`, tokenFor(seller), replayBody);
    assert.equal(replay.status, 200);
    const after = await ReturnLogistics.findOne({ returnRequestId: ret._id }).lean();
    assert.equal(after.returnPickupCharge, saved.returnPickupCharge);
    assert.equal(after.statusHistory.length, 1);
    const sellerView = await request(port, 'GET', `/api/seller/returns/${ret._id}/logistics`, tokenFor(seller));
    assert.equal(sellerView.body.data.handoverCode, undefined);
    const customerView = await request(port, 'GET', `/api/customer/returns/${ret._id}/logistics`, tokenFor(buyer));
    assert.equal(customerView.body.data.handoverCode, after.handoverCode);
    const priced = await approvedReturn();
    const pricedSelect = await request(port, 'POST', `/api/seller/returns/${priced.ret._id}/logistics`, tokenFor(seller), {
      method: 'japto',
      returnPickupCharge: 18
    });
    assert.equal(pricedSelect.status, 200);
    assert.equal(pricedSelect.body.data.returnPickupCharge, 18);
    assert.equal(pricedSelect.body.data.handoverCode, undefined);
    await unchangedMoney(order._id, delivery._id);
    await unchangedMoney(priced.order._id, priced.delivery._id);
  });

  it('assigns one rider and confirms handover and receipt without a second earning', async () => {
    const { order, delivery, ret } = await approvedReturn();
    const selected = await request(port, 'POST', `/api/seller/returns/${ret._id}/logistics`, tokenFor(seller), {
      method: 'japto'
    });
    assert.equal(selected.status, 200);
    assert.equal(selected.body.data.returnPickupCharge, undefined);
    const pending = await request(port, 'POST', `/api/seller/returns/${ret._id}/logistics/assign`, tokenFor(seller), {
      driverId: String(pendingRider._id)
    });
    assert.equal(pending.status, 400);
    const calls = await Promise.all(
      [rider, otherRider, rider, otherRider].map((person) =>
        request(port, 'POST', `/api/seller/returns/${ret._id}/logistics/assign`, tokenFor(seller), {
          driverId: String(person._id)
        })
      )
    );
    assert.equal(calls.filter((row) => row.status === 200).length, 1);
    assert.equal(calls.filter((row) => row.status === 409).length, 3);
    const assigned = await ReturnLogistics.findOne({ returnRequestId: ret._id }).lean();
    assert.equal(assigned.status, 'assigned');
    assert.equal(assigned.assignmentVersion, 1);
    assert.equal(assigned.statusHistory.filter((row) => row.status === 'assigned').length, 1);
    const winnerId = String(assigned.driverId);
    const loser = winnerId === String(rider._id) ? otherRider : rider;
    const winner = winnerId === String(rider._id) ? rider : otherRider;
    const wrongRider = await request(port, 'POST', `/api/delivery-boy/returns/${ret._id}/handover`, tokenFor(loser), {
      code: assigned.handoverCode
    });
    assert.equal(wrongRider.status, 403);
    const wrongCode = await request(port, 'POST', `/api/delivery-boy/returns/${ret._id}/handover`, tokenFor(winner), {
      code: '0000'
    });
    assert.equal(wrongCode.status, 400);
    const handed = await request(port, 'POST', `/api/delivery-boy/returns/${ret._id}/handover`, tokenFor(winner), {
      code: assigned.handoverCode
    });
    assert.equal(handed.status, 200);
    const again = await request(port, 'POST', `/api/delivery-boy/returns/${ret._id}/handover`, tokenFor(winner), {
      code: assigned.handoverCode
    });
    assert.equal(again.status, 409);
    const riderReceipt = await request(port, 'POST', `/api/seller/returns/${ret._id}/logistics/receive`, tokenFor(winner), {});
    assert.equal(riderReceipt.status, 403);
    const otherReceipt = await request(port, 'POST', `/api/seller/returns/${ret._id}/logistics/receive`, tokenFor(otherSeller), {});
    assert.equal(otherReceipt.status, 403);
    const received = await request(port, 'POST', `/api/seller/returns/${ret._id}/logistics/receive`, tokenFor(seller), {});
    assert.equal(received.status, 200);
    assert.equal(received.body.data.status, 'received');
    const saved = await ReturnLogistics.findOne({ returnRequestId: ret._id }).lean();
    assert.equal(saved.statusHistory.filter((row) => row.status === 'received').length, 1);
    assert.equal(String(saved.receivedBy), String(seller._id));
    assert.ok(saved.handoverVerifiedAt);
    await unchangedMoney(order._id, delivery._id);
  });

  it('keeps seller pickup and store drop-off off the rider job', async () => {
    const sellerTrip = await approvedReturn();
    const chosen = await request(port, 'POST', `/api/seller/returns/${sellerTrip.ret._id}/logistics`, tokenFor(seller), {
      method: 'seller_own',
      returnPickupCharge: 10
    });
    assert.equal(chosen.status, 400);
    const selected = await request(port, 'POST', `/api/seller/returns/${sellerTrip.ret._id}/logistics`, tokenFor(seller), {
      method: 'seller_own'
    });
    assert.equal(selected.status, 200);
    const assign = await request(port, 'POST', `/api/seller/returns/${sellerTrip.ret._id}/logistics/assign`, tokenFor(seller), {
      driverId: String(rider._id)
    });
    assert.equal(assign.status, 409);
    const early = await request(port, 'POST', `/api/seller/returns/${sellerTrip.ret._id}/logistics/receive`, tokenFor(seller), {});
    assert.equal(early.status, 409);
    const code = (await ReturnLogistics.findOne({ returnRequestId: sellerTrip.ret._id }).lean()).handoverCode;
    const customerHandover = await request(port, 'POST', `/api/seller/returns/${sellerTrip.ret._id}/logistics/handover`, tokenFor(buyer), {
      code
    });
    assert.equal(customerHandover.status, 403);
    const handed = await request(port, 'POST', `/api/seller/returns/${sellerTrip.ret._id}/logistics/handover`, tokenFor(seller), { code });
    assert.equal(handed.status, 200);
    const received = await request(port, 'POST', `/api/seller/returns/${sellerTrip.ret._id}/logistics/receive`, tokenFor(seller), {});
    assert.equal(received.status, 200);

    const drop = await approvedReturn();
    await request(port, 'POST', `/api/seller/returns/${drop.ret._id}/logistics`, tokenFor(seller), { method: 'dropoff' });
    const riderDrop = await request(port, 'POST', `/api/delivery-boy/returns/${drop.ret._id}/handover`, tokenFor(rider), {
      code: '1111'
    });
    assert.equal(riderDrop.status, 409);
    const dropCode = (await ReturnLogistics.findOne({ returnRequestId: drop.ret._id }).lean()).handoverCode;
    const customerReceipt = await request(port, 'POST', `/api/seller/returns/${drop.ret._id}/logistics/receive`, tokenFor(buyer), {
      code: dropCode
    });
    assert.equal(customerReceipt.status, 403);
    const calls = await Promise.all(
      [1, 2, 3, 4].map(() =>
        request(port, 'POST', `/api/seller/returns/${drop.ret._id}/logistics/receive`, tokenFor(seller), { code: dropCode })
      )
    );
    assert.equal(calls.filter((row) => row.status === 200).length, 1);
    assert.equal(calls.filter((row) => row.status === 409).length, 3);
    const saved = await ReturnLogistics.findOne({ returnRequestId: drop.ret._id }).lean();
    assert.equal(saved.status, 'received');
    assert.equal(saved.driverId, null);
    assert.equal(saved.statusHistory.filter((row) => row.status === 'received').length, 1);
    await unchangedMoney(sellerTrip.order._id, sellerTrip.delivery._id);
    await unchangedMoney(drop.order._id, drop.delivery._id);
  });
});
