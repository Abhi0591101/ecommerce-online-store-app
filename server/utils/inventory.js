const mongoose = require('mongoose');
const Product = require('../models/Product');
const StoreProductPricing = require('../models/StoreProductPricing');
const InventoryReservation = require('../models/InventoryReservation');
const InventoryLedger = require('../models/InventoryLedger');

const HOLD_MS = 10 * 60 * 1000; // 10 minutes
const RELEASING_STALE_MS = 2 * 60 * 1000;

const sessOpts = (session, extra = {}) => (session ? { ...extra, session } : { ...extra });

async function appendLedger({
  storeId,
  productId,
  delta,
  balanceAfter,
  reason,
  actorType = 'system',
  actorId = null,
  referenceType = '',
  referenceId = '',
  idempotencyKey = '',
  note = '',
  meta = null,
  session = null
}) {
  if (!idempotencyKey) {
    const doc = {
      storeId,
      productId,
      delta,
      balanceAfter,
      reason,
      actorType,
      actorId: actorId || undefined,
      referenceType,
      referenceId: String(referenceId || ''),
      note,
      meta,
      status: 'committed',
      committedAt: new Date()
    };
    if (session) {
      await InventoryLedger.create([doc], { session });
    } else {
      await InventoryLedger.create(doc);
    }
    return { ok: true, duplicate: false };
  }
  try {
    const doc = {
      storeId,
      productId,
      delta,
      balanceAfter,
      reason,
      actorType,
      actorId: actorId || undefined,
      referenceType,
      referenceId: String(referenceId || ''),
      idempotencyKey,
      note,
      meta,
      status: 'committed',
      committedAt: new Date()
    };
    if (session) {
      await InventoryLedger.create([doc], { session });
    } else {
      await InventoryLedger.create(doc);
    }
    return { ok: true, duplicate: false };
  } catch (err) {
    if (err && (err.code === 11000 || String(err.message || '').includes('E11000'))) {
      return { ok: true, duplicate: true };
    }
    throw err;
  }
}

/**
 * Revalidate catalog + stock without mutating inventory.
 */
async function validateCartInventory(storeId, items = []) {
  if (!storeId || !Array.isArray(items) || !items.length) {
    return { ok: false, message: 'storeId and items are required', lines: [] };
  }

  const lines = [];
  for (const item of items) {
    const productId = item.productId;
    const quantity = Math.max(1, Number(item.quantity) || 1);
    const name = item.productName || item.name || String(productId);

    if (!productId || !mongoose.isValidObjectId(productId)) {
      lines.push({ productId, name, ok: false, reason: 'invalid_product', available: 0 });
      continue;
    }

    const product = await Product.findById(productId).select(
      'name isActive approvalStatus status'
    );
    if (!product || product.isActive === false || product.status === 'inactive') {
      lines.push({ productId, name, ok: false, reason: 'unavailable', available: 0 });
      continue;
    }
    if ((product.approvalStatus || 'approved') !== 'approved') {
      lines.push({ productId, name, ok: false, reason: 'not_approved', available: 0 });
      continue;
    }

    const pricing = await StoreProductPricing.findOne({ storeId, productId });
    const available = Number(pricing?.stockQuantity) || 0;
    if (!pricing || pricing.isAvailable === false) {
      lines.push({ productId, name, ok: false, reason: 'unavailable', available: 0 });
      continue;
    }
    if (available < quantity) {
      lines.push({
        productId,
        name: product.name || name,
        ok: false,
        reason: 'out_of_stock',
        available,
        requested: quantity
      });
      continue;
    }

    lines.push({
      productId,
      name: product.name || name,
      ok: true,
      available,
      requested: quantity,
      price: pricing.price
    });
  }

  const bad = lines.find((l) => !l.ok);
  if (bad) {
    const msg =
      bad.reason === 'out_of_stock'
        ? `Out of stock: ${bad.name} (only ${bad.available} left)`
        : `Unavailable: ${bad.name}`;
    return { ok: false, message: msg, lines };
  }
  return { ok: true, lines };
}

