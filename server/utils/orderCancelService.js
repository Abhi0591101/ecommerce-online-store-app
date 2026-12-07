const Order = require('../models/Order');
const { releaseOrderStock } = require('./inventory');
const { enqueueRefund } = require('./refundService');

const TERMINAL = new Set(['cancelled', 'rejected', 'completed']);
const SHIPPED_LIKE = new Set(['out_for_delivery', 'completed']);
/** Statuses where physical goods may have left — block automatic restock */
const BLOCK_RESTOCK = new Set(['out_for_delivery', 'completed']);

const ALLOWED_TRANSITIONS = {
  placed: new Set(['accepted', 'packing', 'ready_for_pickup', 'cancelled', 'rejected']),
  accepted: new Set(['packing', 'ready_for_pickup', 'out_for_delivery', 'cancelled', 'rejected']),
  packing: new Set(['ready_for_pickup', 'out_for_delivery', 'cancelled', 'rejected']),
  ready_for_pickup: new Set(['completed', 'cancelled', 'rejected', 'out_for_delivery']),
  out_for_delivery: new Set(['completed', 'cancelled']), // cancel → blocked restock
  completed: new Set([]),
  cancelled: new Set([]),
  rejected: new Set([])
};

function canTransition(from, to) {
  if (from === to) return true;
  const allowed = ALLOWED_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.has(to);
}

/**
 * Atomically claim inventory restore for an order.
 * Uses inventoryRestoreStatus state machine — not a lone boolean.
 */
async function claimInventoryRestore(orderId) {
  return Order.findOneAndUpdate(
    {
      _id: orderId,
      inventoryRestoreStatus: { $in: ['none', 'pending'] },
      status: { $in: ['cancelled', 'rejected'] }
    },
    {
      $set: {
        inventoryRestoreStatus: 'pending',
        inventoryRestoreIdempotencyKey: `restore:${orderId}`
      }
    },
    { new: true }
  );
}

async function markInventoryRestored(orderId) {
  return Order.findOneAndUpdate(
    {
      _id: orderId,
      inventoryRestoreStatus: 'pending'
    },
    {
      $set: {
        inventoryRestoreStatus: 'restored',
        inventoryRestoredAt: new Date()
      }
    },
    { new: true }
  );
}

async function markInventoryBlockedPendingReturn(orderId) {
  return Order.findOneAndUpdate(
    { _id: orderId, inventoryRestoreStatus: { $in: ['none', 'pending'] } },
    {
      $set: {
        inventoryRestoreStatus: 'blocked_pending_return',
        inventoryRestoreIdempotencyKey: `blocked:${orderId}`
      }
    },
    { new: true }
  );
}

/**
 * Shared cancel / reject with exactly-once eligible stock restore.
 */
