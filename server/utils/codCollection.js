/**
 * Explicit COD confirmation. Completion does not call this.
 * One posting per order, then a conditional paid mark and one liability increment.
 */
const mongoose = require('mongoose');
const Order = require('../models/Order');
const FinancialPosting = require('../models/FinancialPosting');
const { fulfillmentMethod, isOnlinePaid } = require('./codSafety');

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

function queryOptions(session) {
  return session ? { session } : {};
}

async function findOne(model, filter, session) {
  const query = model.findOne(filter);
  if (session) query.session(session);
  return query;
}

async function resolveCodCollector(order, session) {
  const method = fulfillmentMethod(order);
  if (method === 'japto') {
    const Delivery = require('../models/Delivery');
    const delivery = await findOne(Delivery, { orderId: order._id }, session);
    if (!delivery?.driverId || delivery.status !== 'delivered') {
      return { ok: false, status: 409, message: 'No assigned rider for this COD order' };
    }
    return { ok: true, method, collectorId: delivery.driverId, role: 'driver' };
  }
  if (method === 'seller_own' || method === 'pickup') {
    const Store = require('../models/Store');
    const storeId = order.storeId?._id || order.storeId;
    const store = await findOne(Store, { _id: storeId }, session);
    if (!store?.ownerId) {
      return { ok: false, status: 409, message: 'No store owner for this COD order' };
    }
    return { ok: true, method, collectorId: store.ownerId, role: 'store_owner' };
  }
  return { ok: false, status: 409, message: 'COD collector is not set for this order' };
}

function collectionKey(orderId) {
  return `cod-collection:${orderId}`;
}

function refusesCash(order) {
  const mode = String(order.paymentMode || '').toUpperCase();
  if (mode !== 'COD' || isOnlinePaid(order) || order.razorpayPaymentId) {
    return 'Online-paid orders do not collect cash';
  }
  if (order.paymentStatus === 'refunded' || order.paymentStatus === 'failed') {
    return 'This order cannot collect cash';
  }
  return '';
}

async function applyCodCollection(posting, session) {
  const order = await findOne(Order, { _id: posting.orderId }, session);
  if (!order) return false;
  const terminal = order.status === 'cancelled' || order.status === 'rejected';
  const amount = round2(order.grandTotal);
  const eligible =
    !terminal &&
    order.status === 'completed' &&
    !refusesCash(order) &&
    Number.isFinite(amount) &&
    round2(posting.amount) === amount;
  const resolved = eligible ? await resolveCodCollector(order, session) : null;
  const collectorOk = resolved?.ok && String(resolved.collectorId) === String(posting.targetId);
  if (!eligible || !collectorOk) {
    if (!session && (terminal || refusesCash(order))) {
      const holder = await findOne(
        require('../models/User'),
        { _id: posting.targetId, codCollectionKeys: posting.idempotencyKey },
        null
      );
      if (!holder) {
        await FinancialPosting.deleteOne({ _id: posting._id, status: 'pending' });
      }
    }
    return false;
  }

  const key = posting.idempotencyKey;
  await Order.updateOne(
    {
      _id: order._id,
      paymentMode: 'COD',
      paymentStatus: 'pending',
      status: 'completed'
    },
    {
      $set: {
        paymentStatus: 'paid',
        codCollectedBy: posting.targetId,
        codCollectedAt: new Date()
      }
    },
    queryOptions(session)
  );
  const paidByCollector = await findOne(
    Order,
    {
      _id: order._id,
      paymentMode: 'COD',
      paymentStatus: 'paid',
      status: 'completed',
      codCollectedBy: posting.targetId
    },
    session
  );
  if (!paidByCollector) return false;

  const User = require('../models/User');
  const updated = await User.updateOne(
    { _id: posting.targetId, codCollectionKeys: { $ne: key } },
    { $inc: { codCollected: amount }, $addToSet: { codCollectionKeys: key } },
    queryOptions(session)
  );
  if (updated.matchedCount === 1) return true;
  return Boolean(
    await findOne(User, { _id: posting.targetId, codCollectionKeys: key }, session)
  );
}

async function authorizeCodCollector(order, actor) {
  const method = fulfillmentMethod(order);
  if (method === 'japto') {
    const Delivery = require('../models/Delivery');
    const delivery = await Delivery.findOne({ orderId: order._id });
    if (!delivery?.driverId || !['reached_customer', 'delivered'].includes(delivery.status)) {
      return { ok: false, status: 409, message: 'No assigned rider for this COD order' };
    }
    if (String(delivery.driverId) !== String(actor._id)) {
      return { ok: false, status: 403, message: 'Only the assigned rider can collect this COD payment' };
    }
    if (delivery.status !== 'delivered' && order.status !== 'completed' && delivery.status !== 'reached_customer') {
      return { ok: false, status: 409, message: 'No assigned rider for this COD order' };
    }
    return { ok: true, method, collectorId: delivery.driverId, role: 'driver', delivery };
  }
  const resolved = await resolveCodCollector(order);
  if (!resolved.ok) return resolved;
  if (String(actor._id) !== String(resolved.collectorId)) {
    return { ok: false, status: 403, message: 'Only the store owner can collect this COD payment' };
  }
  if (order.status !== 'completed') {
    const { completionBlock } = require('./fulfillmentExclusive');
    const block = completionBlock(order, null);
    if (block && !block.already) return { ok: false, status: block.status, message: block.message };
  }
  return { ...resolved, delivery: null };
}