/**
 * stockQuantity = sellable available units (holds already deducted).
 * Prefer crash-safe stockMutation when ledger.idempotencyKey is set (no session).
 */
async function reserveStockLine({
  storeId,
  productId,
  quantity,
  session = null,
  ledger = null
}) {
  const qty = Math.abs(Number(quantity) || 0);
  if (!qty) return null;
  if (!session && ledger?.idempotencyKey) {
    const { applyStockDelta } = require('./stockMutation');
    const res = await applyStockDelta({
      storeId,
      productId,
      delta: -qty,
      idempotencyKey: ledger.idempotencyKey,
      reason: ledger.reason || 'hold_reserve',
      actorType: ledger.actorType || 'system',
      actorId: ledger.actorId,
      referenceType: ledger.referenceType || '',
      referenceId: ledger.referenceId || ''
    });
    return res.ok ? res.pricing : null;
  }
  const pricing = await StoreProductPricing.findOneAndUpdate(
    {
      storeId,
      productId,
      isAvailable: true,
      stockQuantity: { $gte: qty }
    },
    { $inc: { stockQuantity: -qty, stockVersion: 1 } },
    sessOpts(session, { new: true })
  );
  if (pricing && ledger?.idempotencyKey) {
    await appendLedger({
      storeId,
      productId,
      delta: -qty,
      balanceAfter: pricing.stockQuantity,
      reason: ledger.reason || 'hold_reserve',
      actorType: ledger.actorType || 'system',
      actorId: ledger.actorId,
      referenceType: ledger.referenceType || '',
      referenceId: ledger.referenceId || '',
      idempotencyKey: ledger.idempotencyKey,
      session
    });
  }
  return pricing;
}

async function releaseStockLine({
  storeId,
  productId,
  quantity,
  session = null,
  ledger = null
}) {
  const qty = Math.abs(Number(quantity) || 0);
  if (!productId || !qty) return null;
  if (!session && ledger?.idempotencyKey) {
    const { applyStockDelta } = require('./stockMutation');
    const res = await applyStockDelta({
      storeId,
      productId,
      delta: qty,
      idempotencyKey: ledger.idempotencyKey,
      reason: ledger.reason || 'hold_release',
      actorType: ledger.actorType || 'system',
      actorId: ledger.actorId,
      referenceType: ledger.referenceType || '',
      referenceId: ledger.referenceId || ''
    });
    return res.pricing;
  }
  const pricing = await StoreProductPricing.findOneAndUpdate(
    { storeId, productId },
    { $inc: { stockQuantity: qty, stockVersion: 1 } },
    sessOpts(session, { new: true })
  );
  if (pricing && ledger?.idempotencyKey) {
    const written = await appendLedger({
      storeId,
      productId,
      delta: qty,
      balanceAfter: pricing.stockQuantity,
      reason: ledger.reason || 'hold_release',
      actorType: ledger.actorType || 'system',
      actorId: ledger.actorId,
      referenceType: ledger.referenceType || '',
      referenceId: ledger.referenceId || '',
      idempotencyKey: ledger.idempotencyKey,
      session
    });
    if (written.duplicate) {
      await StoreProductPricing.findOneAndUpdate(
        { storeId, productId },
        { $inc: { stockQuantity: -qty, stockVersion: 1 } },
        sessOpts(session, { new: true })
      );
    }
  }
  return pricing;
}

async function releaseOrderStock(order, session = null, opts = {}) {
  const storeId = order.storeId?._id || order.storeId;
  const items = Array.isArray(order.items) ? order.items : [];
  const orderId = String(order._id || opts.referenceId || '');
  for (const item of items) {
    await releaseStockLine({
      storeId,
      productId: item.productId,
      quantity: item.quantity,
      session,
      ledger: {
        reason: 'order_cancel_restore',
        referenceType: 'order',
        referenceId: orderId,
        idempotencyKey: `order_restore:${orderId}:${item.productId}`,
        actorType: opts.actorType || 'system',
        actorId: opts.actorId
      }
    });
  }
}

