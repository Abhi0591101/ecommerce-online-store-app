/**
 * Read-only delivery consistency checks, and repairs that commit only inside
 * a replica-set transaction. Standalone MongoDB is refused. Nothing here
 * connects to or migrates a production database.
 */
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Delivery = require('../models/Delivery');
const RiderNotification = require('../models/RiderNotification');
const InventoryLedger = require('../models/InventoryLedger');
const FinancialPosting = require('../models/FinancialPosting');
const { applyPosting, markApplied } = require('./financialPosting');

const REQUIRED_INDEXES = [
  { collection: 'deliveries', key: { orderId: 1 }, unique: true },
  {
    collection: 'orders',
    key: { idempotencyKey: 1 },
    unique: true,
    partialField: 'idempotencyKey'
  },
  {
    collection: 'orders',
    key: { razorpayPaymentId: 1 },
    unique: true,
    partialField: 'razorpayPaymentId'
  },
  { collection: 'ridernotifications', key: { 'meta.dedupeKey': 1 }, unique: true, sparse: true },
  {
    collection: 'inventoryledgers',
    key: { idempotencyKey: 1 },
    unique: true,
    partialField: 'idempotencyKey'
  },
  { collection: 'refundjobs', key: { idempotencyKey: 1 }, unique: true },
  { collection: 'financialpostings', key: { idempotencyKey: 1 }, unique: true }
];

const OPEN_OFFER = new Set(['offered', 'assigned']);
const PRE_PICKUP = new Set(['offered', 'assigned', 'accepted', 'reached_pickup', 'arrived_at_store']);
const POST_PICKUP = new Set([
  'picked_up',
  'on_the_way',
  'out_for_delivery',
  'reached_customer',
  'delivered'
]);

function assertReplicaSetHello(hello) {
  if (!hello || !hello.setName) {
    const err = new Error(
      'Delivery reconciliation requires a replica set. Refusing standalone writes.'
    );
    err.code = 'REPLICA_SET_REQUIRED';
    throw err;
  }
  return hello;
}

async function assertReplicaSet(connection = mongoose.connection) {
  const hello = await connection.db.admin().command({ hello: 1 });
  return assertReplicaSetHello(hello);
}

function sameKey(actual, expected) {
  const actualKeys = Object.keys(actual || {});
  const expectedKeys = Object.keys(expected || {});
  if (actualKeys.length !== expectedKeys.length) return false;
  return expectedKeys.every((key) => actual[key] === expected[key]);
}

function indexSatisfies(indexes, spec) {
  return (indexes || []).some((idx) => {
    if (!sameKey(idx.key, spec.key)) return false;
    if (spec.unique && !idx.unique) return false;
    if (spec.sparse && !idx.sparse) return false;
    if (spec.partialField) {
      const rule = idx.partialFilterExpression?.[spec.partialField];
      if (!rule || rule.$gt !== '') return false;
    }
    return true;
  });
}

async function verifyDeliveryIndexes(connection = mongoose.connection) {
  const missing = [];
  for (const spec of REQUIRED_INDEXES) {
    let indexes = [];
    try {
      indexes = await connection.db.collection(spec.collection).indexes();
    } catch {
      indexes = [];
    }
    if (!indexSatisfies(indexes, spec)) missing.push(spec);
  }
  return { ok: missing.length === 0, missing, required: REQUIRED_INDEXES };
}

function explicitJapto(order) {
  return Boolean(
    order &&
      order.fulfillmentSelected === true &&
      (order.deliveryMethod === 'japto' || order.fulfillmentLock === 'japto') &&
      order.orderType !== 'pickup' &&
      order.fulfillmentLock !== 'pickup' &&
      order.deliveryMethod !== 'seller_own' &&
      order.fulfillmentLock !== 'seller_own'
  );
}

function methodConflicts(order) {
  if (!order) return false;
  if (['cancelled', 'rejected', 'completed'].includes(order.status)) return true;
  if (order.orderType === 'pickup' || order.fulfillmentLock === 'pickup') return true;
  if (order.deliveryMethod === 'seller_own' || order.fulfillmentLock === 'seller_own') return true;
  if (!explicitJapto(order)) return true;
  return false;
}

function lockConflictsWithMethod(order) {
  if (!order?.fulfillmentSelected) return false;
  const lock = order.fulfillmentLock;
  const method = order.deliveryMethod;
  if (!lock || lock === 'none' || !method || method === 'unselected') return false;
  if (lock === 'pickup') return order.orderType !== 'pickup';
  return lock !== method;
}

