/**
 * Customer return requests. Isolated DB. Does not refund, restock, or settle.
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
  return jwt.sign({ id: user._id, role: user.role, phone: user.phone, name: user.name }, JWT_SECRET, { expiresIn: '1h' });
}

function request(port, method, path, token, body, raw) {
  return new Promise((resolve, reject) => {
    const payload = raw || (body ? Buffer.from(JSON.stringify(body)) : null);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload
            ? raw
              ? { 'Content-Type': raw.type, 'Content-Length': payload.length }
              : { 'Content-Type': 'application/json', 'Content-Length': payload.length }
            : {})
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

function photoBody() {
  const boundary = '----returnphoto';
  const bytes = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="damage.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
    ),
    Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  bytes.type = `multipart/form-data; boundary=${boundary}`;
  return bytes;
}

describe('customer return requests', { concurrency: false }, () => {
  let server;
  let port;
  let Order;
  let Delivery;
  let ReturnRequest;
  let ReturnLineHold;
  let RefundJob;
  let FinancialPosting;
  let owner;
  let other;
  let seller;
  const created = { users: [], orders: [], deliveries: [] };
  const hour = 60 * 60 * 1000;

  before(async () => {
    assert.equal(URI.includes('hyperlocal'), false);
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    const User = require('../models/User');
    Order = require('../models/Order');
    Delivery = require('../models/Delivery');
    ReturnRequest = require('../models/ReturnRequest');
    ReturnLineHold = require('../models/ReturnLineHold');
    RefundJob = require('../models/RefundJob');
    FinancialPosting = require('../models/FinancialPosting');
    const stamp = Date.now();
    owner = await User.create({ name: 'Return Buyer', phone: `93${String(stamp).slice(-8)}`, role: 'customer', status: 'approved' });
    other = await User.create({ name: 'Other Buyer', phone: `94${String(stamp).slice(-8)}`, role: 'customer', status: 'approved' });
    seller = await User.create({ name: 'Return Store', phone: `95${String(stamp).slice(-8)}`, role: 'store_owner', status: 'approved' });
    created.users.push(owner._id, other._id, seller._id);
    const app = express();
    app.use(express.json());
    app.use('/api/customer', require('../routes/customerRoutes'));
    app.use((err, _req, res, _next) => {
      res.status(400).json({ success: false, message: err.message });
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState !== 1) return;
    const orderIds = created.orders;
    await ReturnRequest.deleteMany({ orderId: { $in: orderIds } });
    await ReturnLineHold.deleteMany({ key: { $in: orderIds.map((id) => new RegExp(String(id))) } });
    await Delivery.deleteMany({ _id: { $in: created.deliveries } });
    await Order.deleteMany({ _id: { $in: orderIds } });
    const User = require('../models/User');
    const ReturnEvidence = require('../models/ReturnEvidence');
    await ReturnEvidence.deleteMany({ userId: { $in: created.users } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function orderWith(lines, { status = 'completed', confirmedAgo = hour } = {}) {
    const order = await Order.create({
      orderNumber: `ORD-RET-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      customerId: owner._id,
      storeId: new mongoose.Types.ObjectId(),
      customerName: 'Return Buyer',
      customerPhone: owner.phone,
      deliveryAddress: 'Home',
      items: lines,
      itemsTotal: 100,
      grandTotal: 100,
      status,
      otpCode: '4242',
      inventoryRestoreStatus: 'none'
    });
    created.orders.push(order._id);
    if (status === 'completed') {
      const delivery = await Delivery.create({
        orderId: order._id,
        status: 'delivered',
        otpVerifiedAt: new Date(Date.now() - confirmedAgo),
        statusHistory: [{ status: 'delivered', at: new Date(Date.now() - confirmedAgo) }]
      });
      created.deliveries.push(delivery._id);
    }
    return Order.findById(order._id);
  }

  function line(name, quantity, policy) {
    return {
      productId: new mongoose.Types.ObjectId(),
      productName: name,
      unitSpec: '1',
      quantity,
      unitPrice: 50,
      totalPrice: 50 * quantity,
      returnPolicy: policy
    };
  }

  const eligible = {
    policySet: true,
    perishable: false,
    returnEligible: true,
    returnWindow: '24h',
    returnWindowHours: 24,
    damageComplaintAllowed: true
  };
  const perishable = {
    policySet: true,
    perishable: true,
    returnEligible: false,
    returnWindow: '',
    returnWindowHours: 0,
    damageComplaintAllowed: true
  };

  async function upload() {
    const res = await request(
      port,
      'POST',
      '/api/customer/returns/evidence',
      tokenFor(owner),
      null,
      photoBody()
    );
    assert.equal(res.status, 201);
    return res.body.data.url;
  }

  it('checks ownership, eligibility, photos, and the purchased window', async () => {
    const anon = await request(port, 'POST', '/api/customer/returns', '', { idempotencyKey: 'ownercheck' });
    assert.equal(anon.status, 401);
    const denied = await request(port, 'GET', '/api/customer/returns', tokenFor(seller));
    assert.equal(denied.status, 403);

    const open = await orderWith([line('Rice', 1, eligible)], { status: 'placed' });
    const tooSoon = await request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
      idempotencyKey: 'placedorder1',
      orderId: String(open._id),
      lines: [{ orderItemId: String(open.items[0]._id), quantity: 1, reason: 'unwanted' }]
    });
    assert.equal(tooSoon.status, 409);

    const legacy = await orderWith([line('Old', 1, null)]);
    const noPolicy = await request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
      idempotencyKey: 'legacypolicy',
      orderId: String(legacy._id),
      lines: [{ orderItemId: String(legacy.items[0]._id), quantity: 1, reason: 'unwanted' }]
    });
    assert.equal(noPolicy.status, 409);

    const late = await orderWith([line('Late', 1, eligible)], { confirmedAgo: 25 * hour });
    const closed = await request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
      idempotencyKey: 'windowclosed',
      orderId: String(late._id),
      lines: [{ orderItemId: String(late.items[0]._id), quantity: 1, reason: 'unwanted' }]
    });
    assert.equal(closed.status, 409);

    const fresh = await orderWith([line('Milk', 1, perishable), line('Rice', 2, eligible)]);
    const normalOnMilk = await request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
      idempotencyKey: 'milkunwanted',
      orderId: String(fresh._id),
      lines: [{ orderItemId: String(fresh.items[0]._id), quantity: 1, reason: 'unwanted' }]
    });
    assert.equal(normalOnMilk.status, 409);
    const noPhoto = await request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
      idempotencyKey: 'milkphoto',
      orderId: String(fresh._id),
      lines: [{ orderItemId: String(fresh.items[0]._id), quantity: 1, reason: 'damaged' }]
    });
    assert.equal(noPhoto.status, 400);

    const url = await upload();
    const reported = await request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
      idempotencyKey: 'milkdamaged',
      orderId: String(fresh._id),
      lines: [{ orderItemId: String(fresh.items[0]._id), quantity: 1, reason: 'damaged', evidence: [url] }]
    });
    assert.equal(reported.status, 201);
    assert.equal(reported.body.data.status, 'requested');
    assert.equal(reported.body.data.statusHistory.length, 1);
    assert.match(reported.body.data.returnNumber, /^RET-/);

    const partial = await request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
      idempotencyKey: 'ricepartial',
      orderId: String(fresh._id),
      lines: [{ orderItemId: String(fresh.items[1]._id), quantity: 1, reason: 'unwanted' }]
    });
    assert.equal(partial.status, 201);
    const again = await request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
      idempotencyKey: 'ricepartial',
      orderId: String(fresh._id),
      lines: [{ orderItemId: String(fresh.items[1]._id), quantity: 1, reason: 'unwanted' }]
    });
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal(again.body.data.returnNumber, partial.body.data.returnNumber);
    const clash = await request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
      idempotencyKey: 'ricepartial',
      orderId: String(fresh._id),
      lines: [{ orderItemId: String(fresh.items[1]._id), quantity: 1, reason: 'defective' }]
    });
    assert.equal(clash.status, 409);

    const hidden = await request(port, 'GET', `/api/customer/returns/${partial.body.data._id}`, tokenFor(other));
    assert.equal(hidden.status, 404);
    const mine = await request(port, 'GET', '/api/customer/returns', tokenFor(owner));
    assert.equal(mine.body.data.some((row) => row.returnNumber === partial.body.data.returnNumber), true);
    assert.equal(mine.body.data.every((row) => String(row.customerId) === String(owner._id)), true);

    const saved = await Order.findById(fresh._id).lean();
    assert.equal(saved.status, 'completed');
    assert.equal(saved.items[1].quantity, 2);
    assert.equal(saved.inventoryRestoreStatus, 'none');
    assert.equal(await RefundJob.countDocuments({ orderId: fresh._id }), 0);
    assert.equal(await FinancialPosting.countDocuments({ orderId: fresh._id }), 0);
  });

  it('reserves quantity once when requests race', async () => {
    const order = await orderWith([line('Race', 1, eligible)]);
    const itemId = String(order.items[0]._id);
    const calls = await Promise.all(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) =>
        request(port, 'POST', '/api/customer/returns', tokenFor(owner), {
          idempotencyKey: `raceqty${n}x`,
          orderId: String(order._id),
          lines: [{ orderItemId: itemId, quantity: 1, reason: 'unwanted' }]
        })
      )
    );
    const won = calls.filter((row) => row.status === 201);
    const lost = calls.filter((row) => row.status === 409);
    assert.equal(won.length, 1);
    assert.equal(lost.length, 7);
    const hold = await ReturnLineHold.findOne({ key: `return-qty:${order._id}:${itemId}` }).lean();
    assert.equal(hold.reserved, 1);
    const after = await Order.findById(order._id).lean();
    assert.equal(after.status, 'completed');
    assert.equal(after.items[0].quantity, 1);
  });
});