async function createInventoryHold({
  storeId,
  items = [],
  customerPhone = '',
  customerId = null,
  paymentAttemptId = null,
  checkoutTokenHash = '',
  ttlMs = HOLD_MS,
  session = null
}) {
  const check = await validateCartInventory(storeId, items);
  if (!check.ok) {
    const err = new Error(check.message);
    err.statusCode = 409;
    err.lines = check.lines;
    throw err;
  }

  const reserved = [];
  let holdDoc = null;
  try {
    // Create hold shell first so we have an id for ledger keys
    const shell = {
      storeId,
      items: [],
      status: 'held',
      expiresAt: new Date(Date.now() + ttlMs),
      customerPhone: String(customerPhone || ''),
      customerId: customerId || undefined,
      checkoutTokenHash: checkoutTokenHash || '',
      paymentAttemptId: paymentAttemptId || undefined,
      stockRestoreComplete: false
    };
    if (session) {
      const [created] = await InventoryReservation.create([shell], { session });
      holdDoc = created;
    } else {
      holdDoc = await InventoryReservation.create(shell);
    }

    for (const item of items) {
      const quantity = Math.max(1, Number(item.quantity) || 1);
      const productId = item.productId;
      const pricing = await reserveStockLine({
        storeId,
        productId,
        quantity,
        session,
        ledger: {
          reason: 'hold_reserve',
          referenceType: 'reservation',
          referenceId: String(holdDoc._id),
          idempotencyKey: `hold_reserve:${holdDoc._id}:${productId}`
        }
      });
      if (!pricing) {
        const err = new Error(
          `Out of stock: ${item.productName || item.name || productId}`
        );
        err.statusCode = 409;
        throw err;
      }
      reserved.push({
        productId,
        quantity,
        productName: item.productName || item.name || ''
      });
    }

    holdDoc.items = reserved;
    await holdDoc.save(sessOpts(session));
    return holdDoc;
  } catch (err) {
    // Compensate partial reserves
    for (const row of reserved) {
      try {
        await releaseStockLine({
          storeId,
          productId: row.productId,
          quantity: row.quantity,
          session,
          ledger: {
            reason: 'compensation',
            referenceType: 'reservation',
            referenceId: holdDoc ? String(holdDoc._id) : 'partial',
            idempotencyKey: holdDoc
              ? `hold_comp:${holdDoc._id}:${row.productId}`
              : `hold_comp_partial:${storeId}:${row.productId}:${Date.now()}`
          }
        });
      } catch {
        /* continue compensating */
      }
    }
    if (holdDoc?._id) {
      try {
        await InventoryReservation.deleteOne({ _id: holdDoc._id, status: 'held' });
      } catch {
        /* ignore */
      }
    }
    throw err;
  }
}

/**
 * Atomic claim held → releasing, restore stock with ledger idempotency, then released/expired.
 * Safe under multi-instance expire jobs and duplicate release calls.
 */
