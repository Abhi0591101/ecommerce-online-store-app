const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Store = require('../models/Store');
const Delivery = require('../models/Delivery');
const ReturnRequest = require('../models/ReturnRequest');
const ReturnLineHold = require('../models/ReturnLineHold');
const ReturnEvidence = require('../models/ReturnEvidence');
const { WINDOWS } = require('./returnPolicy');
const { toLocalUploadPath, UPLOADS_ROOT } = require('./uploadsPath');

const REASONS = new Set(['damaged', 'wrong', 'defective', 'unwanted']);
const COMPLAINT_REASONS = new Set(['damaged', 'wrong', 'defective']);
const PHOTO_REASONS = new Set(['damaged', 'wrong']);
const EVIDENCE_RE = /^\/api\/media\/return-evidence\/[A-Za-z0-9._-]+$/;

function requestError(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

function confirmedDeliveryAt(delivery) {
  const times = [];
  if (delivery?.otpVerifiedAt) times.push(new Date(delivery.otpVerifiedAt));
  for (const row of delivery?.statusHistory || []) {
    if (row?.status === 'delivered' && row.at) times.push(new Date(row.at));
  }
  const valid = times.filter((value) => !Number.isNaN(value.getTime()));
  if (!valid.length) return null;
  return new Date(Math.min(...valid.map((value) => value.getTime())));
}

function lineKey(orderId, itemId) {
  return `return-qty:${orderId}:${itemId}`;
}

function requestHash(orderId, body, lines) {
  const packed = {
    orderId: String(orderId),
    full: body.full === true,
    lines: lines.map((line) => ({
      orderItemId: String(line.orderItemId),
      quantity: line.quantity,
      reason: line.reason,
      evidence: [...line.evidence].sort()
    }))
  };
  return crypto.createHash('sha256').update(JSON.stringify(packed)).digest('hex');
}

function newReturnNumber() {
  return `RET-${crypto.randomBytes(4).toString('hex').toUpperCase()}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
}

async function reserveQuantity(key, quantity, max) {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw requestError(400, 'Return quantity must be a whole number of at least 1');
  }
  if (quantity > max) {
    throw requestError(409, 'Return quantity exceeds the quantity that can still be requested');
  }
  await ReturnLineHold.updateOne({ key }, { $setOnInsert: { key, reserved: 0 } }, { upsert: true });
  const updated = await ReturnLineHold.findOneAndUpdate(
    { key, reserved: { $lte: max - quantity } },
    { $inc: { reserved: quantity } },
    { returnDocument: 'after' }
  );
  if (!updated) {
    throw requestError(409, 'Return quantity exceeds the quantity that can still be requested');
  }
}

async function releaseQuantity(key, quantity) {
  await ReturnLineHold.updateOne(
    { key, reserved: { $gte: quantity } },
    { $inc: { reserved: -quantity } }
  );
}

function evidenceFileOk(url) {
  if (!EVIDENCE_RE.test(url)) return false;
  const local = toLocalUploadPath(url);
  if (!local) return false;
  const root = path.resolve(UPLOADS_ROOT, 'return-evidence');
  const resolved = path.resolve(local);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return false;
  try {
    return fs.statSync(resolved).isFile();
  } catch {
    return false;
  }
}

async function claimEvidence(urls, userId) {
  const unique = [...new Set(urls)];
  if (unique.length !== urls.length) {
    throw requestError(400, 'The same photo cannot be attached twice');
  }
  const claimed = [];
  try {
    for (const url of unique) {
      if (!evidenceFileOk(url)) {
        throw requestError(400, 'Return evidence must be a photo uploaded for this account');
      }
      const row = await ReturnEvidence.findOneAndUpdate(
        { url, userId, usedOn: null },
        { $set: { usedOn: new mongoose.Types.ObjectId() } },
        { returnDocument: 'after' }
      );
      if (!row) {
        throw requestError(400, 'Return evidence must be a photo uploaded for this account');
      }
      claimed.push(row);
    }
    return claimed;
  } catch (err) {
    await releaseEvidence(claimed);
    throw err;
  }
}

async function releaseEvidence(rows) {
  if (!rows.length) return;
  await ReturnEvidence.updateMany(
    { _id: { $in: rows.map((row) => row._id) } },
    { $set: { usedOn: null } }
  );
}

function normalizeLines(order, body) {
  const items = Array.isArray(order.items) ? order.items : [];
  if (body.full === true) {
    if (Array.isArray(body.lines) && body.lines.length) {
      throw requestError(400, 'A full return cannot also list individual lines');
    }
    const reason = String(body.reason || '').trim();
    if (!REASONS.has(reason)) throw requestError(400, 'A return reason is required');
    const evidence = Array.isArray(body.evidence) ? body.evidence.map((url) => String(url || '').trim()).filter(Boolean) : [];
    if (new Set(evidence).size !== evidence.length) {
      throw requestError(400, 'The same photo cannot be attached twice');
    }
    return items.map((item) => ({
      orderItemId: item._id,
      productId: item.productId,
      productName: item.productName,
      quantity: item.quantity,
      purchased: item.quantity,
      reason,
      evidence,
      policy: item.returnPolicy || null
    }));
  }
  if (!Array.isArray(body.lines) || !body.lines.length) {
    throw requestError(400, 'Select at least one order line');
  }
  const seen = new Set();
  return body.lines.map((line) => {
    const id = String(line?.orderItemId || '');
    if (!mongoose.isValidObjectId(id) || seen.has(id)) {
      throw requestError(400, 'Each order line can be selected once');
    }
    seen.add(id);
    const item = items.find((row) => String(row._id) === id);
    if (!item) throw requestError(400, 'That line is not on this order');
    const quantity = line.quantity;
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw requestError(400, 'Return quantity must be a whole number of at least 1');
    }
    const reason = String(line.reason || '').trim();
    if (!REASONS.has(reason)) throw requestError(400, 'A return reason is required');
    const evidence = Array.isArray(line.evidence) ? line.evidence.map((url) => String(url || '').trim()).filter(Boolean) : [];
    if (new Set(evidence).size !== evidence.length) {
      throw requestError(400, 'The same photo cannot be attached twice');
    }
    return {
      orderItemId: item._id,
      productId: item.productId,
      productName: item.productName,
      quantity,
      purchased: item.quantity,
      reason,
      evidence,
      policy: item.returnPolicy || null
    };
  });
}

function assertLineEligible(line, delivery, now) {
  const policy = line.policy;
  if (!policy || policy.policySet !== true) {
    throw requestError(409, 'This line has no purchased return policy');
  }
  if (policy.perishable === true) {
    if (!COMPLAINT_REASONS.has(line.reason)) {
      throw requestError(409, 'A perishable product can only be reported as damaged, wrong, or defective');
    }
  } else if (policy.returnEligible !== true || !WINDOWS[policy.returnWindow]) {
    throw requestError(409, 'This line was not purchased with a normal return window');
  } else {
    const confirmed = confirmedDeliveryAt(delivery);
    if (!confirmed) {
      throw requestError(409, 'Confirmed delivery time is not recorded for this order');
    }
    const hours = WINDOWS[policy.returnWindow].hours;
    if (now.getTime() > confirmed.getTime() + hours * 60 * 60 * 1000) {
      throw requestError(409, 'The return window for this line has ended');
    }
  }
  if (PHOTO_REASONS.has(line.reason)) {
    if (!line.evidence.length || line.evidence.length > 4) {
      throw requestError(400, 'A photo is required for a damaged or wrong product');
    }
  } else if (line.evidence.length > 4) {
    throw requestError(400, 'No more than 4 photos can be attached');
  }
}

async function createReturnRequest({ customer, body, now = new Date() }) {
  if (!customer || customer.role !== 'customer') {
    throw requestError(403, 'Only the customer who owns the order can request a return');
  }
  const key = String(body?.idempotencyKey || '').trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) {
    throw requestError(400, 'A return idempotency key of 8 to 80 letters, numbers, _ or - is required');
  }
  if (!mongoose.isValidObjectId(body?.orderId)) {
    throw requestError(400, 'orderId is required');
  }

  const order = await Order.findOne({ _id: body.orderId, customerId: customer._id });
  if (!order) throw requestError(404, 'Order not found');
  if (order.status !== 'completed') {
    throw requestError(409, 'Only a completed order can be returned');
  }

  const lines = normalizeLines(order, body || {});
  const hash = requestHash(order._id, body || {}, lines);
  const existing = await ReturnRequest.findOne({ idempotencyKey: key });
  if (existing) {
    if (String(existing.customerId) !== String(customer._id) || existing.requestHash !== hash) {
      throw requestError(409, 'This idempotency key was already used');
    }
    return { returnRequest: existing, duplicate: true };
  }

  const delivery = await Delivery.findOne({ orderId: order._id }).select('otpVerifiedAt statusHistory').lean();
  for (const line of lines) assertLineEligible(line, delivery, now);

  const reserved = [];
  let evidenceRows = [];
  try {
    const photos = [...new Set(lines.flatMap((line) => line.evidence))];
    evidenceRows = photos.length ? await claimEvidence(photos, customer._id) : [];
    for (const line of lines) {
      const keyForLine = lineKey(order._id, line.orderItemId);
      await reserveQuantity(keyForLine, line.quantity, line.purchased);
      reserved.push({ key: keyForLine, quantity: line.quantity });
    }
    const doc = await ReturnRequest.create({
      returnNumber: newReturnNumber(),
      idempotencyKey: key,
      requestHash: hash,
      customerId: customer._id,
      orderId: order._id,
      orderNumber: order.orderNumber,
      status: 'requested',
      statusHistory: [{ status: 'requested', at: now, actorId: customer._id, actorRole: 'customer', reason: '' }],
      lines: lines.map((line) => ({
        orderItemId: line.orderItemId,
        productId: line.productId,
        productName: line.productName,
        quantity: line.quantity,
        reason: line.reason,
        evidence: line.evidence
      }))
    });
    if (evidenceRows.length) {
      await ReturnEvidence.updateMany(
        { _id: { $in: evidenceRows.map((row) => row._id) } },
        { $set: { usedOn: doc._id } }
      );
    }
    return { returnRequest: doc, duplicate: false };
  } catch (err) {
    await Promise.all(reserved.map((row) => releaseQuantity(row.key, row.quantity)));
    await releaseEvidence(evidenceRows);
    if (err && err.code === 11000) {
      const raced = await ReturnRequest.findOne({ idempotencyKey: key });
      if (raced && String(raced.customerId) === String(customer._id) && raced.requestHash === hash) {
        return { returnRequest: raced, duplicate: true };
      }
      throw requestError(409, 'This idempotency key was already used');
    }
    throw err;
  }
}

async function listOwnReturns(customer) {
  if (!customer || customer.role !== 'customer') {
    throw requestError(403, 'Only a customer can view return requests');
  }
  return ReturnRequest.find({ customerId: customer._id }).sort({ createdAt: -1, _id: -1 }).limit(50).lean();
}

async function getOwnReturn(customer, id) {
  if (!customer || customer.role !== 'customer') {
    throw requestError(403, 'Only a customer can view return requests');
  }
  if (!mongoose.isValidObjectId(id)) throw requestError(404, 'Return request not found');
  const row = await ReturnRequest.findOne({ _id: id, customerId: customer._id }).lean();
  if (!row) throw requestError(404, 'Return request not found');
  return row;
}

const DECISIONS = {
  approve: { from: ['requested'], to: 'approved', role: 'store_owner', finalReject: false },
  reject: { from: ['requested'], to: 'seller_rejected', role: 'store_owner', finalReject: false },
  dispute: { from: ['approved', 'seller_rejected'], to: 'disputed', role: 'customer', finalReject: false },
  final_approve: { from: ['disputed'], to: 'final_approved', role: 'superadmin', finalReject: false },
  final_reject: { from: ['disputed'], to: 'final_rejected', role: 'superadmin', finalReject: true }
};

function decisionReason(value) {
  const reason = String(value || '').trim();
  if (reason.length < 8 || reason.length > 240) {
    throw requestError(400, 'A decision reason of 8 to 240 characters is required');
  }
  return reason;
}

async function owningStore(user, orderId) {
  if (!user || user.role !== 'store_owner') {
    throw requestError(403, 'Only the owning seller can decide this return');
  }
  const order = await Order.findById(orderId).select('storeId status').lean();
  if (!order) throw requestError(404, 'Order not found');
  const store = await Store.findById(order.storeId).select('ownerId').lean();
  if (!store || String(store.ownerId) !== String(user._id)) {
    throw requestError(403, 'Only the owning seller can decide this return');
  }
  return order;
}

async function releaseReservedReturn(doc) {
  for (const line of doc.lines) {
    await ReturnLineHold.updateOne(
      {
        key: lineKey(doc.orderId, line.orderItemId),
        reserved: { $gte: line.quantity },
        releasedReturnIds: { $ne: doc._id }
      },
      {
        $inc: { reserved: -line.quantity },
        $addToSet: { releasedReturnIds: doc._id }
      }
    );
  }
}

async function decideReturn({ actor, returnId, action, reason, now = new Date() }) {
  const rule = DECISIONS[action];
  if (!rule) throw requestError(400, 'Unknown return decision');
  if (!actor || actor.role !== rule.role) {
    throw requestError(403, 'You cannot make this return decision');
  }
  if (!mongoose.isValidObjectId(returnId)) throw requestError(404, 'Return request not found');
  const note = decisionReason(reason);
  const current = await ReturnRequest.findById(returnId);
  if (!current) throw requestError(404, 'Return request not found');
  if (rule.role === 'customer' && String(current.customerId) !== String(actor._id)) {
    throw requestError(404, 'Return request not found');
  }
  if (rule.role === 'store_owner') {
    await owningStore(actor, current.orderId);
  }
  if (!rule.from.includes(current.status)) {
    throw requestError(409, 'This return decision is no longer available');
  }
  const updated = await ReturnRequest.findOneAndUpdate(
    { _id: current._id, status: { $in: rule.from } },
    {
      $set: { status: rule.to, ...(rule.finalReject ? { quantityReleased: true } : {}) },
      $push: {
        statusHistory: {
          status: rule.to,
          at: now,
          actorId: actor._id,
          actorRole: actor.role,
          reason: note
        }
      }
    },
    { returnDocument: 'after' }
  );
  if (!updated) throw requestError(409, 'This return decision is no longer available');
  if (rule.finalReject) await releaseReservedReturn(updated);
  return updated;
}

async function listSellerReturns(seller) {
  if (!seller || seller.role !== 'store_owner') {
    throw requestError(403, 'Only the owning seller can view these returns');
  }
  const stores = await Store.find({ ownerId: seller._id }).select('_id').lean();
  const orders = await Order.find({ storeId: { $in: stores.map((row) => row._id) } }).select('_id').lean();
  return ReturnRequest.find({ orderId: { $in: orders.map((row) => row._id) } })
    .sort({ createdAt: -1, _id: -1 })
    .limit(50)
    .lean();
}

async function getSellerReturn(seller, id) {
  if (!mongoose.isValidObjectId(id)) throw requestError(404, 'Return request not found');
  const row = await ReturnRequest.findById(id).lean();
  if (!row) throw requestError(404, 'Return request not found');
  await owningStore(seller, row.orderId);
  return row;
}

module.exports = {
  REASONS,
  confirmedDeliveryAt,
  createReturnRequest,
  listOwnReturns,
  getOwnReturn,
  decideReturn,
  listSellerReturns,
  getSellerReturn
};
