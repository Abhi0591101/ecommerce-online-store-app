/**
 * COD cash deposits. Isolated DB: japto_inventory_test.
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

describe('COD cash remittance', { concurrency: false }, () => {
  let server;
  let port;
  let User;
  let Store;
  let Order;
  let FinancialPosting;
  let WalletLedger;
  let CodDeposit;
  let CodCashHold;
  let recoverPendingFinancialPostings;
  let codReport;
  const created = { users: [], stores: [], orders: [], postings: [] };
  const stamp = `${Date.now()}`;
  let seq = 0;

  before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    User = require('../models/User');
    Store = require('../models/Store');
    Order = require('../models/Order');
    FinancialPosting = require('../models/FinancialPosting');
    WalletLedger = require('../models/WalletLedger');
    CodDeposit = require('../models/CodDeposit');
    CodCashHold = require('../models/CodCashHold');
    ({ recoverPendingFinancialPostings } = require('../utils/financialPosting'));
    ({ codReport } = require('../utils/codReport'));
    await CodDeposit.syncIndexes();
    await CodCashHold.syncIndexes();
    await FinancialPosting.syncIndexes();

    const app = express();
    app.use(express.json());
    app.use('/api/cod-remittance', require('../routes/codRemittanceRoutes'));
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
    await CodDeposit.deleteMany({ collectorId: { $in: created.users } });
    await CodCashHold.deleteMany({ collectorId: { $in: created.users } });
    await FinancialPosting.deleteMany({
      $or: [{ targetId: { $in: created.users } }, { idempotencyKey: { $in: created.postings } }]
    });
    await WalletLedger.deleteMany({ userId: { $in: created.users } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  function phone() {
    seq += 1;
    return `8${stamp.slice(-8)}${String(seq).padStart(2, '0')}`;
  }

  async function user(role, extra = {}) {
    const row = await User.create({
      name: extra.name || `Remit ${role} ${seq + 1}`,
      phone: phone(),
      role,
      codCollected: extra.codCollected || 0,
      pendingPayout: extra.pendingPayout || 0,
      todayEarnings: extra.todayEarnings || 0,
      monthEarnings: extra.monthEarnings || 0,
      walletBalance: extra.walletBalance || 0,
      paidPayout: extra.paidPayout || 0
    });
    created.users.push(row._id);
    return row;
  }

  async function collected(targetId, amount, key) {
    const row = await FinancialPosting.create({
      idempotencyKey: key,
      kind: 'cod_collection',
      orderId: new mongoose.Types.ObjectId(),
      targetId,
      amount,
      status: 'applied',
      appliedAt: new Date()
    });
    created.postings.push(key);
    return row;
  }

  async function postDeposit(actor, body) {
    return request(port, 'POST', '/api/cod-remittance/deposits', tokenFor(actor), body);
  }

  async function moneySnapshot(userId) {
    const row = await User.findById(userId).lean();
    const ledger = await WalletLedger.countDocuments({ userId });
    const postings = await FinancialPosting.find({
      targetId: userId,
      kind: { $in: ['rider_earning', 'franchise_commission', 'seller_settlement'] }
    }).lean();
    return {
      pendingPayout: row.pendingPayout,
      todayEarnings: row.todayEarnings,
      walletBalance: row.walletBalance,
      codCollected: row.codCollected,
      paidPayout: row.paidPayout,
      payoutHistory: (row.payoutHistory || []).length,
      ledger,
      earnings: postings.map((posting) => `${posting.kind}:${posting.amount}:${posting.status}`).sort()
    };
  }

  it('accepts only that collector and keeps a duplicate key from reserving twice', async () => {
    const rider = await user('driver', { name: 'Remit Rider', codCollected: 95, pendingPayout: 15, walletBalance: 4 });
    const otherRider = await user('driver', { name: 'Other Rider' });
    const seller = await user('store_owner', { name: 'Owning Seller', codCollected: 80 });
    const otherSeller = await user('store_owner', { name: 'Other Seller' });
    const customer = await user('customer', { name: 'Shopper', walletBalance: 20 });
    const admin = await user('superadmin', { name: 'Remit Admin' });
    await collected(rider._id, 95, `cod-collection:remit-rider-${stamp}`);
    await collected(seller._id, 80, `cod-collection:remit-seller-${stamp}`);
    const before = await moneySnapshot(rider._id);

    const open = await request(port, 'POST', '/api/cod-remittance/deposits', null, {
      amount: 10,
      reference: 'no-auth',
      idempotencyKey: `remit-open-${stamp}`
    });
    assert.equal(open.status, 401);
    const customerTry = await postDeposit(customer, {
      amount: 10,
      reference: 'customer',
      idempotencyKey: `remit-customer-${stamp}`
    });
    assert.equal(customerTry.status, 403);
    const adminTry = await postDeposit(admin, {
      amount: 10,
      reference: 'admin',
      idempotencyKey: `remit-admin-${stamp}`
    });
    assert.equal(adminTry.status, 403);

    const badAmount = await postDeposit(rider, {
      amount: 10.555,
      reference: 'paise',
      idempotencyKey: `remit-paise-${stamp}`
    });
    assert.equal(badAmount.status, 400);
    const missingKey = await postDeposit(rider, { amount: 10, reference: 'slip' });
    assert.equal(missingKey.status, 400);

    const partial = await postDeposit(rider, {
      amount: 0.5,
      reference: 'slip-half',
      idempotencyKey: `remit-half-${stamp}`
    });
    assert.equal(partial.status, 201);
    assert.equal(partial.body.data.balance.outstanding, 95);
    assert.equal(partial.body.data.balance.pending, 0.5);
    assert.equal(partial.body.data.balance.available, 94.5);
    assert.equal(partial.body.data.deposit.status, 'pending');

    const replay = await postDeposit(rider, {
      amount: 0.5,
      reference: 'slip-half',
      idempotencyKey: `remit-half-${stamp}`
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.data.deposit.id, partial.body.data.deposit.id);
    assert.equal(replay.body.data.balance.pending, 0.5);
    const changed = await postDeposit(rider, {
      amount: 1,
      reference: 'slip-half',
      idempotencyKey: `remit-half-${stamp}`
    });
    assert.equal(changed.status, 409);

    const stolen = await postDeposit(otherRider, {
      amount: 0.5,
      reference: 'slip-half',
      idempotencyKey: `remit-half-${stamp}`
    });
    assert.equal(stolen.status, 403);
    const otherCash = await postDeposit(otherRider, {
      amount: 10,
      reference: 'none',
      idempotencyKey: `remit-other-rider-${stamp}`
    });
    assert.equal(otherCash.status, 409);
    const otherStore = await postDeposit(otherSeller, {
      amount: 80,
      reference: 'not-owner',
      idempotencyKey: `remit-other-store-${stamp}`
    });
    assert.equal(otherStore.status, 409);

    const sellerDeposit = await postDeposit(seller, {
      amount: 80,
      reference: 'store-slip',
      idempotencyKey: `remit-store-${stamp}`
    });
    assert.equal(sellerDeposit.status, 201);
    assert.equal(sellerDeposit.body.data.balance.outstanding, 80);
    assert.equal(sellerDeposit.body.data.balance.available, 0);
    assert.equal(sellerDeposit.body.data.deposit.collectorId, String(seller._id));

    const history = await request(port, 'GET', '/api/cod-remittance', tokenFor(rider));
    assert.equal(history.status, 200);
    assert.equal(history.body.data.deposits.length, 1);
    assert.equal(history.body.data.deposits[0].reference, 'slip-half');
    const riderVerify = await request(
      port,
      'POST',
      `/api/admin/cod-deposits/${partial.body.data.deposit.id}/verify`,
      tokenFor(rider),
      {}
    );
    assert.equal(riderVerify.status, 403);
    const sellerVerify = await request(
      port,
      'POST',
      `/api/admin/cod-deposits/${sellerDeposit.body.data.deposit.id}/verify`,
      tokenFor(seller),
      {}
    );
    assert.equal(sellerVerify.status, 403);
    assert.deepEqual(await moneySnapshot(rider._id), before);
    assert.equal(await WalletLedger.countDocuments({ userId: customer._id }), 0);
  });

  it('reserves pending deposits, then reduces outstanding once when verified', async () => {
    const rider = await user('driver', {
      name: 'Partial Rider',
      codCollected: 95,
      pendingPayout: 30,
      todayEarnings: 30,
      walletBalance: 12
    });
    const admin = await user('superadmin', { name: 'Partial Admin' });
    const store = await Store.create({
      name: 'Remit Store',
      ownerId: rider._id,
      phone: phone(),
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    const order = await Order.create({
      orderNumber: `ORD-REMIT-${stamp}`,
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
          unitPrice: 40,
          totalPrice: 40
        }
      ],
      itemsTotal: 40,
      deliveryFee: 10,
      platformFee: 8,
      sellerEarning: 72,
      franchiseCommission: 2,
      grandTotal: 95,
      status: 'completed',
      otpCode: '4242',
      paymentMode: 'COD',
      paymentStatus: 'paid'
    });
    created.orders.push(order._id);
    const day = new Date('2099-11-11T08:00:00.000Z');
    const window = {
      $gte: new Date('2099-11-11T00:00:00.000Z'),
      $lt: new Date('2099-11-12T00:00:00.000Z')
    };
    const posting = await collected(rider._id, 95, `cod-collection:partial-${stamp}`);
    await FinancialPosting.collection.updateOne({ _id: posting._id }, { $set: { createdAt: day } });
    const earning = await FinancialPosting.create({
      idempotencyKey: `rider-earning:remit-${stamp}`,
      kind: 'rider_earning',
      orderId: order._id,
      targetId: rider._id,
      amount: 30,
      status: 'applied'
    });
    created.postings.push(earning.idempotencyKey);
    const before = await moneySnapshot(rider._id);

    const first = await postDeposit(rider, {
      amount: 60,
      reference: 'bag-60',
      idempotencyKey: `remit-60-${stamp}`
    });
    const second = await postDeposit(rider, {
      amount: 30,
      reference: 'bag-30',
      idempotencyKey: `remit-30-${stamp}`
    });
    const overflow = await postDeposit(rider, {
      amount: 10,
      reference: 'bag-10',
      idempotencyKey: `remit-10-${stamp}`
    });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(overflow.status, 409);
    assert.equal(second.body.data.balance.outstanding, 95);
    assert.equal(second.body.data.balance.pending, 90);
    assert.equal(second.body.data.balance.available, 5);

    const sameKey = await Promise.all(
      Array.from({ length: 8 }, () =>
        postDeposit(rider, { amount: 5, reference: 'bag-5', idempotencyKey: `remit-5-${stamp}` })
      )
    );
    assert.ok(
      sameKey.every((row) => row.status === 200 || row.status === 201),
      JSON.stringify(sameKey.map((row) => [row.status, row.body && row.body.message]))
    );
    assert.equal(await CodDeposit.countDocuments({ idempotencyKey: `remit-5-${stamp}` }), 1);
    const filled = await request(port, 'GET', '/api/cod-remittance', tokenFor(rider));
    assert.equal(filled.body.data.balance.pending, 95);
    assert.equal(filled.body.data.balance.outstanding, 95);
    assert.equal(filled.body.data.balance.available, 0);

    const pendingReport = await codReport('daily', window);
    assert.equal(pendingReport.collectedCod, 95);
    assert.equal(pendingReport.outstandingCod, 95);

    const depositId = first.body.data.deposit.id;
    const decisions = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(port, 'POST', `/api/admin/cod-deposits/${depositId}/verify`, tokenFor(admin), {})
      )
    );
    assert.ok(
      decisions.every((row) => row.status === 200),
      JSON.stringify(decisions.map((row) => [row.status, row.body && row.body.message]))
    );
    const verified = decisions.filter((row) => row.body.data.deposit.status === 'verified');
    assert.equal(verified.length, 8);
    const hold = await CodCashHold.findOne({ collectorId: rider._id }).lean();
    assert.equal(hold.verifiedPaise, 6000);
    assert.equal(hold.reserves.some((slot) => slot.key === `remit-60-${stamp}`), false);
    const after = await request(port, 'GET', '/api/cod-remittance', tokenFor(rider));
    assert.equal(after.body.data.balance.verified, 60);
    assert.equal(after.body.data.balance.outstanding, 35);
    assert.equal(after.body.data.balance.pending, 35);
    assert.equal(await CodDeposit.countDocuments({ collectorId: rider._id, status: 'verified' }), 1);

    await CodDeposit.collection.updateOne({ _id: new mongoose.Types.ObjectId(depositId) }, { $set: { decidedAt: day } });
    const verifiedReport = await codReport('daily', window);
    assert.equal(verifiedReport.collectedCod, 95);
    assert.equal(verifiedReport.outstandingCod, 35);
    assert.equal(verifiedReport.riders.find((row) => String(row._id) === String(rider._id)).collectedCash, 95);
    assert.deepEqual(await moneySnapshot(rider._id), before);
    const savedOrder = await Order.findById(order._id).lean();
    assert.equal(savedOrder.sellerEarning, 72);
    assert.equal(savedOrder.platformFee, 8);
    assert.equal(savedOrder.franchiseCommission, 2);
  });

  it('rejects a deposit without reducing outstanding and frees that pending amount', async () => {
    const seller = await user('store_owner', { name: 'Reject Seller', codCollected: 80 });
    const admin = await user('superadmin', { name: 'Reject Admin' });
    await collected(seller._id, 80, `cod-collection:reject-${stamp}`);
    const first = await postDeposit(seller, {
      amount: 30,
      reference: 'till-30',
      idempotencyKey: `remit-rej-30-${stamp}`
    });
    const second = await postDeposit(seller, {
      amount: 50,
      reference: 'till-50',
      idempotencyKey: `remit-rej-50-${stamp}`
    });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);

    const rejected = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(port, 'POST', `/api/admin/cod-deposits/${first.body.data.deposit.id}/reject`, tokenFor(admin), {
          note: 'Count short'
        })
      )
    );
    assert.ok(rejected.every((row) => row.status === 200));
    assert.equal(rejected[0].body.data.deposit.status, 'rejected');
    assert.equal(rejected[0].body.data.deposit.decisionNote, 'Count short');
    assert.equal(rejected[0].body.data.balance.outstanding, 80);
    assert.equal(rejected[0].body.data.balance.verified, 0);
    const hold = await CodCashHold.findOne({ collectorId: seller._id }).lean();
    assert.equal(hold.verifiedPaise, 0);
    assert.equal(hold.reserves.some((slot) => slot.key === `remit-rej-30-${stamp}`), false);

    const replacement = await postDeposit(seller, {
      amount: 30,
      reference: 'till-30-again',
      idempotencyKey: `remit-rej-30b-${stamp}`
    });
    assert.equal(replacement.status, 201);
    const tooMuch = await postDeposit(seller, {
      amount: 1,
      reference: 'extra',
      idempotencyKey: `remit-rej-extra-${stamp}`
    });
    assert.equal(tooMuch.status, 409);
    const verifyRejected = await request(
      port,
      'POST',
      `/api/admin/cod-deposits/${first.body.data.deposit.id}/verify`,
      tokenFor(admin),
      {}
    );
    assert.equal(verifyRejected.status, 409);
    const verified = await request(
      port,
      'POST',
      `/api/admin/cod-deposits/${second.body.data.deposit.id}/verify`,
      tokenFor(admin),
      {}
    );
    assert.equal(verified.status, 200);
    assert.equal(verified.body.data.balance.outstanding, 30);
    const rejectVerified = await request(
      port,
      'POST',
      `/api/admin/cod-deposits/${second.body.data.deposit.id}/reject`,
      tokenFor(admin),
      {}
    );
    assert.equal(rejectVerified.status, 409);
    assert.equal((await CodCashHold.findOne({ collectorId: seller._id }).lean()).verifiedPaise, 5000);
    assert.equal(seller.walletBalance, 0);
  });

  it('lets one full deposit win when several are submitted together', async () => {
    const rider = await user('driver', { name: 'Race Rider', codCollected: 95, pendingPayout: 15 });
    await collected(rider._id, 95, `cod-collection:race-${stamp}`);
    const before = await moneySnapshot(rider._id);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        postDeposit(rider, {
          amount: 95,
          reference: `race-${index}`,
          idempotencyKey: `remit-race-${stamp}-${index}`
        })
      )
    );
    const won = results.filter((row) => row.status === 201);
    const blocked = results.filter((row) => row.status === 409);
    assert.equal(won.length, 1, JSON.stringify(results.map((row) => [row.status, row.body && row.body.message])));
    assert.equal(blocked.length, 7);
    assert.equal(await CodDeposit.countDocuments({ collectorId: rider._id, status: 'pending' }), 1);
    const hold = await CodCashHold.findOne({ collectorId: rider._id }).lean();
    assert.equal(hold.reserves.length, 1);
    assert.equal(hold.reserves[0].paise, 9500);
    assert.equal(hold.verifiedPaise, 0);
    const balance = await request(port, 'GET', '/api/cod-remittance', tokenFor(rider));
    assert.equal(balance.body.data.balance.outstanding, 95);
    assert.equal(balance.body.data.balance.available, 0);
    assert.deepEqual(await moneySnapshot(rider._id), before);
  });

  it('rebuilds a missing deposit and settles a verified row after a crash', async () => {
    const rider = await user('driver', {
      name: 'Crash Rider',
      codCollected: 95,
      pendingPayout: 30,
      todayEarnings: 30,
      walletBalance: 12
    });
    const admin = await user('superadmin', { name: 'Crash Admin' });
    await collected(rider._id, 95, `cod-collection:crash-${stamp}`);
    const earning = await FinancialPosting.create({
      idempotencyKey: `rider-earning:crash-${stamp}`,
      kind: 'rider_earning',
      orderId: new mongoose.Types.ObjectId(),
      targetId: rider._id,
      amount: 30,
      status: 'applied'
    });
    created.postings.push(earning.idempotencyKey);
    const before = await moneySnapshot(rider._id);
    const key = `remit-crash-${stamp}`;
    await CodCashHold.create({
      collectorId: rider._id,
      verifiedPaise: 0,
      reserves: [{ key, paise: 4000, reference: 'crash-slip', at: new Date() }]
    });

    await recoverPendingFinancialPostings(5, { idempotencyKey: 'cod-remittance-recovery-none' });
    const createdRow = await CodDeposit.findOne({ idempotencyKey: key });
    assert.equal(createdRow.status, 'pending');
    assert.equal(createdRow.amount, 40);
    assert.equal(createdRow.reference, 'crash-slip');
    await recoverPendingFinancialPostings(5, { idempotencyKey: 'cod-remittance-recovery-none' });
    assert.equal(await CodDeposit.countDocuments({ idempotencyKey: key }), 1);

    await CodDeposit.updateOne(
      { _id: createdRow._id },
      { $set: { status: 'verified', decidedAt: new Date(), decidedBy: admin._id } }
    );
    await recoverPendingFinancialPostings(5, { idempotencyKey: 'cod-remittance-recovery-none' });
    let hold = await CodCashHold.findOne({ collectorId: rider._id }).lean();
    assert.equal(hold.verifiedPaise, 4000);
    assert.equal(hold.reserves.length, 0);
    await recoverPendingFinancialPostings(5, { idempotencyKey: 'cod-remittance-recovery-none' });
    hold = await CodCashHold.findOne({ collectorId: rider._id }).lean();
    assert.equal(hold.verifiedPaise, 4000);

    const balance = await request(port, 'GET', '/api/cod-remittance', tokenFor(rider));
    assert.equal(balance.body.data.balance.outstanding, 55);
    assert.equal(balance.body.data.balance.verified, 40);
    assert.equal(balance.body.data.balance.available, 55);
    const retry = await request(
      port,
      'POST',
      `/api/admin/cod-deposits/${createdRow._id}/verify`,
      tokenFor(admin),
      {}
    );
    assert.equal(retry.status, 200);
    assert.equal((await CodCashHold.findOne({ collectorId: rider._id }).lean()).verifiedPaise, 4000);
    assert.deepEqual(await moneySnapshot(rider._id), before);

    const rejectedKey = `remit-crash-reject-${stamp}`;
    await CodDeposit.create({
      idempotencyKey: rejectedKey,
      collectorId: rider._id,
      amount: 15,
      reference: 'left-in-reserve',
      status: 'rejected',
      submittedAt: new Date(),
      decidedAt: new Date(),
      decidedBy: admin._id
    });
    await CodCashHold.updateOne(
      { collectorId: rider._id },
      { $push: { reserves: { key: rejectedKey, paise: 1500, reference: 'left-in-reserve', at: new Date() } } }
    );
    await recoverPendingFinancialPostings(5, { idempotencyKey: 'cod-remittance-recovery-none' });
    hold = await CodCashHold.findOne({ collectorId: rider._id }).lean();
    assert.equal(hold.verifiedPaise, 4000);
    assert.equal(hold.reserves.some((slot) => slot.key === rejectedKey), false);
    const finalBalance = await request(port, 'GET', '/api/cod-remittance', tokenFor(rider));
    assert.equal(finalBalance.body.data.balance.outstanding, 55);
    assert.deepEqual(await moneySnapshot(rider._id), before);
  });
});