async function releaseInventoryHold(reservationId, reason = 'released') {
  if (!reservationId || !mongoose.isValidObjectId(reservationId)) {
    return { ok: false, reason: 'invalid_id' };
  }

  const finalStatus = reason === 'expired' ? 'expired' : 'released';

  // Never release confirmed / already terminal
  const workerId = `w_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const claimed = await InventoryReservation.findOneAndUpdate(
    {
      _id: reservationId,
      status: 'held',
      $or: [{ orderId: null }, { orderId: { $exists: false } }]
    },
    {
      $set: {
        status: 'releasing',
        releaseReason: reason,
        releaseStartedAt: new Date(),
        releaseWorkerId: workerId
      }
    },
    { new: true }
  );

  if (!claimed) {
    // Crash recovery: reclaim stuck releasing with no worker / stale worker
    const stuck = await InventoryReservation.findOneAndUpdate(
      {
        _id: reservationId,
        status: 'releasing',
        stockRestoreComplete: { $ne: true },
        $or: [
          { releaseWorkerId: '' },
          { releaseWorkerId: null },
          { releaseStartedAt: { $lte: new Date(Date.now() - RELEASING_STALE_MS) } }
        ]
      },
      {
        $set: {
          releaseWorkerId: `retry_${Date.now()}_${Math.random().toString(16).slice(2)}`,
          releaseStartedAt: new Date()
        }
      },
      { new: true }
    );
    if (stuck) {
      return finishReleaseRestore(
        stuck,
        stuck.releaseReason === 'expired' ? 'expired' : 'released'
      );
    }
    const current = await InventoryReservation.findById(reservationId);
    return { ok: true, skipped: true, hold: current, reason: current?.status || 'not_found' };
  }

  return finishReleaseRestore(claimed, finalStatus);
}

async function finishReleaseRestore(hold, finalStatus) {
  // Single worker claim — concurrent finishers must not all restore
  const workerId = `w_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const worker = await InventoryReservation.findOneAndUpdate(
    {
      _id: hold._id,
      status: 'releasing',
      stockRestoreComplete: { $ne: true },
      $or: [{ releaseWorkerId: '' }, { releaseWorkerId: null }, { releaseWorkerId: hold.releaseWorkerId }]
    },
    { $set: { releaseWorkerId: workerId } },
    { new: true }
  );
  if (!worker || worker.releaseWorkerId !== workerId) {
    const current = await InventoryReservation.findById(hold._id);
    return { ok: true, skipped: true, hold: current, reason: 'worker_lost' };
  }

  const storeId = worker.storeId;
  const holdId = String(worker._id);
  for (const item of worker.items || []) {
    await releaseStockLine({
      storeId,
      productId: item.productId,
      quantity: item.quantity,
      ledger: {
        reason: finalStatus === 'expired' ? 'hold_expire' : 'hold_release',
        referenceType: 'reservation',
        referenceId: holdId,
        idempotencyKey: `hold_restore:${holdId}:${item.productId}`
      }
    });
  }

  const done = await InventoryReservation.findOneAndUpdate(
    { _id: worker._id, status: 'releasing', releaseWorkerId: workerId },
    {
      $set: {
        status: finalStatus,
        releasedAt: new Date(),
        stockRestoreComplete: true
      }
    },
    { new: true }
  );
  return { ok: true, hold: done || worker, released: !!done };
}

/**
 * Active hold check. Does NOT auto-release on read of expired —
 * caller should invoke releaseInventoryHold explicitly to avoid TOCTOU with confirm.
 */
async function assertHoldActive(reservationId, storeId = null, opts = {}) {
  if (!reservationId || !mongoose.isValidObjectId(reservationId)) {
    return { ok: false, reason: 'missing' };
  }
  const hold = await InventoryReservation.findById(reservationId);
  if (!hold) return { ok: false, reason: 'not_found' };
  if (hold.status === 'confirmed') return { ok: true, hold, already: true };
  if (hold.status !== 'held') return { ok: false, reason: hold.status, hold };
  if (storeId && String(hold.storeId) !== String(storeId)) {
    return { ok: false, reason: 'store_mismatch', hold };
  }

  // Ownership: never authorize by phone alone
  if (opts.requireOwnership !== false) {
    const { verifyHoldOwnership } = require('./checkoutOwnership');
    const own = verifyHoldOwnership(hold, {
      customerId: opts.customerId,
      checkoutToken: opts.checkoutToken,
      authUserId: opts.authUserId
    });
    if (!own.ok) return { ok: false, reason: own.reason, hold };
  }

  if (hold.expiresAt && hold.expiresAt.getTime() < Date.now()) {
    return { ok: false, reason: 'expired', hold };
  }
  // Optional item match
  if (Array.isArray(opts.items) && opts.items.length) {
    const byId = new Map((hold.items || []).map((i) => [String(i.productId), i.quantity]));
    for (const it of opts.items) {
      const q = byId.get(String(it.productId));
      if (q == null || Number(q) < Number(it.quantity || 1)) {
        return { ok: false, reason: 'items_mismatch', hold };
      }
    }
  }
  return { ok: true, hold };
}

