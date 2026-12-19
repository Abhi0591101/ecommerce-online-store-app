/**
 * Product return settings. Isolated DB. Does not place an order or call Razorpay.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { JWT_SECRET } = require('../middleware/auth');
const { snapshotReturnPolicy } = require('../utils/returnPolicy');

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

function tokenFor(user) {
  return jwt.sign({ id: user._id, role: user.role, phone: user.phone, name: user.name }, JWT_SECRET, { expiresIn: '1h' });
}

function request(port, method, path, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : '';
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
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

describe('product return settings', { concurrency: false }, () => {
  let server;
  let port;
  let User;
  let Product;
  let Category;
  let Order;
  let admin;
  let seller;
  let main;
  let sub;
  const created = { users: [], products: [], categories: [], orders: [] };

  before(async () => {
    assert.equal(URI.includes('hyperlocal'), false);
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    User = require('../models/User');
    Product = require('../models/Product');
    Category = require('../models/Category');
    Order = require('../models/Order');
    const stamp = Date.now();
    admin = await User.create({
      name: 'Return Admin',
      phone: `91${String(stamp).slice(-8)}`,
      role: 'superadmin',
      status: 'approved'
    });
    seller = await User.create({
      name: 'Return Seller',
      phone: `92${String(stamp).slice(-8)}`,
      role: 'store_owner',
      status: 'approved'
    });
    created.users.push(admin._id, seller._id);
    main = await Category.create({
      name: `Return Main ${stamp}`,
      slug: `return-main-${stamp}`,
      photoUrl: 'https://example.com/c.jpg'
    });
    sub = await Category.create({
      name: `Return Sub ${stamp}`,
      slug: `return-sub-${stamp}`,
      photoUrl: 'https://example.com/c.jpg',
      parentId: main._id
    });
    created.categories.push(main._id, sub._id);
    const app = express();
    app.use(express.json());
    app.use('/api/products', require('../routes/productRoutes'));
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState !== 1) return;
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Product.deleteMany({ _id: { $in: created.products } });
    await Category.deleteMany({ _id: { $in: created.categories } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  function body(extra) {
    return {
      name: 'Return Rice',
      unit: '1kg',
      mrp: 100,
      photoUrl: 'https://example.com/p.jpg',
      categoryId: String(main._id),
      subcategoryId: String(sub._id),
      ...extra
    };
  }

  it('rejects invalid settings and keeps an admin lock', async () => {
    const missing = await request(port, 'POST', '/api/products', tokenFor(seller), body({}));
    assert.equal(missing.status, 400);

    const both = await request(port, 'POST', '/api/products', tokenFor(seller), body({
      perishable: true,
      returnEligible: true,
      returnWindow: '7d'
    }));
    assert.equal(both.status, 400);

    const badWindow = await request(port, 'POST', '/api/products', tokenFor(seller), body({
      perishable: false,
      returnEligible: true,
      returnWindow: '30d'
    }));
    assert.equal(badWindow.status, 400);

    const lockedBySeller = await request(port, 'POST', '/api/products', tokenFor(seller), body({
      perishable: false,
      returnEligible: true,
      returnWindow: '2d',
      returnPolicyLocked: true
    }));
    assert.equal(lockedBySeller.status, 403);

    const createdMilk = await request(port, 'POST', '/api/products', tokenFor(seller), body({
      name: 'Return Milk',
      perishable: true,
      returnEligible: false,
      returnWindow: ''
    }));
    assert.equal(createdMilk.status, 201);
    created.products.push(createdMilk.body.data._id);
    assert.equal(createdMilk.body.data.perishable, true);
    assert.equal(createdMilk.body.data.returnEligible, false);
    assert.equal(createdMilk.body.data.returnWindow, '');

    const createdRice = await request(port, 'POST', '/api/products', tokenFor(admin), body({
      perishable: false,
      returnEligible: true,
      returnWindow: '7d',
      returnPolicyLocked: true
    }));
    assert.equal(createdRice.status, 201);
    created.products.push(createdRice.body.data._id);

    const sellerEdit = await request(
      port,
      'PATCH',
      `/api/products/${createdRice.body.data._id}`,
      tokenFor(seller),
      { perishable: false, returnEligible: true, returnWindow: '24h' }
    );
    assert.equal(sellerEdit.status, 403);

    const adminEdit = await request(
      port,
      'PATCH',
      `/api/products/${createdRice.body.data._id}`,
      tokenFor(admin),
      { perishable: false, returnEligible: true, returnWindow: '3d', returnPolicyLocked: true }
    );
    assert.equal(adminEdit.status, 200);
    assert.equal(adminEdit.body.data.returnWindow, '3d');
    assert.equal(adminEdit.body.data.returnPolicyLocked, true);
  });

  it('does not write a return policy onto an old product or an old order line', async () => {
    const legacy = await Product.create({
      categoryId: main._id,
      subcategoryId: sub._id,
      name: 'Legacy Rice',
      unit: '1kg',
      photoUrl: 'https://example.com/p.jpg',
      mrp: 40
    });
    created.products.push(legacy._id);
    const toggled = await request(port, 'PATCH', `/api/products/${legacy._id}`, tokenFor(admin), {
      isActive: false
    });
    assert.equal(toggled.status, 200);
    const stored = await Product.findById(legacy._id).lean();
    assert.equal(stored.perishable, undefined);
    assert.equal(stored.returnEligible, undefined);
    assert.equal(stored.returnWindow, undefined);

    const snap = snapshotReturnPolicy(stored, new Date('2034-01-01T00:00:00.000Z'));
    assert.equal(snap.policySet, false);
    assert.equal(snap.returnEligible, undefined);
    assert.equal(snap.perishable, undefined);

    const setSnap = snapshotReturnPolicy(
      { perishable: true, returnEligible: true, returnWindow: '7d', returnPolicyLocked: true },
      new Date('2034-01-02T00:00:00.000Z')
    );
    assert.equal(setSnap.policySet, true);
    assert.equal(setSnap.returnEligible, false);
    assert.equal(setSnap.damageComplaintAllowed, true);
    assert.equal(setSnap.returnWindowHours, 0);

    const windowSnap = snapshotReturnPolicy({
      perishable: false,
      returnEligible: true,
      returnWindow: '24h',
      returnPolicyLocked: false
    });
    assert.equal(windowSnap.returnWindow, '24h');
    assert.equal(windowSnap.returnWindowHours, 24);

    const order = await Order.create({
      orderNumber: `ORD-RET-${Date.now()}`,
      storeId: new mongoose.Types.ObjectId(),
      customerName: 'Buyer',
      customerPhone: '9000000022',
      deliveryAddress: 'Home',
      items: [{
        productId: legacy._id,
        productName: 'Legacy Rice',
        unitSpec: '1kg',
        quantity: 1,
        unitPrice: 40,
        totalPrice: 40
      }],
      itemsTotal: 40,
      grandTotal: 40,
      otpCode: '2222'
    });
    created.orders.push(order._id);
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.items[0].returnPolicy, undefined);
  });
});