async function scanDeliveryConsistency() {
  const findings = [];
  const deliveries = await Delivery.find({}).lean();
  const orderIds = deliveries.map((row) => row.orderId).filter(Boolean);
  const orders = await Order.find({ _id: { $in: orderIds } }).lean();
  const ordersById = new Map(orders.map((order) => [String(order._id), order]));

  for (const delivery of deliveries) {
    const order = ordersById.get(String(delivery.orderId)) || null;
    if (delivery.assignmentVersion == null) {
      findings.push({ type: 'missing_assignment_version', deliveryId: delivery._id, orderId: delivery.orderId });
    }
    if (!order) {
      findings.push({
        type: OPEN_OFFER.has(delivery.status) ? 'orphan_open_offer' : 'orphan_live_assignment',
        deliveryId: delivery._id,
        orderId: delivery.orderId,
        status: delivery.status
      });
      continue;
    }
    if (['cancelled', 'rejected'].includes(order.status) && PRE_PICKUP.has(delivery.status)) {
      findings.push({
        type: 'cancelled_pre_pickup',
        deliveryId: delivery._id,
        orderId: order._id,
        status: delivery.status
      });
    } else if (['cancelled', 'rejected'].includes(order.status) && POST_PICKUP.has(delivery.status)) {
      findings.push({
        type: 'post_pickup_on_terminal_order',
        deliveryId: delivery._id,
        orderId: order._id,
        status: delivery.status,
        repair: false
      });
    } else if (OPEN_OFFER.has(delivery.status) && methodConflicts(order)) {
      findings.push({
        type: 'stale_open_offer',
        deliveryId: delivery._id,
        orderId: order._id,
        status: delivery.status
      });
    } else if (PRE_PICKUP.has(delivery.status) && !OPEN_OFFER.has(delivery.status) && methodConflicts(order)) {
      findings.push({
        type: 'live_assignment_conflicts_with_method',
        deliveryId: delivery._id,
        orderId: order._id,
        status: delivery.status,
        repair: false
      });
    }
    if (delivery.status === 'cancelled' && delivery.revokedRiderId && ['cancelled', 'rejected'].includes(order.status)) {
      const dedupeKey = `cancel:${delivery._id}:${delivery.assignmentVersion ?? 0}`;
      const notice = await RiderNotification.findOne({ 'meta.dedupeKey': dedupeKey }).select('_id').lean();
      if (!notice) {
        findings.push({
          type: 'missing_cancellation_notice',
          deliveryId: delivery._id,
          orderId: order._id,
          riderId: delivery.revokedRiderId,
          dedupeKey
        });
      }
    }
  }

  const selected = await Order.find({ fulfillmentSelected: true }).select('fulfillmentHistory fulfillmentLock deliveryMethod').lean();
  for (const order of selected) {
    if (!order.fulfillmentHistory || order.fulfillmentHistory.length === 0) {
      findings.push({ type: 'missing_fulfillment_history', orderId: order._id });
    }
    if (lockConflictsWithMethod(order)) {
      findings.push({
        type: 'lock_method_conflict',
        orderId: order._id,
        fulfillmentLock: order.fulfillmentLock,
        deliveryMethod: order.deliveryMethod,
        repair: false
      });
    }
  }

  const pendingMoney = await FinancialPosting.countDocuments({ status: 'pending' });
  if (pendingMoney) findings.push({ type: 'pending_financial_posting', count: pendingMoney });
  const pendingStock = await InventoryLedger.countDocuments({ status: 'pending' });
  if (pendingStock) {
    findings.push({ type: 'pending_inventory_ledger', count: pendingStock, repair: false });
  }
  return findings;
}