/**
 * Atomic confirm: held → confirmed. Never confirm expired/releasing.
 * Extends protection from expiry job.
 */
async function confirmInventoryHold(reservationId, orderId = null, session = null) {
  if (!reservationId || !mongoose.isValidObjectId(reservationId)) {
    return { ok: false, reason: 'missing' };
  }

  const existing = await InventoryReservation.findById(reservationId).session(
    session || null
  );
  if (!existing) return { ok: false, reason: 'not_found' };
  if (existing.status === 'confirmed') {
    if (orderId && !existing.orderId) {
      existing.orderId = orderId;
      await existing.save(sessOpts(session));
    }
    return { ok: true, hold: existing, already: true };
  }
  if (existing.status !== 'held') {
    return { ok: false, reason: existing.status, hold: existing };
  }
  if (existing.expiresAt && existing.expiresAt.getTime() < Date.now()) {
    return { ok: false, reason: 'expired', hold: existing };
  }

  const updated = await InventoryReservation.findOneAndUpdate(
    {
      _id: reservationId,
      status: 'held',
      $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
    },
    {
      $set: {
        status: 'confirmed',
        confirmedAt: new Date(),
        ...(orderId ? { orderId } : {})
      }
    },
    sessOpts(session, { new: true })
  );

  if (!updated) {
    const again = await InventoryReservation.findById(reservationId);
    if (again?.status === 'confirmed') return { ok: true, hold: again, already: true };
    return { ok: false, reason: again?.status || 'confirm_race', hold: again };
  }
  return { ok: true, hold: updated };
}

/**
 * Expire stale holds. Never touches confirmed or holds with orderId.
 * Also resumes stuck `releasing` rows.
 */
async function expireStaleReservations() {
  const now = new Date();
  let n = 0;

  // Resume crash mid-release
  const stuck = await InventoryReservation.find({
    status: 'releasing',
    stockRestoreComplete: { $ne: true },
    releaseStartedAt: { $lte: new Date(Date.now() - RELEASING_STALE_MS) }
  }).limit(50);
  for (const hold of stuck) {
    await finishReleaseRestore(
      hold,
      hold.releaseReason === 'expired' ? 'expired' : 'released'
    );
    n += 1;
  }

  const stale = await InventoryReservation.find({
    status: 'held',
    expiresAt: { $lte: now },
    $or: [{ orderId: null }, { orderId: { $exists: false } }]
  }).limit(100);

  for (const hold of stale) {
    // Skip if a placed order already references this reservation
    if (hold.orderId) continue;
    const Order = require('../models/Order');
    const linked = await Order.findOne({
      reservationId: hold._id,
      status: { $nin: ['cancelled', 'rejected'] }
    })
      .select('_id')
      .lean();
    if (linked) {
      // Recover: confirm orphan held→confirmed
      await confirmInventoryHold(hold._id, linked._id);
      continue;
    }
    const res = await releaseInventoryHold(hold._id, 'expired');
    if (res.released) n += 1;
  }
  return n;
}

/**
 * Durable recovery: confirm holds still `held` but order exists.
 */
async function reconcileOrphanHeldOrders() {
  const Order = require('../models/Order');
  const orders = await Order.find({
    reservationId: { $ne: null },
    status: { $nin: ['cancelled', 'rejected'] },
    createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
  })
    .select('_id reservationId')
    .limit(200)
    .lean();

  let n = 0;
  for (const o of orders) {
    if (!o.reservationId) continue;
    const hold = await InventoryReservation.findById(o.reservationId);
    if (hold && hold.status === 'held') {
      const conf = await confirmInventoryHold(o.reservationId, o._id);
      if (conf.ok) n += 1;
    }
  }
  return n;
}

module.exports = {
  HOLD_MS,
  validateCartInventory,
  reserveStockLine,
  releaseStockLine,
  releaseOrderStock,
  createInventoryHold,
  releaseInventoryHold,
  assertHoldActive,
  confirmInventoryHold,
  expireStaleReservations,
  reconcileOrphanHeldOrders,
  appendLedger
};
