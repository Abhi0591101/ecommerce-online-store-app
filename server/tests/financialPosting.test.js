/**
 * DM-017 / DM-018 — one rider earning, franchise commission, and seller settlement.
 * Isolated DB: japto_inventory_test. Deletes only rows this file creates.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

describe('delivery financial posting', { concurrency: false }, () => {
  let connected = false;
  let User;
  let Store;
  let Order;
  let Delivery;
  let Franchise;
  let FinancialPosting;
  let postDeliveryFinancials;
  let recoverPendingFinancialPostings;
  const created = { users: [], stores: [], orders: [], franchises: [] };

  before(async () => {
    try {
      await mongoose.connect(URI, { serverSelectionTimeoutMS: 4000 });
      connected = true;
      User = require('../models/User');
      Store = require('../models/Store');
      Order = require('../models/Order');
      Delivery = require('../models/Delivery');
      Franchise = require('../models/Franchise');
      FinancialPosting = require('../models/FinancialPosting');
      ({ postDeliveryFinancials, recoverPendingFinancialPostings } = require('../utils/financialPosting'));
      await FinancialPosting.syncIndexes();
    } catch (err) {
      console.warn('[financial-posting] skipped:', err.message);
    }
  });

  after(async () => {
    if (!connected) return;
    await FinancialPosting.deleteMany({ orderId: { $in: created.orders } });
    await Delivery.deleteMany({ orderId: { $in: created.orders } });
    await Order.deleteMany({ _id: { $in: created.orders } });
    await Store.deleteMany({ _id: { $in: created.stores } });
    await Franchise.deleteMany({ _id: { $in: created.franchises } });
    await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  async function seed(tag) {
    const seller = await User.create({
      name: `Pay Seller ${tag}`,
      phone: `7${Date.now().toString().slice(-8)}${tag}`,
      role: 'store_owner'
    });
    const rider = await User.create({
      name: `Pay Rider ${tag}`,
      phone: `6${Date.now().toString().slice(-8)}${tag}`,
      role: 'driver',
      status: 'approved',
      todayEarnings: 0,
      monthEarnings: 0,
      pendingPayout: 0,
      completedDeliveries: 0
    });
    created.users.push(seller._id, rider._id);
    const store = await Store.create({
      name: `Pay Store ${tag}`,
      ownerId: seller._id,
      phone: '7000000091',
      photoUrl: 'https://example.com/s.jpg',
      address: 'Lane',
      pincode: '201301',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    created.stores.push(store._id);
    const franchise = await Franchise.create({
      name: `Pay Franchise ${tag}`,
      phone: `8${Date.now().toString().slice(-8)}${tag}`,
      city: 'Noida'
    });
    created.franchises.push(franchise._id);
    const order = await Order.create({
      orderNumber: `ORD-PAY${Date.now().toString().slice(-6)}${tag}`,
      storeId: store._id,
      orderType: 'delivery',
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
      platformFee: 10,
      sellerEarning: 90,
      deliveryFee: 40,
      grandTotal: 140,
      status: 'completed',
      otpCode: '4242',
      deliveryMethod: 'japto',
      fulfillmentSelected: true,
      fulfillmentLock: 'japto',
      franchiseId: franchise._id,
      franchiseCommissionPct: 5,
      franchiseCommission: 2,
      franchiseCommissionPosted: false
    });
    created.orders.push(order._id);
    const delivery = await Delivery.create({
      orderId: order._id,
      driverId: rider._id,
      status: 'delivered',
      otpVerified: true,
      deliveryCharge: 45
    });
    return { seller, rider, store, franchise, order, delivery };
  }

  it('credits rider, franchise, and seller once under concurrent completion', async () => {
    if (!connected) return;
    const { rider, franchise, order, delivery } = await seed('a');
    const fresh = await Order.findById(order._id);
    await Promise.all([
      postDeliveryFinancials({ order: fresh, delivery }),
      postDeliveryFinancials({ order: fresh, delivery })
    ]);
    const paid = await User.findById(rider._id);
    assert.equal(paid.pendingPayout, 45);
    assert.equal(paid.todayEarnings, 45);
    assert.equal(paid.monthEarnings, 45);
    assert.equal(paid.completedDeliveries, 1);
    const ledger = await Franchise.findById(franchise._id);
    assert.equal(ledger.commissionLedger.length, 1);
    assert.equal(ledger.commissionLedger[0].amount, 2);
    const rows = await FinancialPosting.find({ orderId: order._id });
    assert.equal(rows.length, 3);
    assert.equal(rows.filter((row) => row.kind === 'seller_settlement').length, 1);
    assert.equal(rows.find((row) => row.kind === 'seller_settlement').amount, 90);
    assert.equal(rows.find((row) => row.kind === 'seller_settlement').meta.platformFee, 10);
    assert.ok(rows.every((row) => row.status === 'applied'));

    await postDeliveryFinancials({ order: fresh, delivery });
    const again = await User.findById(rider._id);
    assert.equal(again.pendingPayout, 45);
    assert.equal((await Franchise.findById(franchise._id)).commissionLedger.length, 1);
    assert.equal(await FinancialPosting.countDocuments({ orderId: order._id }), 3);
  });

  it('finishes a rider credit that was interrupted before the balance update', async () => {
    if (!connected) return;
    const { rider, order, delivery } = await seed('b');
    const key = `rider-earning:${delivery._id}`;
    await FinancialPosting.create({
      idempotencyKey: key,
      kind: 'rider_earning',
      orderId: order._id,
      deliveryId: delivery._id,
      targetId: rider._id,
      amount: 45,
      status: 'pending'
    });
    const recovered = await recoverPendingFinancialPostings();
    assert.ok(recovered >= 1);
    const paid = await User.findById(rider._id);
    assert.equal(paid.pendingPayout, 45);
    assert.equal(paid.completedDeliveries, 1);
    assert.equal((await FinancialPosting.findOne({ idempotencyKey: key })).status, 'applied');
    await recoverPendingFinancialPostings();
    assert.equal((await User.findById(rider._id)).pendingPayout, 45);
  });

  it('does not credit again when the balance was saved and the posting stayed pending', async () => {
    if (!connected) return;
    const { rider, franchise, order, delivery } = await seed('c');
    const riderKey = `rider-earning:${delivery._id}`;
    const franchiseKey = `franchise-commission:${order._id}`;
    await FinancialPosting.create({
      idempotencyKey: riderKey,
      kind: 'rider_earning',
      orderId: order._id,
      deliveryId: delivery._id,
      targetId: rider._id,
      amount: 45,
      status: 'pending'
    });
    await User.updateOne(
      { _id: rider._id },
      {
        $inc: { todayEarnings: 45, monthEarnings: 45, pendingPayout: 45, completedDeliveries: 1 },
        $addToSet: { earningCreditKeys: riderKey }
      }
    );
    await FinancialPosting.create({
      idempotencyKey: franchiseKey,
      kind: 'franchise_commission',
      orderId: order._id,
      targetId: franchise._id,
      amount: 2,
      status: 'pending',
      meta: {
        orderNumber: order.orderNumber,
        note: `Delivery commission · ${order.orderNumber}`,
        weekOf: '2026-12-11'
      }
    });
    await Franchise.updateOne(
      { _id: franchise._id },
      {
        $push: {
          commissionLedger: {
            amount: 2,
            note: `Delivery commission · ${order.orderNumber}`,
            weekOf: '2026-12-11',
            status: 'pending',
            orderId: order._id,
            orderNumber: order.orderNumber
          }
        }
      }
    );
    await FinancialPosting.create({
      idempotencyKey: `seller-settlement:${order._id}`,
      kind: 'seller_settlement',
      orderId: order._id,
      targetId: order.storeId,
      amount: 90,
      status: 'pending',
      meta: { sellerEarning: 90, platformFee: 10 }
    });

    await recoverPendingFinancialPostings();
    const paid = await User.findById(rider._id);
    assert.equal(paid.pendingPayout, 45);
    assert.equal(paid.completedDeliveries, 1);
    assert.equal((await Franchise.findById(franchise._id)).commissionLedger.length, 1);
    assert.equal(await FinancialPosting.countDocuments({ orderId: order._id, status: 'applied' }), 3);
    assert.equal((await Order.findById(order._id)).franchiseCommissionPosted, true);
  });
});