async function runInDeliveryTransaction(work, connection = mongoose.connection) {
  await assertReplicaSet(connection);
  const session = await connection.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function cancelStaleDelivery(deliveryId, session) {
  const delivery = await Delivery.findById(deliveryId).session(session);
  if (!delivery || !PRE_PICKUP.has(delivery.status)) return null;
  const previousDriverId = delivery.driverId || null;
  const version = delivery.assignmentVersion ?? 0;
  const versionFilter =
    version === 0
      ? { $or: [{ assignmentVersion: 0 }, { assignmentVersion: { $exists: false } }] }
      : { assignmentVersion: version };
  return Delivery.findOneAndUpdate(
    { _id: delivery._id, status: delivery.status, ...versionFilter },
    {
      $set: {
        status: 'cancelled',
        driverId: null,
        driverName: '',
        driverPhone: '',
        driverVehicle: '',
        ...(previousDriverId ? { revokedRiderId: previousDriverId } : {})
      },
      $inc: { assignmentVersion: 1 },
      $push: { statusHistory: { status: 'cancelled', at: new Date() } }
    },
    { new: true, session }
  );
}

async function ensureNotice(session, { riderId, order, delivery }) {
  if (!riderId || !delivery) return null;
  const dedupeKey = `cancel:${delivery._id}:${delivery.assignmentVersion ?? 0}`;
  const existing = await RiderNotification.findOne({ 'meta.dedupeKey': dedupeKey }).session(session);
  if (existing) return existing;
  const [created] = await RiderNotification.create(
    [
      {
        riderId,
        type: 'cancellation',
        title: 'Delivery cancelled',
        body: order ? `Order ${order.orderNumber} was cancelled` : 'Assignment removed',
        meta: {
          orderId: order?._id,
          deliveryId: delivery._id,
          assignmentVersion: delivery.assignmentVersion,
          dedupeKey
        }
      }
    ],
    { session }
  );
  return created;
}

async function repairFinding(finding) {
  if (finding.repair === false) return { repaired: false, finding };
  if (finding.type === 'pending_financial_posting') {
    const pending = await FinancialPosting.find({ status: 'pending' }).limit(50);
    let recovered = 0;
    for (const posting of pending) {
      try {
        await runInDeliveryTransaction(async (session) => {
          const current = await FinancialPosting.findById(posting._id).session(session);
          if (!current || current.status !== 'pending') return;
          const inPlace = await applyPosting(current, session);
          if (!inPlace) {
            const err = new Error('Financial posting effect is not in place');
            err.code = 'POSTING_NOT_READY';
            throw err;
          }
          await markApplied(current._id, session);
        });
        recovered += 1;
      } catch (err) {
        if (err && err.code === 'POSTING_NOT_READY') continue;
        throw err;
      }
    }
    return { repaired: true, recovered };
  }
  if (finding.type === 'missing_fulfillment_history') {
    await runInDeliveryTransaction(async (session) => {
      const order = await Order.findById(finding.orderId).session(session);
      if (!order || (order.fulfillmentHistory && order.fulfillmentHistory.length)) return;
      order.fulfillmentHistory.push({
        method: order.fulfillmentLock && order.fulfillmentLock !== 'none' ? order.fulfillmentLock : order.deliveryMethod,
        at: new Date(),
        fromStatus: 'reconcile'
      });
      await order.save({ session });
    });
    return { repaired: true };
  }
  if (finding.type === 'missing_assignment_version') {
    await runInDeliveryTransaction(async (session) => {
      await Delivery.updateOne(
        { _id: finding.deliveryId, assignmentVersion: { $exists: false } },
        { $set: { assignmentVersion: 0 } },
        { session }
      );
    });
    return { repaired: true };
  }
  if (finding.type === 'missing_cancellation_notice') {
    await runInDeliveryTransaction(async (session) => {
      const delivery = await Delivery.findById(finding.deliveryId).session(session);
      const order = await Order.findById(finding.orderId).session(session);
      await ensureNotice(session, { riderId: finding.riderId, order, delivery });
    });
    return { repaired: true };
  }
  if (['orphan_open_offer', 'stale_open_offer', 'cancelled_pre_pickup'].includes(finding.type)) {
    await runInDeliveryTransaction(async (session) => {
      const revoked = await cancelStaleDelivery(finding.deliveryId, session);
      if (!revoked) return;
      const riderId = revoked.revokedRiderId;
      const order = finding.orderId ? await Order.findById(finding.orderId).session(session) : null;
      if (riderId) await ensureNotice(session, { riderId, order, delivery: revoked });
    });
    return { repaired: true };
  }
  return { repaired: false, finding };
}

async function reconcileDeliveryConsistency() {
  await assertReplicaSet();
  const findings = await scanDeliveryConsistency();
  const results = [];
  for (const finding of findings) {
    try {
      results.push({ finding, ...(await repairFinding(finding)) });
    } catch (err) {
      if (err && err.code === 'POSTING_NOT_READY') {
        results.push({ finding, repaired: false, pending: true });
        continue;
      }
      throw err;
    }
  }
  return { findings, results };
}

module.exports = {
  REQUIRED_INDEXES,
  assertReplicaSetHello,
  assertReplicaSet,
  indexSatisfies,
  verifyDeliveryIndexes,
  scanDeliveryConsistency,
  reconcileDeliveryConsistency,
  runInDeliveryTransaction
};
