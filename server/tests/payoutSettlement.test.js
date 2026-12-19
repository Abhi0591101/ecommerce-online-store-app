/**
 * Admin earning payouts. Isolated DB: japto_inventory_test.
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

describe('earning payouts', { concurrency: false }, () => {
  let server;
  let port;
  let User;
  let Store;
  let Order;
  let Franchise;
  let FinancialPosting;
  let WalletLedger;
  let CodDeposit;
  let EarningPayout;
  let EarningPayoutHold;
  let recoverPayouts;
  let collectorCodBalance;
  const created = {
    users: [],
    stores: [],
    orders: [],
    franchises: [],
    postings: [],
    payoutKeys: []
  };
  const stamp = `${Date.now()}`;
  let seq = 0;

  before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    User = require('../models/User');
    Store = require('../models/Store');
    Order = require('../models/Order');
    Franchise = require('../models/Franchise');
    FinancialPosting = require('../models/FinancialPosting');
    WalletLedger = require('../models/WalletLedger');
    CodDeposit = require('../models/CodDeposit');
    EarningPayout = require('../models/EarningPayout');
    EarningPayoutHold = require('../models/EarningPayoutHold');
    ({ recoverPayouts } = require('../utils/payoutSettlement'));
    ({ collectorCodBalance } = require('../utils/codRemittance'));
    await EarningPayout.syncIndexes();
    await EarningPayoutHold.syncIndexes();
    await FinancialPosting.syncIndexes();

    const app = express();
    app.use(express.json());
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
      $or: [{ partyId: { $in: [...created.stores, ...created.users, ...created.franchises] } }, { idempotencyKey: { $in: created.payoutKeys } }]
    }).select('_id allocations');
    const postingIds = payouts.flatMap((row) => (row.allocations || []).map((slice) => slice.postingId));
    await EarningPayoutHold.deleteMany({
      $or: [{ postingId: { $in: postingIds } }, { 'reserves.key': { $in: created.payoutKeys } }]
    });
    await EarningPayout.deleteMany({ _id: { $in: payouts.map((row) => row._id) } });
    await CodDeposit.deleteMany({ collectorId: { $in: created.users } });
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
      name: extra.name || `Pay ${role} ${seq + 1}`,
      phone: phone(),
      role,
      walletBalance: extra.walletBalance || 0,
      pendingPayout: extra.pendingPayout || 0,
      paidPayout: extra.paidPayout || 0,
      todayEarnings: extra.todayEarnings || 0,
      monthEarnings: extra.monthEarnings || 0,
      codCollected: extra.codCollected || 0
    });
    created.users.push(row._id);
    return row;
  }

  async function storeFor(owner) {
    const row = await Store.create({
      name: `Pay Store ${seq + 1}`,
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
      orderNumber: `ORD-PAY-${stamp}-${seq}`,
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
      itemsTotal: extra.itemsTotal ?? 100,
      deliveryFee: extra.deliveryFee ?? 0,
      platformFee: extra.platformFee ?? 10,
      sellerEarning: extra.sellerEarning ?? 90,
      franchiseCommission: extra.franchiseCommission ?? 0,
      grandTotal: extra.grandTotal ?? 100,
      status: extra.status || 'completed',
      otpCode: '4242',
      paymentMode: extra.paymentMode || 'ONLINE',
      paymentStatus: extra.paymentStatus || 'paid',
      ...extra.fields
    });
    created.orders.push(row._id);
    return row;
  }

  async function posting(spec) {
    const key = spec.key;
    created.postings.push(key);
    return FinancialPosting.create({
      idempotencyKey: key,
      kind: spec.kind,
      orderId: spec.orderId,
      targetId: spec.targetId,
      amount: spec.amount,
      status: spec.status || 'applied',
      appliedAt: spec.appliedAt || new Date(),
      meta: { orderNumber: spec.orderNumber || '' }
    });
  }

  async function createPayout(admin, body) {
    created.payoutKeys.push(body.idempotencyKey);
    return request(port, 'POST', '/api/admin/payouts', tokenFor(admin), body);
  }

  function sumBuckets(balance) {
    return Math.round((balance.held + balance.payable + balance.reserved + balance.paid) * 100);
  }

  it('rejects unauthorized payouts and blocks franchise payment bypass', async () => {
    const admin = await user('superadmin', { name: 'Pay Admin' });
    const seller = await user('store_owner', { name: 'Pay Seller', walletBalance: 15 });
    const rider = await user('driver', { name: 'Pay Rider', walletBalance: 8, pendingPayout: 20 });
    const store = await storeFor(seller);
    const franchise = await Franchise.create({
      name: 'Pay Franchise',
      phone: phone(),
      city: 'Noida',
      commissionLedger: [
        {
          amount: 12,
          note: 'Delivery commission',
          weekOf: '2026-12-11',
          status: 'pending',
          orderId: new mongoose.Types.ObjectId(),
          orderNumber: 'OLD'
        }
      ],
      paymentHistory: [{ amount: 5, note: 'Fee', status: 'paid' }]
    });
    created.franchises.push(franchise._id);
    const beforeLedger = (await Franchise.findById(franchise._id)).commissionLedger.length;
    const beforeHistory = (await Franchise.findById(franchise._id)).paymentHistory.length;

    const anon = await request(port, 'POST', '/api/admin/payouts', null, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 10,
      idempotencyKey: `pay-anon-${stamp}`
    });
    assert.equal(anon.status, 401);
    const asRider = await request(port, 'POST', '/api/admin/payouts', tokenFor(rider), {
      partyType: 'rider',
      partyId: String(rider._id),
      amount: 10,
      idempotencyKey: `pay-rider-deny-${stamp}`
    });
    assert.equal(asRider.status, 403);
    const bypass = await request(port, 'POST', `/api/admin/franchises/${franchise._id}/payments`, tokenFor(admin), {
      amount: 99,
      note: 'bypass',
      status: 'paid',
      asCommission: true
    });
    assert.equal(bypass.status, 409);
    const savedFranchise = await Franchise.findById(franchise._id);
    assert.equal(savedFranchise.commissionLedger.length, beforeLedger);
    assert.equal(savedFranchise.commissionLedger[0].amount, 12);
    assert.equal(savedFranchise.commissionLedger[0].status, 'pending');
    assert.equal(savedFranchise.paymentHistory.length, beforeHistory);

    const online = await order(store, { sellerEarning: 90, platformFee: 10, paymentMode: 'ONLINE', paymentStatus: 'paid' });
    await posting({
      key: `seller-settlement:${online._id}`,
      kind: 'seller_settlement',
      orderId: online._id,
      targetId: store._id,
      amount: 90
    });
    const pendingRow = await order(store, { sellerEarning: 40, paymentStatus: 'pending' });
    await posting({
      key: `seller-settlement:pending-${pendingRow._id}`,
      kind: 'seller_settlement',
      orderId: pendingRow._id,
      targetId: store._id,
      amount: 40,
      status: 'pending'
    });
    const listed = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=seller&partyId=${store._id}`,
      tokenFor(admin)
    );
    assert.equal(listed.status, 200);
    assert.equal(listed.body.data.balance.earned, 90);
    assert.equal(listed.body.data.balance.payable, 90);
    assert.equal(listed.body.data.balance.held, 0);
    assert.equal(sumBuckets(listed.body.data.balance), 9000);

    const badAmount = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 10.015,
      idempotencyKey: `pay-decimal-${stamp}`
    });
    assert.equal(badAmount.status, 400);
    const tooMuch = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 90.01,
      idempotencyKey: `pay-too-much-${stamp}`
    });
    assert.equal(tooMuch.status, 409);

    const first = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 40,
      idempotencyKey: `pay-seller-40-${stamp}`
    });
    assert.equal(first.status, 201);
    assert.equal(first.body.data.balance.payable, 50);
    assert.equal(first.body.data.balance.reserved, 40);
    assert.equal(first.body.data.balance.paid, 0);
    const again = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 40,
      idempotencyKey: `pay-seller-40-${stamp}`
    });
    assert.equal(again.status, 200);
    assert.equal(again.body.already, true);
    assert.equal(again.body.data.payout.id, first.body.data.payout.id);
    const changed = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 30,
      idempotencyKey: `pay-seller-40-${stamp}`
    });
    assert.equal(changed.status, 409);
    const overlap = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 60,
      idempotencyKey: `pay-seller-overlap-${stamp}`
    });
    assert.equal(overlap.status, 409);
    const deniedConfirm = await request(
      port,
      'POST',
      `/api/admin/payouts/${first.body.data.payout.id}/confirm`,
      tokenFor(seller),
      { paymentReference: 'SELLER-SHOULD-NOT' }
    );
    assert.equal(deniedConfirm.status, 403);
    assert.equal((await EarningPayout.findById(first.body.data.payout.id)).status, 'pending');

    const rest = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 50,
      idempotencyKey: `pay-seller-50-${stamp}`
    });
    assert.equal(rest.status, 201);
    const confirm = await request(
      port,
      'POST',
      `/api/admin/payouts/${first.body.data.payout.id}/confirm`,
      tokenFor(admin),
      { paymentReference: `SELLER-${stamp}` }
    );
    assert.equal(confirm.status, 200);
    assert.equal(confirm.body.data.balance.paid, 40);
    assert.equal(confirm.body.data.balance.reserved, 50);
    assert.equal(confirm.body.data.balance.payable, 0);
    const retry = await request(
      port,
      'POST',
      `/api/admin/payouts/${first.body.data.payout.id}/confirm`,
      tokenFor(admin),
      { paymentReference: `SELLER-${stamp}` }
    );
    assert.equal(retry.status, 200);
    assert.equal(retry.body.already, true);
    const otherRef = await request(
      port,
      'POST',
      `/api/admin/payouts/${first.body.data.payout.id}/confirm`,
      tokenFor(admin),
      { paymentReference: `OTHER-${stamp}` }
    );
    assert.equal(otherRef.status, 409);
    const sameRef = await request(
      port,
      'POST',
      `/api/admin/payouts/${rest.body.data.payout.id}/confirm`,
      tokenFor(admin),
      { paymentReference: `SELLER-${stamp}` }
    );
    assert.equal(sameRef.status, 409);
    assert.equal((await EarningPayout.findById(rest.body.data.payout.id)).status, 'pending');

    const cancelled = await request(
      port,
      'POST',
      `/api/admin/payouts/${rest.body.data.payout.id}/cancel`,
      tokenFor(admin)
    );
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.data.balance.reserved, 0);
    assert.equal(cancelled.body.data.balance.payable, 50);
    assert.equal(cancelled.body.data.balance.paid, 40);
    const confirmCancelled = await request(
      port,
      'POST',
      `/api/admin/payouts/${rest.body.data.payout.id}/confirm`,
      tokenFor(admin),
      { paymentReference: `AFTER-CANCEL-${stamp}` }
    );
    assert.equal(confirmCancelled.status, 409);

    const owner = await User.findById(seller._id);
    assert.equal(owner.walletBalance, 15);
    assert.equal(owner.pendingPayout, 0);
    assert.equal(owner.paidPayout, 0);
    const freshOrder = await Order.findById(online._id);
    assert.equal(freshOrder.sellerEarning, 90);
    assert.equal(freshOrder.platformFee, 10);
    assert.equal(await WalletLedger.countDocuments({ userId: { $in: created.users } }), 0);
    assert.equal(sumBuckets(cancelled.body.data.balance), 9000);
  });

  it('holds COD earnings until that order cash is fully reconciled', async () => {
    const admin = await user('superadmin', { name: 'COD Pay Admin' });
    const seller = await user('store_owner', { name: 'COD Pay Seller', walletBalance: 4, codCollected: 80 });
    const rider = await user('driver', {
      name: 'COD Pay Rider',
      walletBalance: 6,
      pendingPayout: 30,
      todayEarnings: 30,
      codCollected: 100
    });
    const customer = await user('customer', { name: 'COD Pay Customer', walletBalance: 3 });
    const store = await storeFor(seller);
    const online = await order(store, {
      sellerEarning: 40,
      platformFee: 4,
      paymentMode: 'UPI',
      paymentStatus: 'paid',
      grandTotal: 44
    });
    const japto = await order(store, {
      sellerEarning: 70,
      platformFee: 10,
      deliveryFee: 20,
      paymentMode: 'COD',
      paymentStatus: 'paid',
      grandTotal: 100,
      fields: { deliveryMethod: 'japto' }
    });
    const manual = await order(store, {
      sellerEarning: 55,
      platformFee: 5,
      deliveryFee: 20,
      paymentMode: 'COD',
      paymentStatus: 'pending',
      grandTotal: 80,
      fields: { deliveryMethod: 'seller_own' }
    });
    await posting({
      key: `seller-settlement:${online._id}`,
      kind: 'seller_settlement',
      orderId: online._id,
      targetId: store._id,
      amount: 40,
      appliedAt: new Date('2026-12-01T00:00:00Z')
    });
    await posting({
      key: `seller-settlement:${japto._id}`,
      kind: 'seller_settlement',
      orderId: japto._id,
      targetId: store._id,
      amount: 70,
      appliedAt: new Date('2026-12-02T00:00:00Z')
    });
    await posting({
      key: `seller-settlement:${manual._id}`,
      kind: 'seller_settlement',
      orderId: manual._id,
      targetId: store._id,
      amount: 55,
      appliedAt: new Date('2026-12-03T00:00:00Z')
    });
    await posting({
      key: `rider-earning:${japto._id}`,
      kind: 'rider_earning',
      orderId: japto._id,
      targetId: rider._id,
      amount: 30,
      appliedAt: new Date('2026-12-02T00:00:00Z')
    });
    await posting({
      key: `cod-collection:${japto._id}`,
      kind: 'cod_collection',
      orderId: japto._id,
      targetId: rider._id,
      amount: 100,
      appliedAt: new Date('2026-12-02T00:00:00Z')
    });
    await posting({
      key: `cod-collection:${manual._id}`,
      kind: 'cod_collection',
      orderId: manual._id,
      targetId: seller._id,
      amount: 80,
      appliedAt: new Date('2026-12-03T00:00:00Z')
    });
    const older = await order(store, {
      sellerEarning: 10,
      paymentMode: 'COD',
      paymentStatus: 'paid',
      grandTotal: 60,
      fields: { deliveryMethod: 'japto' }
    });
    await posting({
      key: `seller-settlement:${older._id}`,
      kind: 'seller_settlement',
      orderId: older._id,
      targetId: store._id,
      amount: 10,
      appliedAt: new Date('2026-12-01T12:00:00Z')
    });
    await posting({
      key: `cod-collection:${older._id}`,
      kind: 'cod_collection',
      orderId: older._id,
      targetId: rider._id,
      amount: 60,
      appliedAt: new Date('2026-12-01T12:00:00Z')
    });

    const before = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=seller&partyId=${store._id}`,
      tokenFor(admin)
    );
    assert.equal(before.body.data.balance.earned, 175);
    assert.equal(before.body.data.balance.payable, 40);
    assert.equal(before.body.data.balance.held, 135);
    const riderBefore = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=rider&partyId=${rider._id}`,
      tokenFor(admin)
    );
    assert.equal(riderBefore.body.data.balance.earned, 30);
    assert.equal(riderBefore.body.data.balance.payable, 0);
    assert.equal(riderBefore.body.data.balance.held, 30);

    const partial = await CodDeposit.create({
      idempotencyKey: `cod-partial-${stamp}`,
      collectorId: rider._id,
      amount: 60,
      reference: 'partial',
      status: 'verified',
      decidedAt: new Date()
    });
    const afterPartial = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=seller&partyId=${store._id}`,
      tokenFor(admin)
    );
    assert.equal(afterPartial.body.data.balance.payable, 50);
    assert.equal(afterPartial.body.data.balance.held, 125);
    const riderStillHeld = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=rider&partyId=${rider._id}`,
      tokenFor(admin)
    );
    assert.equal(riderStillHeld.body.data.balance.payable, 0);

    partial.amount = 160;
    await partial.save();
    const riderCash = await collectorCodBalance(rider._id);
    assert.equal(riderCash.outstanding, 0);
    const afterRider = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=seller&partyId=${store._id}`,
      tokenFor(admin)
    );
    assert.equal(afterRider.body.data.balance.payable, 120);
    assert.equal(afterRider.body.data.balance.held, 55);
    const riderPayable = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=rider&partyId=${rider._id}`,
      tokenFor(admin)
    );
    assert.equal(riderPayable.body.data.balance.payable, 30);

    const blocked = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 175,
      idempotencyKey: `pay-cod-all-${stamp}`
    });
    assert.equal(blocked.status, 409);
    await CodDeposit.create({
      idempotencyKey: `cod-seller-${stamp}`,
      collectorId: seller._id,
      amount: 80,
      reference: 'seller-cash',
      status: 'verified',
      decidedAt: new Date()
    });
    const open = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=seller&partyId=${store._id}`,
      tokenFor(admin)
    );
    assert.equal(open.body.data.balance.payable, 175);
    assert.equal(open.body.data.balance.held, 0);

    const cashBefore = await collectorCodBalance(rider._id);
    const paid = await createPayout(admin, {
      partyType: 'rider',
      partyId: String(rider._id),
      amount: 30,
      idempotencyKey: `pay-rider-cod-${stamp}`
    });
    assert.equal(paid.status, 201);
    const confirmed = await request(
      port,
      'POST',
      `/api/admin/payouts/${paid.body.data.payout.id}/confirm`,
      tokenFor(admin),
      { paymentReference: `RIDER-${stamp}` }
    );
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.data.balance.paid, 30);
    assert.equal(confirmed.body.data.balance.payable, 0);
    const riderRow = await User.findById(rider._id);
    assert.equal(riderRow.pendingPayout, 0);
    assert.equal(riderRow.paidPayout, 30);
    assert.equal(riderRow.todayEarnings, 30);
    assert.equal(riderRow.walletBalance, 6);
    assert.equal(riderRow.codCollected, 100);
    assert.equal(riderRow.payoutHistory.length, 1);
    const cashAfter = await collectorCodBalance(rider._id);
    assert.equal(cashAfter.outstanding, cashBefore.outstanding);
    assert.equal(cashAfter.collected, cashBefore.collected);
    assert.equal((await User.findById(customer._id)).walletBalance, 3);
    assert.equal((await User.findById(seller._id)).walletBalance, 4);
    assert.equal((await Order.findById(japto._id)).sellerEarning, 70);
    assert.equal(await WalletLedger.countDocuments({ userId: customer._id }), 0);
  });

  it('pays franchise commission once and keeps a partial ledger pending', async () => {
    const admin = await user('superadmin', { name: 'Franchise Pay Admin' });
    const seller = await user('store_owner');
    const store = await storeFor(seller);
    const sale = await order(store, {
      paymentMode: 'ONLINE',
      paymentStatus: 'paid',
      franchiseCommission: 10,
      sellerEarning: 80
    });
    const franchise = await Franchise.create({
      name: 'Ledger Franchise',
      phone: phone(),
      city: 'Noida',
      commissionLedger: [
        {
          amount: 10,
          note: 'Delivery commission',
          weekOf: '2026-12-11',
          status: 'pending',
          orderId: sale._id,
          orderNumber: sale.orderNumber
        }
      ]
    });
    created.franchises.push(franchise._id);
    await posting({
      key: `franchise-commission:${sale._id}`,
      kind: 'franchise_commission',
      orderId: sale._id,
      targetId: franchise._id,
      amount: 10
    });
    const part = await createPayout(admin, {
      partyType: 'franchise',
      partyId: String(franchise._id),
      amount: 4,
      idempotencyKey: `pay-fr-4-${stamp}`
    });
    assert.equal(part.status, 201);
    const confirmed = await request(
      port,
      'POST',
      `/api/admin/payouts/${part.body.data.payout.id}/confirm`,
      tokenFor(admin),
      { paymentReference: `FR-PART-${stamp}` }
    );
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.data.balance.paid, 4);
    assert.equal(confirmed.body.data.balance.payable, 6);
    let ledger = await Franchise.findById(franchise._id);
    assert.equal(ledger.commissionLedger[0].status, 'pending');
    assert.equal(ledger.commissionLedger[0].amount, 10);
    const rest = await createPayout(admin, {
      partyType: 'franchise',
      partyId: String(franchise._id),
      amount: 6,
      idempotencyKey: `pay-fr-6-${stamp}`
    });
    assert.equal(rest.status, 201);
    const done = await request(
      port,
      'POST',
      `/api/admin/payouts/${rest.body.data.payout.id}/confirm`,
      tokenFor(admin),
      { paymentReference: `FR-REST-${stamp}` }
    );
    assert.equal(done.status, 200);
    assert.equal(done.body.data.balance.paid, 10);
    assert.equal(done.body.data.balance.payable, 0);
    ledger = await Franchise.findById(franchise._id);
    assert.equal(ledger.commissionLedger.length, 1);
    assert.equal(ledger.commissionLedger[0].status, 'paid');
    assert.equal(ledger.commissionLedger[0].amount, 10);
    assert.equal((await Order.findById(sale._id)).franchiseCommission, 10);
  });

  it('lets one full payout win under concurrency and confirms it once', async () => {
    const admin = await user('superadmin', { name: 'Race Pay Admin' });
    const rider = await user('driver', {
      name: 'Race Pay Rider',
      pendingPayout: 45,
      todayEarnings: 45,
      paidPayout: 0,
      walletBalance: 2
    });
    const seller = await user('store_owner');
    const store = await storeFor(seller);
    const sale = await order(store, { paymentMode: 'CARD', paymentStatus: 'paid' });
    await posting({
      key: `rider-earning:race-${sale._id}`,
      kind: 'rider_earning',
      orderId: sale._id,
      targetId: rider._id,
      amount: 45
    });
    const keys = Array.from({ length: 8 }, (_, index) => `pay-race-${stamp}-${index}`);
    const results = await Promise.all(
      keys.map((idempotencyKey) =>
        createPayout(admin, {
          partyType: 'rider',
          partyId: String(rider._id),
          amount: 45,
          idempotencyKey
        })
      )
    );
    const won = results.filter((row) => row.status === 201);
    const lost = results.filter((row) => row.status === 409);
    assert.equal(won.length, 1);
    assert.equal(lost.length, 7);
    assert.equal(await EarningPayout.countDocuments({ idempotencyKey: { $in: keys }, status: 'pending' }), 1);
    const same = await Promise.all(
      Array.from({ length: 8 }, () =>
        createPayout(admin, {
          partyType: 'rider',
          partyId: String(rider._id),
          amount: 45,
          idempotencyKey: won[0].body.data.payout.idempotencyKey
        })
      )
    );
    assert.ok(same.every((row) => row.status === 200 && row.body.already === true));
    assert.equal(await EarningPayout.countDocuments({ idempotencyKey: won[0].body.data.payout.idempotencyKey }), 1);

    const confirms = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(port, 'POST', `/api/admin/payouts/${won[0].body.data.payout.id}/confirm`, tokenFor(admin), {
          paymentReference: `RACE-${stamp}`
        })
      )
    );
    assert.ok(confirms.every((row) => row.status === 200));
    assert.equal(confirms.filter((row) => row.body.already === false).length, 1);
    const paid = await User.findById(rider._id);
    assert.equal(paid.pendingPayout, 0);
    assert.equal(paid.paidPayout, 45);
    assert.equal(paid.todayEarnings, 45);
    assert.equal(paid.walletBalance, 2);
    assert.equal(paid.payoutHistory.length, 1);
    assert.equal(paid.payoutApplyKeys.length, 1);
    const hold = await EarningPayoutHold.findOne({ postingId: won[0].body.data.payout.allocations[0].postingId });
    assert.equal(hold.paidPaise, 4500);
    assert.equal(hold.reserves.length, 0);
  });

  it('recovers a reserving payout, an orphan reserve, and a confirmed payout', async () => {
    const admin = await user('superadmin', { name: 'Crash Pay Admin' });
    const rider = await user('driver', {
      name: 'Crash Pay Rider',
      pendingPayout: 25,
      todayEarnings: 25,
      walletBalance: 1
    });
    const seller = await user('store_owner', { walletBalance: 9 });
    const store = await storeFor(seller);
    const sale = await order(store, { paymentMode: 'ONLINE', paymentStatus: 'paid', sellerEarning: 20 });
    const riderPosting = await posting({
      key: `rider-earning:crash-${sale._id}`,
      kind: 'rider_earning',
      orderId: sale._id,
      targetId: rider._id,
      amount: 25
    });
    const sellerPosting = await posting({
      key: `seller-settlement:crash-${sale._id}`,
      kind: 'seller_settlement',
      orderId: sale._id,
      targetId: store._id,
      amount: 20
    });
    const reservingKey = `pay-crash-reserve-${stamp}`;
    created.payoutKeys.push(reservingKey);
    await EarningPayout.create({
      idempotencyKey: reservingKey,
      partyType: 'seller',
      partyId: store._id,
      amount: 20,
      allocations: [{ postingId: sellerPosting._id, orderId: sale._id, paise: 2000 }],
      status: 'reserving',
      createdBy: admin._id
    });
    const orphanKey = `pay-crash-orphan-${stamp}`;
    created.payoutKeys.push(orphanKey);
    await EarningPayoutHold.create({
      postingId: riderPosting._id,
      paidPaise: 0,
      reserves: [{ key: orphanKey, paise: 500, at: new Date() }]
    });
    await recoverPayouts();
    const recovered = await EarningPayout.findOne({ idempotencyKey: reservingKey });
    assert.equal(recovered.status, 'pending');
    const sellerHold = await EarningPayoutHold.findOne({ postingId: sellerPosting._id });
    assert.equal(sellerHold.reserves.length, 1);
    assert.equal(sellerHold.reserves[0].key, reservingKey);
    assert.equal(sellerHold.paidPaise, 0);
    const listed = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=seller&partyId=${store._id}`,
      tokenFor(admin)
    );
    assert.equal(listed.body.data.balance.reserved, 20);
    assert.equal(listed.body.data.balance.payable, 0);

    const pending = await createPayout(admin, {
      partyType: 'rider',
      partyId: String(rider._id),
      amount: 25,
      idempotencyKey: `pay-crash-rider-${stamp}`
    });
    assert.equal(pending.status, 201);
    await EarningPayout.updateOne(
      { _id: pending.body.data.payout.id },
      {
        $set: {
          status: 'confirmed',
          paymentReference: `CRASH-${stamp}`,
          confirmedAt: new Date(),
          confirmedBy: admin._id,
          balanceApplied: false
        }
      }
    );
    await recoverPayouts();
    await recoverPayouts();
    const riderHold = await EarningPayoutHold.findOne({ postingId: riderPosting._id });
    assert.equal(riderHold.paidPaise, 2500);
    assert.equal(riderHold.reserves.length, 0);
    const riderRow = await User.findById(rider._id);
    assert.equal(riderRow.pendingPayout, 0);
    assert.equal(riderRow.paidPayout, 25);
    assert.equal(riderRow.todayEarnings, 25);
    assert.equal(riderRow.walletBalance, 1);
    assert.equal(riderRow.payoutHistory.length, 1);
    const payout = await EarningPayout.findById(pending.body.data.payout.id);
    assert.equal(payout.balanceApplied, true);
    assert.equal((await User.findById(seller._id)).walletBalance, 9);
    assert.equal(await WalletLedger.countDocuments({ userId: { $in: [rider._id, seller._id] } }), 0);
  });

  it('flags an uncertain payout and blocks another payment until it is confirmed', async () => {
    const admin = await user('superadmin', { name: 'Reconcile Admin' });
    const seller = await user('store_owner', { name: 'Reconcile Seller' });
    const store = await storeFor(seller);
    const online = await order(store, {
      sellerEarning: 80,
      platformFee: 8,
      paymentMode: 'ONLINE',
      paymentStatus: 'paid'
    });
    await posting({
      key: `seller-settlement:recon-${online._id}`,
      kind: 'seller_settlement',
      orderId: online._id,
      targetId: store._id,
      amount: 80
    });
    const first = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 30,
      idempotencyKey: `pay-recon-${stamp}`
    });
    assert.equal(first.status, 201);
    assert.equal(first.body.data.payout.createdByName, 'Reconcile Admin');
    const id = first.body.data.payout.id;
    const flagged = await request(port, 'POST', `/api/admin/payouts/${id}/reconcile`, tokenFor(admin));
    assert.equal(flagged.status, 200);
    assert.equal(flagged.body.already, false);
    assert.equal(flagged.body.data.payout.reconciliationRequired, true);
    assert.equal(flagged.body.data.payout.reconciliationFlaggedByName, 'Reconcile Admin');
    assert.equal(flagged.body.data.balance.reserved, 30);
    assert.equal(flagged.body.data.balance.payable, 50);
    const againFlag = await request(port, 'POST', `/api/admin/payouts/${id}/reconcile`, tokenFor(admin));
    assert.equal(againFlag.status, 200);
    assert.equal(againFlag.body.already, true);
    const sameKey = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 30,
      idempotencyKey: `pay-recon-${stamp}`
    });
    assert.equal(sameKey.status, 200);
    assert.equal(sameKey.body.already, true);
    const another = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 50,
      idempotencyKey: `pay-recon-next-${stamp}`
    });
    assert.equal(another.status, 409);
    const cancel = await request(port, 'POST', `/api/admin/payouts/${id}/cancel`, tokenFor(admin));
    assert.equal(cancel.status, 409);
    assert.equal((await EarningPayout.findById(id)).status, 'pending');
    const denied = await request(port, 'POST', `/api/admin/payouts/${id}/reconcile`, tokenFor(seller));
    assert.equal(denied.status, 403);
    const confirmed = await request(port, 'POST', `/api/admin/payouts/${id}/confirm`, tokenFor(admin), {
      paymentReference: `RECON-${stamp}`
    });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.data.balance.paid, 30);
    assert.equal(confirmed.body.data.balance.payable, 50);
    const retry = await request(port, 'POST', `/api/admin/payouts/${id}/confirm`, tokenFor(admin), {
      paymentReference: `RECON-${stamp}`
    });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.already, true);
    const other = await request(port, 'POST', `/api/admin/payouts/${id}/confirm`, tokenFor(admin), {
      paymentReference: `RECON-OTHER-${stamp}`
    });
    assert.equal(other.status, 409);
    const rest = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 50,
      idempotencyKey: `pay-recon-rest-${stamp}`
    });
    assert.equal(rest.status, 201);
    assert.equal(rest.body.data.balance.reserved, 50);
    assert.equal(rest.body.data.balance.paid, 30);
    const listed = await request(
      port,
      'GET',
      `/api/admin/payouts?partyType=seller&partyId=${store._id}`,
      tokenFor(admin)
    );
    const row = listed.body.data.payouts.find((item) => item.id === id);
    assert.equal(row.confirmedByName, 'Reconcile Admin');
    assert.ok(row.confirmedAt);
    assert.equal(row.reconciliationRequired, true);
    assert.equal(sumBuckets(listed.body.data.balance), 8000);
  });

  it('closes an uncertain payout as not sent only with evidence and restores the reserve', async () => {
    const admin = await user('superadmin', { name: 'Not Sent Admin' });
    const seller = await user('store_owner', { name: 'Not Sent Seller', walletBalance: 7 });
    const store = await storeFor(seller);
    const online = await order(store, {
      sellerEarning: 40,
      platformFee: 4,
      paymentMode: 'ONLINE',
      paymentStatus: 'paid'
    });
    await posting({
      key: `seller-settlement:notsent-${online._id}`,
      kind: 'seller_settlement',
      orderId: online._id,
      targetId: store._id,
      amount: 40
    });
    const createdRow = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 40,
      idempotencyKey: `pay-notsent-${stamp}`
    });
    assert.equal(createdRow.status, 201);
    const id = createdRow.body.data.payout.id;
    const plainCancel = await request(port, 'POST', `/api/admin/payouts/${id}/not-sent`, tokenFor(admin), {
      evidence: 'bank slip missing'
    });
    assert.equal(plainCancel.status, 409);
    const flagged = await request(port, 'POST', `/api/admin/payouts/${id}/reconcile`, tokenFor(admin));
    assert.equal(flagged.status, 200);
    const shortNote = await request(port, 'POST', `/api/admin/payouts/${id}/not-sent`, tokenFor(admin), {
      evidence: 'no slip'
    });
    assert.equal(shortNote.status, 400);
    const denied = await request(port, 'POST', `/api/admin/payouts/${id}/not-sent`, tokenFor(seller), {
      evidence: 'bank statement shows no debit'
    });
    assert.equal(denied.status, 403);
    const closed = await request(port, 'POST', `/api/admin/payouts/${id}/not-sent`, tokenFor(admin), {
      evidence: 'bank statement shows no debit'
    });
    assert.equal(closed.status, 200);
    assert.equal(closed.body.data.payout.status, 'cancelled');
    assert.equal(closed.body.data.payout.reconciliationEvidence, 'bank statement shows no debit');
    assert.equal(closed.body.data.payout.cancelledByName, 'Not Sent Admin');
    assert.ok(closed.body.data.payout.cancelledAt);
    assert.equal(closed.body.data.balance.reserved, 0);
    assert.equal(closed.body.data.balance.payable, 40);
    assert.equal(closed.body.data.balance.paid, 0);
    assert.equal(sumBuckets(closed.body.data.balance), 4000);
    const again = await request(port, 'POST', `/api/admin/payouts/${id}/not-sent`, tokenFor(admin), {
      evidence: 'bank statement shows no debit'
    });
    assert.equal(again.status, 409);
    const next = await createPayout(admin, {
      partyType: 'seller',
      partyId: String(store._id),
      amount: 40,
      idempotencyKey: `pay-notsent-next-${stamp}`
    });
    assert.equal(next.status, 201);
    assert.equal(next.body.data.balance.reserved, 40);
    assert.equal((await User.findById(seller._id)).walletBalance, 7);
    assert.equal((await Order.findById(online._id)).sellerEarning, 40);
  });
});