async function cancelOrderAndRestore({
  orderId,
  toStatus = 'cancelled',
  actorType = 'system',
  actorId = null,
  reason = '',
  adminNote = '',
  force = false
}) {
  if (!['cancelled', 'rejected'].includes(toStatus)) {
    const err = new Error('toStatus must be cancelled or rejected');
    err.statusCode = 400;
    throw err;
  }

  const order = await Order.findById(orderId);
  if (!order) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }

  const prev = order.status;
  if (TERMINAL.has(prev) && prev !== toStatus) {
    if (prev === 'cancelled' || prev === 'rejected') {
      return { ok: true, order, already: true, stock: order.inventoryRestoreStatus };
    }
    const err = new Error(`Cannot cancel order in status: ${prev}`);
    err.statusCode = 400;
    throw err;
  }

  if (!force && !canTransition(prev, toStatus) && prev !== toStatus) {
    // Allow cancel from most pre-ship states even if table incomplete
    if (SHIPPED_LIKE.has(prev) && toStatus === 'cancelled') {
      // allowed with blocked restock
    } else if (!['placed', 'accepted', 'packing', 'ready_for_pickup'].includes(prev)) {
      const err = new Error(`Invalid transition ${prev} → ${toStatus}`);
      err.statusCode = 400;
      throw err;
    }
  }

  // Atomic status transition — prevent ship+cancel race
  const transitioned = await Order.findOneAndUpdate(
    {
      _id: orderId,
      status: { $nin: ['completed', 'cancelled', 'rejected'] }
    },
    {
      $set: {
        status: toStatus,
        ...(reason
          ? {
              'cancellationRequest.requested': true,
              'cancellationRequest.status': 'approved',
              'cancellationRequest.reason': reason,
              'cancellationRequest.decidedAt': new Date(),
              'cancellationRequest.adminNote': adminNote || ''
            }
          : {})
      }
    },
    { new: true }
  );

  if (!transitioned) {
    const latest = await Order.findById(orderId);
    if (latest && (latest.status === 'cancelled' || latest.status === 'rejected')) {
      return { ok: true, order: latest, already: true, stock: latest.inventoryRestoreStatus };
    }
    const err = new Error(
      `Cancel lost race with concurrent status change (was ${prev}, now ${latest?.status})`
    );
    err.statusCode = 409;
    throw err;
  }

  // Restock policy
  const priorStatus = prev;
  if (BLOCK_RESTOCK.has(priorStatus) || transitioned.status === 'cancelled' && BLOCK_RESTOCK.has(priorStatus)) {
    if (BLOCK_RESTOCK.has(priorStatus)) {
      await markInventoryBlockedPendingReturn(transitioned._id);
      // Refund workflow for paid orders — money may still need return; stock waits physical RTO
      if (transitioned.paymentStatus === 'paid' && transitioned.razorpayPaymentId) {
        await enqueueRefund({
          paymentId: transitioned.razorpayPaymentId,
          razorpayOrderId: transitioned.razorpayOrderId,
          orderId: transitioned._id,
          reason: reason || 'Cancelled after shipment — refund; stock pending return'
        });
      } else if (transitioned.paymentStatus === 'paid') {
        transitioned.refundStatus = 'requested';
        await transitioned.save();
      }
      const fresh = await Order.findById(transitioned._id);
      return {
        ok: true,
        order: fresh,
        stock: 'blocked_pending_return',
        message: 'Cancelled — stock restore blocked until physical return verified'
      };
    }
  }

  // Eligible restore (pre-ship)
  const claimed = await claimInventoryRestore(transitioned._id);
  if (!claimed) {
    const fresh = await Order.findById(transitioned._id);
    return {
      ok: true,
      order: fresh,
      already: true,
      stock: fresh?.inventoryRestoreStatus
    };
  }

  try {
    await releaseOrderStock(claimed, null, { actorType, actorId });
    await markInventoryRestored(claimed._id);
  } catch (err) {
    // Leave pending for reconciliation job
    console.error('[inventory] restore failed, left pending:', err.message);
    try {
      const { pushAdminAlert } = require('./adminAlerts');
      await pushAdminAlert({
        type: 'inventory_restore_failed',
        title: 'Stock restore pending',
        body: `Order ${claimed.orderNumber}: ${err.message}`,
        entityType: 'order',
        entityId: claimed._id,
        linkTab: 'orders',
        dedupeKey: `inv_restore:${claimed._id}`
      });
    } catch {
      /* ignore */
    }
    const fresh = await Order.findById(claimed._id);
    return { ok: true, order: fresh, stock: 'pending', restoreError: err.message };
  }

  if (claimed.paymentStatus === 'paid' && claimed.razorpayPaymentId) {
    await enqueueRefund({
      paymentId: claimed.razorpayPaymentId,
      razorpayOrderId: claimed.razorpayOrderId,
      orderId: claimed._id,
      reason: reason || `Order ${toStatus}`
    });
  } else if (claimed.paymentStatus === 'paid') {
    await Order.updateOne({ _id: claimed._id }, { $set: { refundStatus: 'requested' } });
  }

  const fresh = await Order.findById(claimed._id);
  return { ok: true, order: fresh, stock: 'restored' };
}

/**
 * Resume pending restores after crash.
 */
async function reconcilePendingInventoryRestores() {
  const pending = await Order.find({
    inventoryRestoreStatus: 'pending',
    status: { $in: ['cancelled', 'rejected'] }
  })
    .limit(50)
    .lean();

  let n = 0;
  for (const o of pending) {
    try {
      await releaseOrderStock(o, null, { actorType: 'system' });
      await markInventoryRestored(o._id);
      n += 1;
    } catch (err) {
      console.warn('[inventory] reconcile restore failed', o._id, err.message);
    }
  }
  return n;
}

module.exports = {
  canTransition,
  cancelOrderAndRestore,
  claimInventoryRestore,
  markInventoryRestored,
  markInventoryBlockedPendingReturn,
  reconcilePendingInventoryRestores,
  BLOCK_RESTOCK,
  ALLOWED_TRANSITIONS,
  TERMINAL,
  SHIPPED_LIKE
};