async function finishForCash(order, auth, actor) {
  const Delivery = require('../models/Delivery');
  if (order.status === 'completed') {
    const delivery = auth.delivery || (await Delivery.findOne({ orderId: order._id }));
    return { ok: true, already: true, order, delivery };
  }
  if (auth.method === 'japto') {
    const { completeAssignedDelivery } = require('./fulfillmentExclusive');
    const done = await completeAssignedDelivery({ deliveryId: auth.delivery._id, riderId: actor._id });
    if (!done.ok) return done;
    return { ok: true, order: done.order, delivery: done.delivery };
  }

  const delivery = await Delivery.findOne({ orderId: order._id });
  const { completionBlock } = require('./fulfillmentExclusive');
  const block = completionBlock(order, delivery);
  if (block?.already) return { ok: true, already: true, order, delivery };
  if (block) return { ok: false, status: block.status, message: block.message };
  if (order.orderType === 'pickup' || order.fulfillmentLock === 'pickup') {
    const riderLocked = new Set([
      'accepted',
      'reached_pickup',
      'picked_up',
      'on_the_way',
      'reached_customer',
      'delivered'
    ]);
    if (delivery && riderLocked.has(delivery.status)) {
      return {
        ok: false,
        status: 409,
        message: 'Customer pickup cannot be confirmed while a rider assignment is active'
      };
    }
    if (delivery && (delivery.status === 'offered' || delivery.status === 'assigned')) {
      await Delivery.updateOne(
        { _id: delivery._id },
        { $set: { status: 'cancelled' }, $push: { statusHistory: { status: 'cancelled', at: new Date() } } }
      );
    }
  }
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: order.status },
    { $set: { status: 'completed' } },
    { new: true }
  );
  if (!updated) {
    const fresh = await Order.findById(order._id);
    if (fresh?.status === 'completed') return { ok: true, already: true, order: fresh, delivery };
    return { ok: false, status: 409, message: 'Order status changed concurrently — refresh and retry' };
  }
  return { ok: true, order: updated, delivery };
}

async function confirmOrderCodCollection({ orderId, actor, amount, otp }) {
  if (!actor?._id) return { ok: false, status: 401, message: 'Authentication required' };
  if (!mongoose.isValidObjectId(orderId)) {
    return { ok: false, status: 404, message: 'Order not found' };
  }
  const order = await Order.findById(orderId);
  if (!order) return { ok: false, status: 404, message: 'Order not found' };

  if (order.status === 'cancelled' || order.status === 'rejected') {
    return { ok: false, status: 409, message: 'Cannot collect cash on a cancelled order' };
  }
  const cashBlock = refusesCash(order);
  if (cashBlock) return { ok: false, status: 409, message: cashBlock };
  if (order.paymentStatus === 'paid') {
    const existing = await FinancialPosting.findOne({ idempotencyKey: collectionKey(order._id) });
    if (existing?.status === 'applied' && String(existing.targetId) === String(actor._id)) {
      return {
        ok: true,
        data: {
          already: true,
          amount: round2(existing.amount),
          paymentStatus: 'paid',
          codCollectedBy: existing.targetId
        }
      };
    }
    return { ok: false, status: 409, message: 'This order is already marked paid' };
  }

  const total = round2(order.grandTotal);
  if (!Number.isFinite(total)) {
    return { ok: false, status: 409, message: 'COD amount does not match the order total' };
  }
  if (amount !== undefined && amount !== null && amount !== '') {
    const sent = round2(amount);
    if (!Number.isFinite(Number(amount)) || sent !== total) {
      return { ok: false, status: 409, message: 'COD amount does not match the order total' };
    }
  }

  const auth = await authorizeCodCollector(order, actor);
  if (!auth.ok) return auth;
  if (auth.method === 'japto') {
    if (otp == null || String(otp).trim() === '') {
      return { ok: false, status: 400, message: 'Delivery OTP is required' };
    }
    if (String(otp).trim() !== String(order.otpCode).trim()) {
      return { ok: false, status: 400, message: 'Incorrect OTP — delivery not completed' };
    }
  }

  const finished = await finishForCash(order, auth, actor);
  if (!finished.ok) return finished;
  const ready = await Order.findById(order._id);
  if (!ready || ready.status !== 'completed') {
    return { ok: false, status: 409, message: 'COD collection could not be recorded' };
  }
  const { postCodCollection, postDeliveryFinancials } = require('./financialPosting');
  await postDeliveryFinancials({ order: ready, delivery: finished.delivery });
  const posted = await postCodCollection(ready, auth.collectorId, auth.method);
  if (!posted || posted.pending) {
    const again = await Order.findById(order._id);
    if (again && (again.status === 'cancelled' || again.status === 'rejected')) {
      return { ok: false, status: 409, message: 'Cannot collect cash on a cancelled order' };
    }
    return { ok: false, status: 409, message: 'COD collection could not be recorded' };
  }
  const saved = await Order.findById(order._id);
  return {
    ok: true,
    data: {
      already: Boolean(posted.already),
      amount: round2(posted.posting?.amount),
      paymentStatus: saved.paymentStatus,
      codCollectedBy: saved.codCollectedBy
    }
  };
}

module.exports = {
  resolveCodCollector,
  applyCodCollection,
  confirmOrderCodCollection
};
