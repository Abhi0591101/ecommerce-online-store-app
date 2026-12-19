/**
 * Delivery index checks and replica-set reconciliation.
 * Transaction and crash cases use an isolated mongod on port 27117.
 * They do not write to the standalone server on 27017, and they do not fall back to it.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mongoose = require('mongoose');
const {
  assertReplicaSetHello,
  assertReplicaSet,
  indexSatisfies,
  verifyDeliveryIndexes,
  scanDeliveryConsistency,
  reconcileDeliveryConsistency,
  runInDeliveryTransaction
} = require('../utils/deliveryConsistency');

const MONGOD =
  process.env.MONGOD_BIN || 'D:\\mongodb\\mongodb-win32-x86_64-windows-7.0.14\\bin\\mongod.exe';
const PORT = 27117;
const REPLICA_URI = `mongodb://127.0.0.1:${PORT}/japto_delivery_reconcile_test?directConnection=true`;

describe('delivery consistency rules', () => {
  it('refuses a standalone hello result', () => {
    assert.throws(() => assertReplicaSetHello({ isWritablePrimary: true }), (err) => err.code === 'REPLICA_SET_REQUIRED');
    assert.equal(assertReplicaSetHello({ setName: 'japto-delivery-test' }).setName, 'japto-delivery-test');
  });

  it('matches unique and partial idempotency indexes', () => {
    const indexes = [
      {
        key: { idempotencyKey: 1 },
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } }
      }
    ];
    assert.equal(indexSatisfies(indexes, { key: { idempotencyKey: 1 }, unique: true, partialField: 'idempotencyKey' }), true);
    assert.equal(indexSatisfies(indexes, { key: { orderId: 1 }, unique: true }), false);
  });
});

describe('replica-set delivery reconciliation', { timeout: 90000, concurrency: false }, () => {
  let mongod = null;
  let dbpath = '';
  let User;
  let Order;
  let Delivery;
  let FinancialPosting;
  let InventoryLedger;
  let StoreProductPricing;

  before(async () => {
    if (!fs.existsSync(MONGOD)) {
      throw new Error(`mongod not found at ${MONGOD}. Set MONGOD_BIN. Refusing standalone fallback.`);
    }
    dbpath = fs.mkdtempSync(path.join(os.tmpdir(), 'japto-delivery-rs-'));
    mongod = spawn(
      MONGOD,
      ['--replSet', 'japto-delivery-test', '--port', String(PORT), '--dbpath', dbpath, '--bind_ip', '127.0.0.1'],
      { stdio: 'ignore' }
    );
    await waitForPort();
    await mongoose.connect(REPLICA_URI, { serverSelectionTimeoutMS: 8000, directConnection: true });
    await mongoose.connection.db.admin().command({
      replSetInitiate: {
        _id: 'japto-delivery-test',
        members: [{ _id: 0, host: `127.0.0.1:${PORT}` }]
      }
    });
    await waitForPrimary();
    User = require('../models/User');
    Order = require('../models/Order');
    Delivery = require('../models/Delivery');
    FinancialPosting = require('../models/FinancialPosting');
    InventoryLedger = require('../models/InventoryLedger');
    StoreProductPricing = require('../models/StoreProductPricing');
    require('../models/RiderNotification');
    require('../models/RefundJob');
    await Promise.all([
      Order.syncIndexes(),
      Delivery.syncIndexes(),
      FinancialPosting.syncIndexes(),
      InventoryLedger.syncIndexes(),
      require('../models/RiderNotification').syncIndexes(),
      require('../models/RefundJob').syncIndexes()
    ]);
  });

  after(async () => {
    if (mongoose.connection.readyState) await mongoose.disconnect();
    if (mongod && !mongod.killed) {
      spawn('taskkill', ['/PID', String(mongod.pid), '/T', '/F'], { stdio: 'ignore' });
    }
  });

  async function waitForPort() {
    const net = require('net');
    const started = Date.now();
    while (Date.now() - started < 20000) {
      const open = await new Promise((resolve) => {
        const socket = net.connect(PORT, '127.0.0.1');
        socket.once('connect', () => {
          socket.end();
          resolve(true);
        });
        socket.once('error', () => resolve(false));
      });
      if (open) return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('Isolated replica mongod did not open a port');
  }

  async function waitForPrimary() {
    const started = Date.now();
    while (Date.now() - started < 30000) {
      try {
        const hello = await mongoose.connection.db.admin().command({ hello: 1 });
        if (hello.setName && hello.isWritablePrimary) return;
      } catch {
        /* primary election */
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    throw new Error('Replica set did not elect a primary');
  }

  async function seedOrder(tag, extra = {}) {
    const order = await Order.create({
      orderNumber: `ORD-RS${Date.now().toString().slice(-6)}${tag}`,
      customerName: 'Buyer',
      customerPhone: '9000000031',
      deliveryAddress: 'Home',
      items: [
        {
          productId: new mongoose.Types.ObjectId(),
          productName: 'Rice',
          unitSpec: '1kg',
          quantity: 1,
          unitPrice: 50,
          totalPrice: 50
        }
      ],
      itemsTotal: 50,
      sellerEarning: 45,
      platformFee: 5,
      grandTotal: 50,
      storeId: new mongoose.Types.ObjectId(),
      otpCode: '4242',
      paymentMode: 'CARD',
      paymentStatus: 'paid',
      paymentTxnId: `pay_${tag}`,
      status: 'ready_for_pickup',
      deliveryMethod: 'japto',
      fulfillmentSelected: true,
      fulfillmentLock: 'japto',
      fulfillmentHistory: [{ method: 'japto', at: new Date(), fromStatus: 'placed' }],
      ...extra
    });
    return order;
  }

  it('refuses reconciliation writes on the standalone server', async () => {
    const standalone = mongoose.createConnection('mongodb://127.0.0.1:27017/japto_inventory_test', {
      serverSelectionTimeoutMS: 4000
    });
    await standalone.asPromise();
    try {
      await assert.rejects(() => assertReplicaSet(standalone), (err) => err.code === 'REPLICA_SET_REQUIRED');
    } finally {
      await standalone.close();
    }
  });

  it('has the required unique indexes, including one delivery per order', async () => {
    const check = await verifyDeliveryIndexes();
    assert.equal(check.ok, true, JSON.stringify(check.missing));
    const order = await seedOrder('idx');
    await Delivery.create({ orderId: order._id, status: 'offered', assignmentVersion: 0 });
    await assert.rejects(
      () => Delivery.create({ orderId: order._id, status: 'offered', assignmentVersion: 0 }),
      (err) => err.code === 11000
    );
  });

  it('rolls back an interrupted switch and still repairs a committed conflict', async () => {
    const order = await seedOrder('sw', {
      deliveryMethod: 'seller_own',
      fulfillmentLock: 'seller_own',
      fulfillmentHistory: [{ method: 'seller_own', at: new Date(), fromStatus: 'ready_for_pickup' }]
    });
    const offer = await Delivery.create({
      orderId: order._id,
      status: 'offered',
      assignmentVersion: 1,
      driverId: new mongoose.Types.ObjectId()
    });
    await assert.rejects(
      () =>
        runInDeliveryTransaction(async (session) => {
          await Delivery.updateOne({ _id: offer._id }, { $set: { status: 'cancelled' } }, { session });
          await Order.updateOne({ _id: order._id }, { $set: { paymentMode: 'COD', paymentStatus: 'pending' } }, { session });
          throw new Error('controlled-crash');
        }),
      /controlled-crash/
    );
    assert.equal((await Delivery.findById(offer._id)).status, 'offered');
    let saved = await Order.findById(order._id);
    assert.equal(saved.paymentMode, 'CARD');
    assert.equal(saved.paymentStatus, 'paid');

    await reconcileDeliveryConsistency();
    saved = await Order.findById(order._id);
    const job = await Delivery.findById(offer._id);
    assert.equal(saved.deliveryMethod, 'seller_own');
    assert.equal(saved.paymentMode, 'CARD');
    assert.equal(saved.paymentStatus, 'paid');
    assert.equal(job.status, 'cancelled');
    assert.equal(job.assignmentVersion, 2);
    assert.equal(job.statusHistory.at(-1).status, 'cancelled');
    await reconcileDeliveryConsistency();
    assert.equal((await Delivery.findById(offer._id)).assignmentVersion, 2);
  });

  it('cancels a pre-pickup assignment left behind by an interrupted cancel and notifies once', async () => {
    const rider = await User.create({
      name: 'RS Rider',
      phone: `6${Date.now().toString().slice(-9)}`,
      role: 'driver',
      status: 'approved',
      codCollected: 0,
      pendingPayout: 0
    });
    const order = await seedOrder('cx', { status: 'cancelled' });
    const job = await Delivery.create({
      orderId: order._id,
      status: 'accepted',
      assignmentVersion: 3,
      driverId: rider._id,
      driverName: 'RS Rider'
    });
    await reconcileDeliveryConsistency();
    const saved = await Delivery.findById(job._id);
    assert.equal(saved.status, 'cancelled');
    assert.equal(saved.assignmentVersion, 4);
    assert.equal(String(saved.revokedRiderId), String(rider._id));
    const RiderNotification = require('../models/RiderNotification');
    const notices = await RiderNotification.find({ 'meta.dedupeKey': `cancel:${job._id}:4` });
    assert.equal(notices.length, 1);
    await reconcileDeliveryConsistency();
    assert.equal(await RiderNotification.countDocuments({ riderId: rider._id, type: 'cancellation' }), 1);
    assert.equal((await User.findById(rider._id)).codCollected, 0);
    assert.equal((await Order.findById(order._id)).paymentMode, 'CARD');
  });

  it('restores a missing fulfillment history entry without changing the method', async () => {
    const order = await seedOrder('hist', { fulfillmentHistory: [] });
    const before = await scanDeliveryConsistency();
    assert.ok(before.some((row) => row.type === 'missing_fulfillment_history' && String(row.orderId) === String(order._id)));
    await reconcileDeliveryConsistency();
    const saved = await Order.findById(order._id);
    assert.equal(saved.fulfillmentHistory.length, 1);
    assert.equal(saved.fulfillmentHistory[0].method, 'japto');
    assert.equal(saved.deliveryMethod, 'japto');
    assert.equal(saved.fulfillmentLock, 'japto');
  });

  it('applies a pending settlement once and leaves a crashed attempt uncommitted', async () => {
    const rider = await User.create({
      name: 'RS Pay',
      phone: `5${Date.now().toString().slice(-9)}`,
      role: 'driver',
      status: 'approved',
      todayEarnings: 0,
      monthEarnings: 0,
      pendingPayout: 0,
      completedDeliveries: 0
    });
    const order = await seedOrder('pay', { status: 'completed' });
    const posting = await FinancialPosting.create({
      idempotencyKey: `rider-earning:${order._id}`,
      kind: 'rider_earning',
      orderId: order._id,
      targetId: rider._id,
      amount: 45,
      status: 'pending'
    });
    await assert.rejects(
      () =>
        runInDeliveryTransaction(async (session) => {
          const { applyPosting } = require('../utils/financialPosting');
          await applyPosting(posting, session);
          throw new Error('controlled-crash');
        }),
      /controlled-crash/
    );
    assert.equal((await User.findById(rider._id)).pendingPayout, 0);
    assert.equal((await FinancialPosting.findById(posting._id)).status, 'pending');

    await reconcileDeliveryConsistency();
    assert.equal((await User.findById(rider._id)).pendingPayout, 45);
    assert.equal((await User.findById(rider._id)).completedDeliveries, 1);
    assert.equal((await FinancialPosting.findById(posting._id)).status, 'applied');
    await reconcileDeliveryConsistency();
    assert.equal((await User.findById(rider._id)).pendingPayout, 45);
    assert.equal(await FinancialPosting.countDocuments({ idempotencyKey: posting.idempotencyKey }), 1);
  });

  it('reports a pending inventory ledger without applying stock', async () => {
    const storeId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    await StoreProductPricing.create({ storeId, productId, stockQuantity: 5, price: 10 });
    await InventoryLedger.create({
      storeId,
      productId,
      delta: -1,
      reason: 'sale_decrement',
      status: 'pending',
      idempotencyKey: `pending-stock:${productId}`
    });
    const findings = await scanDeliveryConsistency();
    assert.ok(findings.some((row) => row.type === 'pending_inventory_ledger' && row.repair === false));
    await reconcileDeliveryConsistency();
    assert.equal((await StoreProductPricing.findOne({ storeId, productId })).stockQuantity, 5);
    assert.equal(await InventoryLedger.countDocuments({ idempotencyKey: `pending-stock:${productId}`, status: 'pending' }), 1);
  });
});
