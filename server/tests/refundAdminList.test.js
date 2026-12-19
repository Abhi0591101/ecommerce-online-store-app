/**
 * Admin refund list and recovery authorization.
 * Isolated DB: japto_inventory_test. Does not call Razorpay.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { JWT_SECRET } = require('../middleware/auth');
const { listRefundJobs, recoverExhaustedRefund } = require('../utils/refundService');

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

function tokenFor(user) {
  return jwt.sign({ id: user._id, role: user.role, phone: user.phone, name: user.name }, JWT_SECRET, { expiresIn: '1h' });
}

function request(port, method, path, token) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path, method, headers: token ? { Authorization: `Bearer ${token}` } : {} },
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
    req.end();
  });
}

describe('admin refund list', { concurrency: false }, () => {
  let server;
  let port;
  let User;
  let Order;
  let RefundJob;
  let PaymentAttempt;
  let admin;
  let seller;
  const created = { jobs: [], orders: [], users: [], attempts: [] };

  before(async () => {
    assert.equal(URI.includes('hyperlocal'), false);
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    User = require('../models/User');
    Order = require('../models/Order');
    RefundJob = require('../models/RefundJob');
    PaymentAttempt = require('../models/PaymentAttempt');
    admin = await User.create({ name: 'Refund Admin', phone: `95${Date.now().toString().slice(-8)}`, role: 'superadmin', status: 'approved' });
    seller = await User.create({ name: 'Refund Seller', phone: `96${Date.now().toString().slice(-8)}`, role: 'store_owner', status: 'approved' });
    created.users.push(admin._id, seller._id);
    const order = await Order.create({
      orderNumber: `ORD-UI24C-${Date.now()}`,
      storeId: new mongoose.Types.ObjectId(),
      customerName: 'Buyer',
      customerPhone: '9000000024',
      deliveryAddress: 'Home',
      items: [{
        productId: new mongoose.Types.ObjectId(),
        productName: 'Rice',
        unitSpec: '1kg',
        quantity: 1,
        unitPrice: 250,
        totalPrice: 250
      }],
      itemsTotal: 250,
      grandTotal: 250,
      otpCode: '4242',
      paymentStatus: 'paid',
      status: 'cancelled',
      razorpayPaymentId: 'pay_ui24c_order'
    });
    created.orders.push(order._id);
    const attempt = await PaymentAttempt.create({
      status: 'refunded',
      storeId: new mongoose.Types.ObjectId(),
      grandTotal: 250,
      amountPaise: 25000,
      razorpayPaymentId: 'pay_ui24c_ok',
      accessToken: `ui24c-${Date.now()}`,
      expiresAt: new Date('2034-01-03T00:00:00.000Z')
    });
    created.attempts.push(attempt._id);
    const rows = await RefundJob.create([
      {
        paymentId: 'pay_ui24c_ok',
        amountPaise: 25000,
        reason: 'checkout failed',
        status: 'succeeded',
        razorpayRefundId: 'rfnd_ui24c_ok',
        attempts: 2,
        idempotencyKey: `refund:pay_ui24c_ok_${Date.now()}`,
        lastAttemptAt: new Date('2034-01-02T00:00:00.000Z')
      },
      {
        paymentId: 'pay_ui24c_wait',
        amountPaise: 25000,
        reason: 'waiting',
        status: 'uncertain',
        razorpayRefundId: 'rfnd_ui24c_wait',
        attempts: 1,
        idempotencyKey: `refund:pay_ui24c_wait_${Date.now()}`,
        failureClass: 'uncertain'
      },
      {
        paymentId: 'pay_ui24c_bad',
        orderId: order._id,
        amountPaise: 10000,
        reason: 'permanent',
        status: 'failed',
        attempts: 12,
        failureClass: 'permanent',
        gatewayStatusCode: 400,
        gatewayErrorCode: 'BAD_REQUEST_ERROR',
        gatewayErrorDescription: 'Refund is not supported',
        idempotencyKey: `refund:pay_ui24c_bad_${Date.now()}`
      }
    ]);
    created.jobs.push(...rows.map((row) => row._id));
    const app = express();
    app.use(express.json());
    app.use('/api/admin', require('../routes/adminRoutes'));
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState !== 1) return;
    await RefundJob.deleteMany({ _id: { $in: created.jobs } });
    await PaymentAttempt.deleteMany({ _id: { $in: created.attempts } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  it('lists refund facts, filters them, and blocks a non-admin', async () => {
    const anon = await request(port, 'GET', '/api/admin/refunds', '');
    assert.equal(anon.status, 401);
    const denied = await request(port, 'GET', '/api/admin/refunds', tokenFor(seller));
    assert.equal(denied.status, 403);
    const recoverDenied = await request(port, 'POST', `/api/admin/refunds/${created.jobs[2]}/recover`, tokenFor(seller));
    assert.equal(recoverDenied.status, 403);

    const listed = await listRefundJobs({ admin, q: 'pay_ui24c_ok' });
    const done = listed.data.jobs.find((row) => row.paymentId === 'pay_ui24c_ok');
    assert.equal(done.status, 'succeeded');
    assert.equal(done.gatewayRefundStatus, 'processed');
    assert.equal(done.paymentPaise, 25000);
    assert.equal(done.processedPaise, 25000);
    assert.equal(done.canRecover, false);
    assert.equal(done.attempts, 2);

    const waiting = (await listRefundJobs({ admin, status: 'uncertain', q: 'pay_ui24c_wait' })).data.jobs[0];
    assert.equal(waiting.gatewayRefundStatus, 'pending');
    assert.equal(waiting.processedPaise, 0);
    assert.equal(waiting.canRecover, false);

    const failed = (await listRefundJobs({ admin, q: 'ORD-UI24C' })).data.jobs[0];
    assert.equal(failed.paymentId, 'pay_ui24c_bad');
    assert.equal(failed.orderNumber.startsWith('ORD-UI24C'), true);
    assert.equal(failed.gatewayStatusCode, 400);
    assert.equal(failed.gatewayErrorCode, 'BAD_REQUEST_ERROR');
    assert.equal(failed.canRecover, true);

    const page = await listRefundJobs({ admin, q: 'pay_ui24c_', page: 2, limit: 1 });
    assert.equal(page.data.jobs.length, 1);
    assert.equal(page.data.page, 2);
    assert.ok(page.data.total >= 3);
  });

  it('records the admin on recovery and does not create a refund', async () => {
    const gateway = {
      calls: 0,
      payments: {
        fetch: async () => ({ status: 'captured', amount: 10000, amount_refunded: 0 }),
        fetchMultipleRefund: async () => ({ items: [] }),
        refund: async () => {
          gateway.calls += 1;
          throw new Error('must not refund');
        }
      }
    };
    const result = await recoverExhaustedRefund({
      admin,
      jobId: created.jobs[2],
      gateway
    });
    assert.equal(result.ok, true);
    assert.equal(result.data.recovered, 'reopened');
    assert.equal(gateway.calls, 0);
    const row = (await listRefundJobs({ admin, q: 'pay_ui24c_bad' })).data.jobs[0];
    assert.equal(row.recoveredByName, 'Refund Admin');
    assert.ok(row.recoveredAt);
    assert.equal(row.status, 'pending');
  });
});
