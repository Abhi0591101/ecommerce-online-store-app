/**
 * Admin COD report totals from collection records.
 * Isolated DB: japto_inventory_test. Deletes only rows this file creates.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { codReport, collectedCashByCollector } = require('../utils/codReport');
const paise = (amount) => Math.round(Number(amount || 0) * 100);

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

describe('COD admin report', { concurrency: false }, () => {
  let User;
  let Store;
  let Order;
  let FinancialPosting;
  let CodDeposit;
  const created = { users: [], stores: [], orders: [], deposits: [] };
  const stamp = new Date('2031-03-15T08:00:00.000Z');
  const window = { $gte: new Date('2031-03-15T00:00:00.000Z'), $lt: new Date('2031-03-16T00:00:00.000Z') };

  before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
    User = require('../models/User');
    Store = require('../models/Store');
    Order = require('../models/Order');
    FinancialPosting = require('../models/FinancialPosting');
    CodDeposit = require('../models/CodDeposit');
  });

  after(async () => {
    if (mongoose.connection.readyState !== 1) return;
    await CodDeposit.deleteMany({ _id: { $in: created.deposits } });
    await FinancialPosting.deleteMany({ orderId: { $in: created.orders } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function order(store, extra) {
    const row = await Order.create({
      orderNumber: `ORD-RPT${Date.now()}${extra.tag}`,
      storeId: store._id,
      orderType: extra.orderType || 'delivery',
      customerName: 'Buyer',
      customerPhone: '9000000031',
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
      grandTotal: extra.grandTotal,
      status: extra.status || 'completed',
      otpCode: '4242',
      paymentMode: extra.paymentMode || 'COD',
      paymentStatus: extra.paymentStatus || 'pending',
      deliveryMethod: 'seller_own',
      fulfillmentSelected: true,
      fulfillmentLock: 'seller_own'
    });
    await Order.collection.updateOne({ _id: row._id }, { $set: { createdAt: stamp } });
    created.orders.push(row._id);
    return row;
  }

  it('keeps unpaid COD out of collected cash and counts one record per order', async () => {
    const seller = await User.create({ name: 'Report Seller', phone: `91${Date.now().toString().slice(-8)}`, role: 'store_owner' });
    const rider = await User.create({
      name: 'Report Rider',
      phone: `92${Date.now().toString().slice(-8)}`,
      role: 'driver',
      codCollected: 500
    });
    created.users.push(seller._id, rider._id);
    const store = await Store.create({
      name: 'Report Store',
      ownerId: seller._id,
      phone: '7000000031',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    const pending = await order(store, { tag: 'p', grandTotal: 40, status: 'out_for_delivery' });
    const cancelled = await order(store, { tag: 'x', grandTotal: 100, status: 'cancelled' });
    const online = await order(store, { tag: 'o', grandTotal: 70, paymentMode: 'UPI', paymentStatus: 'paid' });
    const riderOrder = await order(store, { tag: 'r', grandTotal: 95, paymentStatus: 'paid' });
    const storeOrder = await order(store, { tag: 's', grandTotal: 80, paymentStatus: 'paid' });

    const post = async (key, orderId, targetId, amount) => {
      const row = await FinancialPosting.create({
        idempotencyKey: key,
        kind: 'cod_collection',
        orderId,
        targetId,
        amount,
        status: 'applied',
        appliedAt: stamp
      });
      await FinancialPosting.collection.updateOne({ _id: row._id }, { $set: { createdAt: stamp } });
    };
    await post(`cod-collection:${riderOrder._id}`, riderOrder._id, rider._id, 95);
    await post(`cod-collection-dup:${riderOrder._id}`, riderOrder._id, rider._id, 95);
    await post(`cod-collection:${storeOrder._id}`, storeOrder._id, seller._id, 80);

    const report = await codReport('daily', window);
    assert.equal(report.pendingCod, 40);
    assert.equal(report.collectedCod, 175);
    assert.equal(report.outstandingCod, 175);
    const riderRow = report.riders.find((row) => row.name === 'Report Rider');
    const storeRow = report.stores.find((row) => row.storeName === 'Report Store');
    assert.ok(riderRow);
    assert.equal(riderRow.collectedCash, 95);
    assert.ok(storeRow);
    assert.equal(storeRow.collectedCash, 80);
    assert.equal(report.collectedByDay.get('2031-03-15'), 175);
    assert.equal(report.pendingByDay.get('2031-03-15'), 40);
    const byRider = await collectedCashByCollector([rider._id, seller._id]);
    assert.equal(byRider.get(String(rider._id)), 95);
    assert.equal(byRider.get(String(seller._id)), 80);
    assert.equal((await Order.findById(pending._id)).sellerEarning, 72);
    assert.equal((await Order.findById(online._id)).platformFee, 8);
    assert.equal((await Order.findById(cancelled._id)).status, 'cancelled');
    assert.equal((await Order.findById(riderOrder._id)).franchiseCommission, 2);
  });

  it('carries outstanding across periods without counting unpaid COD or unverified deposits', async () => {
    const seller = await User.create({ name: 'Span Seller', phone: `93${Date.now().toString().slice(-8)}`, role: 'store_owner' });
    const rider = await User.create({ name: 'Span Rider', phone: `94${Date.now().toString().slice(-8)}`, role: 'driver' });
    created.users.push(seller._id, rider._id);
    const store = await Store.create({
      name: 'Span Store',
      ownerId: seller._id,
      phone: '7000000032',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    const periodStart = new Date('2034-08-19T00:00:00.000Z');
    const periodEnd = new Date('2034-08-20T00:00:00.000Z');
    const nextEnd = new Date('2034-08-21T00:00:00.000Z');
    const window = { $gte: periodStart, $lt: periodEnd };
    const nextWindow = { $gte: periodEnd, $lt: nextEnd };
    const before = await codReport('daily', window);
    assert.equal(before.collectedCod, 0);
    assert.equal(before.verifiedDeposits, 0);

    const makeOrder = async (tag, when, grandTotal, paymentStatus = 'paid') => {
      const row = await Order.create({
        orderNumber: `ORD-SPAN${tag}`,
        storeId: store._id,
        orderType: 'delivery',
        customerName: 'Buyer',
        customerPhone: '9000000032',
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
        grandTotal,
        status: 'completed',
        otpCode: '4242',
        paymentMode: 'COD',
        paymentStatus,
        deliveryMethod: 'seller_own',
        fulfillmentSelected: true,
        fulfillmentLock: 'seller_own'
      });
      await Order.collection.updateOne({ _id: row._id }, { $set: { createdAt: when } });
      created.orders.push(row._id);
      return row;
    };
    const collect = async (key, orderId, targetId, amount, when) => {
      const row = await FinancialPosting.create({
        idempotencyKey: key,
        kind: 'cod_collection',
        orderId,
        targetId,
        amount,
        status: 'applied',
        appliedAt: when
      });
      await FinancialPosting.collection.updateOne({ _id: row._id }, { $set: { createdAt: when } });
    };
    const deposit = async (key, collectorId, amount, status, when) => {
      const row = await CodDeposit.create({
        idempotencyKey: key,
        collectorId,
        amount,
        reference: key,
        status,
        decidedAt: status === 'pending' ? undefined : when
      });
      if (when && status !== 'pending') {
        await CodDeposit.collection.updateOne({ _id: row._id }, { $set: { decidedAt: when } });
      }
      created.deposits.push(row._id);
    };

    const prior = new Date('2034-08-18T23:00:00.000Z');
    const openingRider = await makeOrder('or', prior, 100.5);
    const openingSeller = await makeOrder('os', prior, 40.25);
    const openingBoundary = await makeOrder('ob', prior, 2);
    await collect(`span-rider-open:${openingRider._id}`, openingRider._id, rider._id, 100.5, prior);
    await collect(`span-rider-open-dup:${openingRider._id}`, openingRider._id, rider._id, 100.5, prior);
    await collect(`span-seller-open:${openingSeller._id}`, openingSeller._id, seller._id, 40.25, prior);
    await collect(`span-seller-boundary:${openingBoundary._id}`, openingBoundary._id, seller._id, 2, prior);
    await deposit(`span-rider-open-dep-${rider._id}`, rider._id, 20.1, 'verified', prior);

    const atStart = new Date('2034-08-19T00:00:00.000Z');
    const midday = new Date('2034-08-19T12:00:00.000Z');
    const riderPeriod = await makeOrder('rp', midday, 30.4);
    const riderBoundary = await makeOrder('rb', atStart, 1);
    const sellerPeriod = await makeOrder('sp', midday, 10.05);
    const unpaid = await makeOrder('up', midday, 70, 'pending');
    await collect(`span-rider-period:${riderPeriod._id}`, riderPeriod._id, rider._id, 30.4, midday);
    await collect(`span-rider-boundary:${riderBoundary._id}`, riderBoundary._id, rider._id, 1, atStart);
    await collect(`span-seller-period:${sellerPeriod._id}`, sellerPeriod._id, seller._id, 10.05, midday);
    await deposit(`span-rider-period-dep-${rider._id}`, rider._id, 15.2, 'verified', atStart);
    await deposit(`span-seller-period-dep-${seller._id}`, seller._id, 40.25, 'verified', midday);
    await deposit(`span-rider-pending-${rider._id}`, rider._id, 9, 'pending', midday);
    await deposit(`span-seller-rejected-${seller._id}`, seller._id, 7, 'rejected', midday);
    const afterEnd = new Date('2034-08-20T00:00:00.000Z');
    const nextOrder = await makeOrder('nx', afterEnd, 1);
    await collect(`span-rider-next:${nextOrder._id}`, nextOrder._id, rider._id, 1, afterEnd);

    const report = await codReport('daily', window);
    assert.equal(paise(report.pendingCod) - paise(before.pendingCod), 7000);
    assert.equal(report.collectedCod, 41.45);
    assert.equal(report.verifiedDeposits, 55.45);
    assert.equal(report.outstandingCod, 0);
    assert.equal(
      paise(report.closingOutstanding),
      paise(report.openingOutstanding) + paise(report.collectedCod) - paise(report.verifiedDeposits)
    );

    const riderRow = report.riders.find((row) => String(row._id) === String(rider._id));
    const storeRow = report.stores.find((row) => String(row.storeId) === String(store._id));
    assert.equal(riderRow.openingOutstanding, 80.4);
    assert.equal(riderRow.collectedCash, 31.4);
    assert.equal(riderRow.verifiedDeposits, 15.2);
    assert.equal(riderRow.closingOutstanding, 96.6);
    assert.equal(storeRow.openingOutstanding, 42.25);
    assert.equal(storeRow.collectedCash, 10.05);
    assert.equal(storeRow.verifiedDeposits, 40.25);
    assert.equal(storeRow.closingOutstanding, 12.05);
    assert.equal(
      paise(riderRow.closingOutstanding) + paise(storeRow.closingOutstanding),
      paise(riderRow.openingOutstanding) +
        paise(storeRow.openingOutstanding) +
        paise(riderRow.collectedCash) +
        paise(storeRow.collectedCash) -
        paise(riderRow.verifiedDeposits) -
        paise(storeRow.verifiedDeposits)
    );

    const next = await codReport('daily', nextWindow);
    const riderNext = next.riders.find((row) => String(row._id) === String(rider._id));
    const storeNext = next.stores.find((row) => String(row.storeId) === String(store._id));
    assert.equal(riderNext.openingOutstanding, riderRow.closingOutstanding);
    assert.equal(riderNext.collectedCash, 1);
    assert.equal(riderNext.verifiedDeposits, 0);
    assert.equal(riderNext.closingOutstanding, 97.6);
    assert.equal(storeNext.openingOutstanding, storeRow.closingOutstanding);
    assert.equal(storeNext.collectedCash, 0);
    assert.equal(storeNext.verifiedDeposits, 0);
    assert.equal(storeNext.closingOutstanding, storeRow.closingOutstanding);
    assert.equal(next.collectedCod, 1);
    assert.equal(next.verifiedDeposits, 0);
    assert.equal(
      paise(next.closingOutstanding),
      paise(next.openingOutstanding) + paise(next.collectedCod) - paise(next.verifiedDeposits)
    );
    assert.equal((await Order.findById(unpaid._id)).sellerEarning, 72);
    assert.equal((await Order.findById(unpaid._id)).platformFee, 8);
  });
});
