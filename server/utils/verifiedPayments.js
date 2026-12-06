/**
 * Razorpay payments verified via signature / webhook.
 * Memory cache + Mongo persistence so server restart does not lose verification (#14).
 */
const VerifiedPayment = require('../models/VerifiedPayment');

const mem = new Map();
const TTL_MS = 30 * 60 * 1000;

const pruneMem = () => {
  const now = Date.now();
  for (const [id, row] of mem.entries()) {
    if (now - row.at > TTL_MS) mem.delete(id);
  }
};

const toMeta = (doc) => {
  if (!doc || doc.used) return null;
  return {
    at: doc.updatedAt ? new Date(doc.updatedAt).getTime() : Date.now(),
    used: false,
    amountPaise: doc.amountPaise != null ? Number(doc.amountPaise) : null,
    orderId: doc.razorpayOrderId || '',
    method: doc.method || ''
  };
};

const markVerified = (paymentId, meta = {}) => {
  if (!paymentId) return;
  pruneMem();
  const id = String(paymentId);
  const row = {
    at: Date.now(),
    used: false,
    amountPaise: meta.amountPaise != null ? Number(meta.amountPaise) : null,
    orderId: meta.orderId || '',
    method: meta.method || ''
  };
  mem.set(id, row);

  // Fire-and-forget durable write (idempotent)
  VerifiedPayment.findOneAndUpdate(
    { paymentId: id },
    {
      $setOnInsert: {
        paymentId: id,
        used: false
      },
      $set: {
        razorpayOrderId: meta.orderId || '',
        amountPaise: row.amountPaise,
        method: row.method || '',
        source: meta.source || 'unknown'
      }
    },
    { upsert: true, new: true }
  ).catch((err) => {
    console.warn('[payments] persist verified failed:', err.message);
  });
};

/** Sync helper used by peek/consume when memory miss after restart */
const loadFromDb = async (paymentId) => {
  try {
    const doc = await VerifiedPayment.findOne({ paymentId: String(paymentId || '') }).lean();
    const meta = toMeta(doc);
    if (meta) {
      mem.set(String(paymentId), { ...meta, at: Date.now() });
    }
    return meta;
  } catch {
    return null;
  }
};

const peekVerified = (paymentId) => {
  pruneMem();
  const row = mem.get(String(paymentId || ''));
  if (row && !row.used) return row;
  return null;
};

/** Async peek — use when restart-safe check is required */
const peekVerifiedAsync = async (paymentId) => {
  const hit = peekVerified(paymentId);
  if (hit) return hit;
  return loadFromDb(paymentId);
};

const consumeVerified = (paymentId, amountRupees) => {
  pruneMem();
  const id = String(paymentId || '');
  const row = mem.get(id);
  if (!row || row.used) return null;
  if (row.amountPaise != null && amountRupees != null) {
    const expected = Math.round(Number(amountRupees) * 100);
    if (Math.abs(expected - row.amountPaise) > 1) return null;
  }
  row.used = true;
  mem.set(id, row);
  VerifiedPayment.updateOne(
    { paymentId: id, used: false },
    { $set: { used: true, usedAt: new Date() } }
  ).catch(() => {});
  return row;
};

const consumeVerifiedAsync = async (paymentId, amountRupees) => {
  const id = String(paymentId || '');
  let row = mem.get(id);
  if (!row || row.used) {
    row = await loadFromDb(id);
  }
  if (!row || row.used) return null;
  if (row.amountPaise != null && amountRupees != null) {
    const expected = Math.round(Number(amountRupees) * 100);
    if (Math.abs(expected - row.amountPaise) > 1) return null;
  }
  row.used = true;
  mem.set(id, row);
  await VerifiedPayment.updateOne(
    { paymentId: id, used: false },
    { $set: { used: true, usedAt: new Date() } }
  );
  return row;
};

const requireFeePayment = (paymentId, expectedAmountInr) => {
  const expected = Number(expectedAmountInr);
  if (!Number.isFinite(expected) || expected <= 0) {
    return { ok: true, skipped: true, paymentId: '', meta: null };
  }
  const id = String(paymentId || '').trim();
  if (!id) {
    return {
      ok: false,
      message: 'Razorpay payment is required. Complete online payment first.'
    };
  }
  const meta = peekVerified(id);
  if (!meta) {
    return {
      ok: false,
      message: 'Payment not verified. Pay again via Razorpay and retry.'
    };
  }
  if (
    meta.amountPaise != null &&
    Math.abs(meta.amountPaise - Math.round(expected * 100)) > 500
  ) {
    return {
      ok: false,
      message: `Paid amount does not match required fee ₹${expected}`
    };
  }
  return { ok: true, paymentId: id, meta };
};

module.exports = {
  markVerified,
  consumeVerified,
  consumeVerifiedAsync,
  peekVerified,
  peekVerifiedAsync,
  requireFeePayment
};
