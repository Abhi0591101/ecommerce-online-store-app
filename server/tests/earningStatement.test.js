/**
 * Recipient earning statements. Isolated DB: japto_inventory_test.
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
    const data = body === undefined ? '' : JSON.stringify(body);
      const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        agent: false,
        headers: {
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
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

describe('recipient earning statements', { concurrency: false }, () => {
  let server;
  let port;
  let User;
  let Store;
  let Order;
  let Franchise;
  let FinancialPosting;
  let EarningPayout;
  let EarningPayoutHold;
  let WalletLedger;
  const created = { users: [], stores: [], orders: [], franchises: [], postings: [], payoutKeys: [] };
  const stamp = `${Date.now()}`;
  let seq = 0;

  before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    User = require('../models/User');
    Store = require('../models/Store');
    Order = require('../models/Order');
    Franchise = require('../models/Franchise');
    FinancialPosting = require('../models/FinancialPosting');
    EarningPayout = require('../models/EarningPayout');
    EarningPayoutHold = require('../models/EarningPayoutHold');
    WalletLedger = require('../models/WalletLedger');
    await EarningPayout.syncIndexes();
    await EarningPayoutHold.syncIndexes();
    await FinancialPosting.syncIndexes();

    const app = express();
    app.use(express.json());
    app.use('/api/seller', require('../routes/sellerRoutes'));
    app.use('/api/delivery-boy', require('../routes/deliveryBoyRoutes'));
    app.use('/api/franchise', require('../routes/franchiseRoutes'));
    app.use('/api/admin', require('../routes/adminRoutes'));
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
    const payouts = await EarningPayout.find({
      $or: [
        { partyId: { $in: [...created.stores, ...created.users, ...created.franchises] } },
        { idempotencyKey: { $in: created.payoutKeys } }
      ]
    }).select('_id allocations');
    const postingIds = payouts.flatMap((row) => (row.allocations || []).map((slice) => slice.postingId)).filter(Boolean);
    await EarningPayoutHold.deleteMany({
      $or: [{ postingId: { $in: postingIds } }, { 'reserves.key': { $in: created.payoutKeys } }]
    });
    await EarningPayout.deleteMany({ _id: { $in: payouts.map((row) => row._id) } });
    await FinancialPosting.deleteMany({
      $or: [
        { idempotencyKey: { $in: created.postings } },
        { targetId: { $in: [...created.users, ...created.stores, ...created.franchises] } },
        { orderId: { $in: created.orders } }
      ]
    });
    await WalletLedger.deleteMany({ userId: { $in: created.users } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await Franchise.deleteMany({ _id: { $in: created.franchises } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  function phone() {
    seq += 1;
    return `7${stamp.slice(-8)}${String(seq).padStart(2, '0')}`;
  }

  async function user(role, extra = {}) {
    const row = await User.create({
      name: extra.name || `Stmt ${role} ${seq + 1}`,
      phone: phone(),
      role,
      walletBalance: extra.walletBalance || 0,
      pendingPayout: extra.pendingPayout || 0,
      paidPayout: extra.paidPayout || 0,
      todayEarnings: extra.todayEarnings || 0,
      franchiseId: extra.franchiseId
    });
    created.users.push(row._id);
    return row;
  }

  async function storeFor(owner) {
    const row = await Store.create({
      name: `Stmt Store ${seq + 1}`,
      ownerId: owner._id,
      phone: phone(),
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(row._id);
    return row;
  }

  async function order(store, extra = {}) {
    seq += 1;
    const row = await Order.create({
      orderNumber: `ORD-STMT-${stamp}-${seq}`,
      storeId: store._id,
      customerName: 'Buyer',
      customerPhone: '9000000091',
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
      deliveryFee: 0,
      platformFee: 10,
      sellerEarning: extra.sellerEarning ?? 80,
      franchiseCommission: extra.franchiseCommission ?? 0,
      grandTotal: 100,
      status: 'completed',
      otpCode: '4242',
      paymentMode: extra.paymentMode || 'ONLINE',
      paymentStatus: extra.paymentStatus || 'paid'
    });
    created.orders.push(row._id);
    return row;
  }

  async function posting(spec) {
    created.postings.push(spec.key);
    return FinancialPosting.create({
      idempotencyKey: spec.key,
      kind: spec.kind,
      orderId: spec.orderId,
      targetId: spec.targetId,
      amount: spec.amount,
      status: 'applied',
      appliedAt: new Date()
    });
  }

  async function createPayout(admin, body) {
    created.payoutKeys.push(body.idempotencyKey);
    return request(port, 'POST', '/api/admin/payouts', tokenFor(admin), body);
  }

  function ownOnly(body) {
    const text = JSON.stringify(body);
    assert.equal(text.includes('idempotencyKey'), false);
    assert.equal(text.includes('createdBy'), false);
    assert.equal(text.includes('outstanding'), false);
    assert.equal(text.includes('codCollected'), false);
    assert.equal(Object.hasOwn(body.data, 'outstanding'), false);
  }

  it('shows each role only its own balances and follows admin payout changes', async () => {
    const admin = await user('superadmin', { name: 'Stmt Admin' });
    const customer = await user('customer', { name: 'Stmt Customer', walletBalance: 9 });
    const seller = await user('store_owner', { name: 'Stmt Seller', walletBalance: 4 });
    const otherSeller = await user('store_owner', { name: 'Other Seller', walletBalance: 3 });
    const rider = await user('driver', { name: 'Stmt Rider', pendingPayout: 80, todayEarnings: 80, walletBalance: 2 });
    const otherRider = await user('driver', { name: 'Other Rider', pendingPayout: 5, walletBalance: 1 });
    const store = await storeFor(seller);
    const otherStore = await storeFor(otherSeller);
    const franchise = await Franchise.create({ name: 'Stmt Franchise', phone: phone(), city: 'Noida' });
    const otherFranchise = await Franchise.create({ name: 'Other Franchise', phone: phone(), city: 'Noida' });
    created.franchises.push(franchise._id, otherFranchise._id);
    const franchiseUser = await user('franchise', { name: 'Stmt Franchise User', franchiseId: franchise._id, walletBalance: 6 });
    const otherFranchiseUser = await user('franchise', {
      name: 'Other Franchise User',
      franchiseId: otherFranchise._id
    });

    const online = await order(store, { sellerEarning: 80, paymentMode: 'UPI', paymentStatus: 'paid' });
    const cod = await order(store, { sellerEarning: 20, paymentMode: 'COD', paymentStatus: 'pending' });
    await posting({
      key: `seller-settlement:stmt-${online._id}`,
      kind: 'seller_settlement',
      orderId: online._id,
      targetId: store._id,
      amount: 80
    });
    await posting({
      key: `seller-settlement:stmt-cod-${cod._id}`,
      kind: 'seller_settlement',
      orderId: cod._id,
      targetId: store._id,
      amount: 20
    });
    const riderOrder = await order(store, { paymentMode: 'CARD', paymentStatus: 'paid' });
    await posting({
      key: `rider-earning:stmt-${riderOrder._id}`,
      kind: 'rider_earning',
      orderId: riderOrder._id,
      targetId: rider._id,
      amount: 80
    });
    const franchiseOrder = await order(store, { franchiseCommission: 80, paymentMode: 'ONLINE', paymentStatus: 'paid' });
    await posting({
      key: `franchise-commission:stmt-${franchiseOrder._id}`,
      kind: 'franchise_commission',
      orderId: franchiseOrder._id,
      targetId: franchise._id,
      amount: 80
    });
    await posting({
      key: `seller-settlement:stmt-other-${otherStore._id}`,
      kind: 'seller_settlement',
      orderId: online._id,
      targetId: otherStore._id,
      amount: 15
    });

    const anon = await request(port, 'GET', '/api/seller/earnings');
    assert.equal(anon.status, 401);
    const asCustomer = await request(port, 'GET', '/api/seller/earnings', tokenFor(customer));
    assert.equal(asCustomer.status, 403);
    const asAdminSeller = await request(port, 'GET', `/api/seller/earnings?partyId=${store._id}`, tokenFor(admin));
    assert.equal(asAdminSeller.status, 403);
    const asRiderSeller = await request(port, 'GET', '/api/delivery-boy/earnings', tokenFor(seller));
    assert.equal(asRiderSeller.status, 403);
    const asSellerFranchise = await request(port, 'GET', '/api/franchise/earnings', tokenFor(seller));
    assert.equal(asSellerFranchise.status, 403);

    const sellerView = await request(
      port,
      'GET',
      `/api/seller/earnings?partyId=${otherStore._id}`,
      tokenFor(seller)
    );
    assert.equal(sellerView.status, 200);
    ownOnly(sellerView.body);
    assert.equal(sellerView.body.data.balance.partyId, String(store._id));
    assert.equal(sellerView.body.data.balance.earned, 100);
    assert.equal(sellerView.body.data.balance.held, 20);
    assert.equal(sellerView.body.data.balance.payable, 80);
    assert.equal(sellerView.body.data.balance.reserved, 0);
    assert.equal(sellerView.body.data.balance.paid, 0);
    const otherSellerView = await request(port, 'GET', '/api/seller/earnings', tokenFor(otherSeller));
    assert.equal(otherSellerView.body.data.balance.earned, 15);
    assert.equal(otherSellerView.body.data.balance.partyId, String(otherStore._id));

    const riderView = await request(port, 'GET', `/api/delivery-boy/earnings?partyId=${otherRider._id}`, tokenFor(rider));
    assert.equal(riderView.status, 200);
    ownOnly(riderView.body);
    assert.equal(riderView.body.data.balance.partyId, String(rider._id));
    assert.equal(riderView.body.data.balance.payable, 80);
    const otherRiderView = await request(port, 'GET', '/api/delivery-boy/earnings', tokenFor(otherRider));
    assert.equal(otherRiderView.body.data.balance.earned, 0);

    const franchiseView = await request(
      port,
      'GET',
      `/api/franchise/earnings?partyId=${otherFranchise._id}`,
      tokenFor(franchiseUser)
    );
    assert.equal(franchiseView.status, 200);
    ownOnly(franchiseView.body);
    assert.equal(franchiseView.body.data.balance.partyId, String(franchise._id));
    assert.equal(franchiseView.body.data.balance.payable, 80);
    const otherFranchiseView = await request(port, 'GET', '/api/franchise/earnings', tokenFor(otherFranchiseUser));
    assert.equal(otherFranchiseView.body.data.balance.earned, 0);

    async function follow(partyType, partyId, token, path) {
      const reserved = await createPayout(admin, {
        partyType,
        partyId: String(partyId),
        amount: 30,
        idempotencyKey: `stmt-${partyType}-30-${stamp}`
      });
      assert.equal(reserved.status, 201);
      const afterReserve = await request(port, 'GET', path, token);
      assert.equal(afterReserve.body.data.balance.reserved, 30);
      assert.equal(afterReserve.body.data.balance.payable, partyType === 'seller' ? 50 : 50);
      assert.equal(afterReserve.body.data.balance.paid, 0);
      const flagged = await request(
        port,
        'POST',
        `/api/admin/payouts/${reserved.body.data.payout.id}/reconcile`,
        tokenFor(admin)
      );
      assert.equal(flagged.status, 200);
      const uncertain = await request(port, 'GET', path, token);
      assert.equal(uncertain.body.data.payouts[0].status, 'uncertain');
      assert.equal(uncertain.body.data.payouts[0].paymentReference, '');
      ownOnly(uncertain.body);
      const confirmed = await request(
        port,
        'POST',
        `/api/admin/payouts/${reserved.body.data.payout.id}/confirm`,
        tokenFor(admin),
        { paymentReference: `STMT-${partyType}-${stamp}` }
      );
      assert.equal(confirmed.status, 200);
      const afterPay = await request(port, 'GET', path, token);
      assert.equal(afterPay.body.data.balance.paid, 30);
      assert.equal(afterPay.body.data.balance.reserved, 0);
      assert.equal(afterPay.body.data.payouts[0].status, 'confirmed');
      assert.equal(afterPay.body.data.payouts[0].paymentReference, `STMT-${partyType}-${stamp}`);
      assert.ok(afterPay.body.data.payouts[0].confirmedAt);
      const rest = await createPayout(admin, {
        partyType,
        partyId: String(partyId),
        amount: 50,
        idempotencyKey: `stmt-${partyType}-50-${stamp}`
      });
      assert.equal(rest.status, 201);
      const cancelled = await request(
        port,
        'POST',
        `/api/admin/payouts/${rest.body.data.payout.id}/cancel`,
        tokenFor(admin)
      );
      assert.equal(cancelled.status, 200);
      const afterCancel = await request(port, 'GET', path, token);
      assert.equal(afterCancel.body.data.balance.payable, 50);
      assert.equal(afterCancel.body.data.balance.reserved, 0);
      assert.equal(afterCancel.body.data.balance.paid, 30);
      assert.equal(afterCancel.body.data.payouts[0].status, 'cancelled');
      return afterCancel.body.data.balance;
    }

    const sellerBalance = await follow('seller', store._id, tokenFor(seller), '/api/seller/earnings');
    assert.equal(sellerBalance.held, 20);
    assert.equal(sellerBalance.earned, 100);
    const riderBalance = await follow('rider', rider._id, tokenFor(rider), '/api/delivery-boy/earnings');
    assert.equal(riderBalance.earned, 80);
    assert.equal(riderBalance.held, 0);
    const franchiseBalance = await follow(
      'franchise',
      franchise._id,
      tokenFor(franchiseUser),
      '/api/franchise/earnings'
    );
    assert.equal(franchiseBalance.earned, 80);
    assert.equal(franchiseBalance.paid, 30);

    const sellerUser = await User.findById(seller._id);
    assert.equal(sellerUser.walletBalance, 4);
    const riderUser = await User.findById(rider._id);
    assert.equal(riderUser.walletBalance, 2);
    assert.equal(riderUser.pendingPayout, 50);
    assert.equal(riderUser.paidPayout, 30);
    assert.equal(riderUser.todayEarnings, 80);
    const franchiseSaved = await User.findById(franchiseUser._id);
    assert.equal(franchiseSaved.walletBalance, 6);
    const customerSaved = await User.findById(customer._id);
    assert.equal(customerSaved.walletBalance, 9);
    assert.equal(await WalletLedger.countDocuments({ userId: { $in: created.users } }), 0);
    const fresh = await Order.findById(online._id);
    assert.equal(fresh.sellerEarning, 80);
    assert.equal(fresh.platformFee, 10);
  });
});
