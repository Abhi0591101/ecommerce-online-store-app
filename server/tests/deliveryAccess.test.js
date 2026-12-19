/**
 * DM-010, DM-011, DM-016, DM-026.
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
const OTP = '918273';
const CUSTOMER_PHONE = '9001112222';
const CUSTOMER_NAME = 'Secret Buyer DM010';
const ADDRESS = 'Secret Lane 42 DM010';
const PAYMENT_TXN = 'pay_secret_txn_dm010';
const RAZORPAY_PAYMENT = 'pay_rzp_secret_dm010';
const VIEW_HASH = 'viewtokenhash_dm010_not_public';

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
          resolve({ status: res.statusCode, body: json, text });
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

describe('delivery access DM-010 DM-011 DM-016 DM-026', { concurrency: false }, () => {
  let server;
  let port;
  let User;
  let Store;
  let Order;
  let Delivery;
  let FinancialPosting;
  const created = { users: [], stores: [], orders: [] };
  const stamp = `${Date.now()}`;
  let rider;
  let other;
  let active;
  let unassigned;
  let offeredWithDriver;
  let cancelledJob;
  let deliveredJob;
  let completedOrderJob;
  let rejectJob;
  let otpJob;

  before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    User = require('../models/User');
    Store = require('../models/Store');
    Order = require('../models/Order');
    Delivery = require('../models/Delivery');
    FinancialPosting = require('../models/FinancialPosting');

    const seller = await User.create({
      name: 'Access Seller',
      phone: `71${stamp.slice(-8)}`,
      role: 'store_owner'
    });
    rider = await User.create({
      name: 'Access Rider',
      phone: `61${stamp.slice(-8)}`,
      role: 'driver',
      status: 'approved'
    });
    other = await User.create({
      name: 'Other Rider',
      phone: `62${stamp.slice(-8)}`,
      role: 'driver',
      status: 'approved'
    });
    created.users.push(seller._id, rider._id, other._id);

    const store = await Store.create({
      name: 'Access Store',
      ownerId: seller._id,
      phone: '7000000091',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Shop Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);

    async function order(tag, extra) {
      const row = await Order.create({
        orderNumber: `ORD-DA${stamp.slice(-6)}${tag}`,
        storeId: store._id,
        orderType: 'delivery',
        customerName: CUSTOMER_NAME,
        customerPhone: CUSTOMER_PHONE,
        deliveryAddress: ADDRESS,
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
        otpCode: OTP,
        paymentTxnId: `${PAYMENT_TXN}_${tag}`,
        razorpayPaymentId: `${RAZORPAY_PAYMENT}_${tag}`,
        viewTokenHash: `${VIEW_HASH}_${tag}`,
        deliveryMethod: 'japto',
        fulfillmentSelected: true,
        fulfillmentLock: 'japto',
        ...extra
      });
      created.orders.push(row._id);
      return row;
    }

    const trackOrder = await order('trk');
    await Delivery.create({ orderId: trackOrder._id, status: 'accepted', driverId: rider._id, driverPhone: '6000000091' });

    active = await order('act');
    await Delivery.create({
      orderId: active._id,
      status: 'picked_up',
      driverId: rider._id,
      assignmentVersion: 2,
      currentLat: 1,
      currentLng: 1
    });

    unassigned = await order('una');
    await Delivery.create({ orderId: unassigned._id, status: 'offered' });

    offeredWithDriver = await order('off');
    await Delivery.create({ orderId: offeredWithDriver._id, status: 'offered', driverId: rider._id });

    cancelledJob = await order('can');
    await Delivery.create({ orderId: cancelledJob._id, status: 'cancelled', driverId: rider._id });

    deliveredJob = await order('del');
    await Delivery.create({ orderId: deliveredJob._id, status: 'delivered', driverId: rider._id, otpVerified: true });

    completedOrderJob = await order('cmp', { status: 'completed' });
    await Delivery.create({ orderId: completedOrderJob._id, status: 'picked_up', driverId: rider._id });

    rejectJob = await order('rej');
    await Delivery.create({
      orderId: rejectJob._id,
      status: 'accepted',
      driverId: rider._id,
      driverName: 'Access Rider',
      assignmentVersion: 1
    });

    otpJob = await order('otp');
    const otpDelivery = await Delivery.create({
      orderId: otpJob._id,
      status: 'reached_customer',
      driverId: rider._id,
      deliveryCharge: 30
    });
    otpJob.deliveryId = otpDelivery._id;

    const app = express();
    app.use(express.json());
    app.use('/api/delivery', require('../routes/deliveryRoutes'));
    app.use('/api/delivery-boy', require('../routes/deliveryBoyRoutes'));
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

  it('public tracking omits OTP and customer payment data', async () => {
    const res = await request(port, 'GET', `/api/delivery/track/${active.orderNumber}`);
    assert.equal(res.status, 200);
    const data = res.body.data;
    assert.equal(data.orderNumber, active.orderNumber);
    assert.equal(data.delivery.status, 'picked_up');
    for (const key of [
      'otpCode',
      'otp',
      'customerName',
      'customerPhone',
      'deliveryAddress',
      'pincode',
      'items',
      'grandTotal',
      'paymentMode',
      'paymentTxnId',
      'razorpayPaymentId',
      'viewTokenHash'
    ]) {
      assert.equal(Object.hasOwn(data, key), false, key);
    }
    for (const secret of [OTP, CUSTOMER_PHONE, CUSTOMER_NAME, ADDRESS, PAYMENT_TXN, RAZORPAY_PAYMENT, VIEW_HASH]) {
      assert.equal(res.text.includes(secret), false, secret);
    }
  });

  it('rejects location updates that are unauthenticated, unassigned, wrong-rider, or inactive', async () => {
    const path = '/api/delivery/update-location';
    const anon = await request(port, 'POST', path, null, { orderId: String(active._id), lat: 28.6, lng: 77.2 });
    assert.equal(anon.status, 401);

    const missing = await request(port, 'POST', path, tokenFor(rider), {
      orderId: String(unassigned._id),
      lat: 28.6,
      lng: 77.2
    });
    assert.equal(missing.status, 403);

    const wrong = await request(port, 'POST', path, tokenFor(other), {
      orderId: String(active._id),
      lat: 12,
      lng: 12
    });
    assert.equal(wrong.status, 403);
    assert.equal((await Delivery.findOne({ orderId: active._id })).currentLat, 1);

    const offered = await request(port, 'POST', path, tokenFor(rider), {
      orderId: String(offeredWithDriver._id),
      lat: 28.6,
      lng: 77.2
    });
    assert.equal(offered.status, 409);

    const cancelled = await request(port, 'POST', path, tokenFor(rider), {
      orderId: String(cancelledJob._id),
      lat: 28.6,
      lng: 77.2
    });
    assert.equal(cancelled.status, 409);

    const delivered = await request(port, 'POST', path, tokenFor(rider), {
      orderId: String(deliveredJob._id),
      lat: 28.6,
      lng: 77.2
    });
    assert.equal(delivered.status, 409);

    const completed = await request(port, 'POST', path, tokenFor(rider), {
      orderId: String(completedOrderJob._id),
      lat: 28.6,
      lng: 77.2
    });
    assert.equal(completed.status, 409);

    const bad = await request(port, 'POST', path, tokenFor(rider), {
      orderId: String(active._id),
      lat: 95,
      lng: 77.2
    });
    assert.equal(bad.status, 400);
    assert.equal((await Delivery.findOne({ orderId: active._id })).currentLat, 1);
  });

  it('saves a location ping from the assigned rider without changing status', async () => {
    const before = await Delivery.findOne({ orderId: active._id });
    const res = await request(port, 'POST', '/api/delivery/update-location', tokenFor(rider), {
      orderId: String(active._id),
      lat: 28.61,
      lng: 77.21,
      etaMins: 12,
      distanceKm: 1.5
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.currentLat, 28.61);
    assert.equal(res.body.data.currentLng, 77.21);
    assert.equal(res.body.data.status, 'picked_up');
    const after = await Delivery.findById(before._id);
    assert.equal(after.status, 'picked_up');
    assert.equal(after.assignmentVersion, before.assignmentVersion);
    assert.equal(after.etaMins, 12);
    assert.equal(after.distanceRemainingKm, 1.5);
  });

  it('rejects verify-otp unless the assigned rider sends it', async () => {
    const path = '/api/delivery/verify-otp';
    const anon = await request(port, 'POST', path, null, { orderId: String(otpJob._id), otpCode: OTP });
    assert.equal(anon.status, 401);

    const open = await request(port, 'POST', path, tokenFor(rider), {
      orderId: String(unassigned._id),
      otpCode: OTP
    });
    assert.equal(open.status, 403);

    const wrong = await request(port, 'POST', path, tokenFor(other), {
      orderId: String(otpJob._id),
      otpCode: OTP
    });
    assert.equal(wrong.status, 403);
    assert.notEqual((await Order.findById(otpJob._id)).status, 'completed');

    const bad = await request(port, 'POST', path, tokenFor(rider), {
      orderId: String(otpJob._id),
      otpCode: '0000'
    });
    assert.equal(bad.status, 400);
    assert.equal((await Order.findById(otpJob._id)).status, 'ready_for_pickup');

    const ok = await request(port, 'POST', path, tokenFor(rider), {
      orderId: String(otpJob._id),
      otpCode: OTP
    });
    assert.equal(ok.status, 200);
    assert.equal((await Order.findById(otpJob._id)).status, 'completed');
    assert.equal((await Delivery.findById(otpJob.deliveryId)).status, 'delivered');
    assert.equal(ok.text.includes(OTP), false);
  });

  it('rejects delivery only by the assigned rider', async () => {
    const job = await Delivery.findOne({ orderId: rejectJob._id });
    const anon = await request(port, 'POST', `/api/delivery-boy/deliveries/${job._id}/reject`, null, { reason: 'far' });
    assert.equal(anon.status, 401);

    const open = await request(
      port,
      'POST',
      `/api/delivery-boy/deliveries/${(await Delivery.findOne({ orderId: unassigned._id }))._id}/reject`,
      tokenFor(rider),
      { reason: 'far' }
    );
    assert.equal(open.status, 403);
    assert.equal((await Delivery.findOne({ orderId: unassigned._id })).status, 'offered');

    const wrong = await request(port, 'POST', `/api/delivery-boy/deliveries/${job._id}/reject`, tokenFor(other), {
      reason: 'far'
    });
    assert.equal(wrong.status, 403);
    assert.equal((await Delivery.findById(job._id)).status, 'accepted');

    const ok = await request(port, 'POST', `/api/delivery-boy/deliveries/${job._id}/reject`, tokenFor(rider), {
      reason: 'far'
    });
    assert.equal(ok.status, 200);
    const after = await Delivery.findById(job._id);
    assert.equal(after.status, 'offered');
    assert.equal(after.driverId, undefined);
  });
});
