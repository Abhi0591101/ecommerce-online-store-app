/**
 * COD cash handed to admin. Outstanding is collected cash minus verified deposits.
 * Pending deposits reserve capacity and do not reduce outstanding.
 * Earnings, fees, commissions, and the customer wallet are not updated here.
 */
const mongoose = require('mongoose');
const CodDeposit = require('../models/CodDeposit');
const CodCashHold = require('../models/CodCashHold');
const { collectedCashByCollector, round2 } = require('./codReport');

const KEY_PATTERN = /^[A-Za-z0-9:_-]{8,80}$/;

function fromPaise(paise) {
  return Math.round(Number(paise) || 0) / 100;
}

function toPaise(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  const paise = Math.round(n * 100);
  if (Math.abs(n * 100 - paise) > 1e-6) return null;
  return paise;
}

function publicDeposit(row) {
  return {
    id: String(row._id),
    idempotencyKey: row.idempotencyKey,
    collectorId: String(row.collectorId),
    amount: round2(row.amount),
    reference: row.reference,
    status: row.status,
    submittedAt: row.submittedAt,
    decidedAt: row.decidedAt || null,
    decidedBy: row.decidedBy ? String(row.decidedBy) : null,
    decisionNote: row.decisionNote || '',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

async function collectedPaiseFor(collectorId) {
  const id = mongoose.isValidObjectId(collectorId)
    ? new mongoose.Types.ObjectId(String(collectorId))
    : collectorId;
  const map = await collectedCashByCollector([id]);
  return Math.round(round2(map.get(String(collectorId)) || 0) * 100);
}

async function collectorCodBalance(collectorId) {
  const collectedPaise = await collectedPaiseFor(collectorId);
  const rows = await CodDeposit.find({ collectorId }).select('amount status').lean();
  let verifiedPaise = 0;
  let pendingPaise = 0;
  for (const row of rows) {
    const paise = Math.round(round2(row.amount) * 100);
    if (row.status === 'verified') verifiedPaise += paise;
    else if (row.status === 'pending') pendingPaise += paise;
  }
  return {
    collected: fromPaise(collectedPaise),
    verified: fromPaise(verifiedPaise),
    pending: fromPaise(pendingPaise),
    outstanding: fromPaise(collectedPaise - verifiedPaise),
    available: fromPaise(collectedPaise - verifiedPaise - pendingPaise)
  };
}

async function ensureHold(collectorId) {
  try {
    await CodCashHold.create({ collectorId, verifiedPaise: 0, reserves: [] });
  } catch (err) {
    if (!err || err.code !== 11000) throw err;
  }
}

async function releaseReserve(collectorId, key) {
  await CodCashHold.updateOne(
    { collectorId, 'reserves.key': key },
    { $pull: { reserves: { key } } }
  );
}

async function settleReserve(deposit, action) {
  const paise = Math.round(round2(deposit.amount) * 100);
  if (action === 'verify') {
    await CodCashHold.updateOne(
      { collectorId: deposit.collectorId, 'reserves.key': deposit.idempotencyKey },
      { $pull: { reserves: { key: deposit.idempotencyKey } }, $inc: { verifiedPaise: paise } }
    );
    return;
  }
  if (action === 'reject') {
    await releaseReserve(deposit.collectorId, deposit.idempotencyKey);
  }
}

function payloadMismatch(deposit, paise, reference) {
  if (Math.round(round2(deposit.amount) * 100) !== paise) {
    return 'This deposit key was already used for a different amount';
  }
  if (deposit.reference !== reference) {
    return 'This deposit key was already used for a different reference';
  }
  return '';
}

async function createFromReserve(collectorId, slot, reference) {
  try {
    const deposit = await CodDeposit.create({
      idempotencyKey: slot.key,
      collectorId,
      amount: fromPaise(slot.paise),
      reference,
      status: 'pending',
      submittedAt: slot.at || new Date()
    });
    return { ok: true, already: false, deposit };
  } catch (err) {
    if (!err || err.code !== 11000) {
      await releaseReserve(collectorId, slot.key);
      throw err;
    }
    const deposit = await CodDeposit.findOne({ idempotencyKey: slot.key });
    if (!deposit || String(deposit.collectorId) !== String(collectorId)) {
      await releaseReserve(collectorId, slot.key);
      return { ok: false, status: 403, message: 'This deposit key belongs to another collector' };
    }
    const mismatch = payloadMismatch(deposit, slot.paise, reference);
    if (mismatch) return { ok: false, status: 409, message: mismatch };
    return { ok: true, already: true, deposit };
  }
}

async function submitCodDeposit({ collector, amount, reference, idempotencyKey }) {
  if (!collector || !['driver', 'store_owner'].includes(collector.role)) {
    return { ok: false, status: 403, message: 'Only a rider or store owner can deposit COD cash' };
  }
  const key = String(idempotencyKey || '').trim();
  if (!KEY_PATTERN.test(key)) {
    return { ok: false, status: 400, message: 'A valid idempotency key is required' };
  }
  const ref = String(reference || '').trim();
  if (!ref || ref.length > 120) {
    return { ok: false, status: 400, message: 'A deposit reference is required' };
  }
  const paise = toPaise(amount);
  if (paise == null || paise <= 0) {
    return { ok: false, status: 400, message: 'Deposit amount must be a positive amount in paise' };
  }

  const existing = await CodDeposit.findOne({ idempotencyKey: key });
  if (existing) {
    if (String(existing.collectorId) !== String(collector._id)) {
      return { ok: false, status: 403, message: 'This deposit key belongs to another collector' };
    }
    const mismatch = payloadMismatch(existing, paise, ref);
    if (mismatch) return { ok: false, status: 409, message: mismatch };
    return {
      ok: true,
      already: true,
      data: { deposit: publicDeposit(existing), balance: await collectorCodBalance(collector._id) }
    };
  }

  const collected = await collectedPaiseFor(collector._id);
  await ensureHold(collector._id);
  const reserved = await CodCashHold.findOneAndUpdate(
    {
      collectorId: collector._id,
      'reserves.key': { $ne: key },
      $expr: {
        $gte: [
          {
            $subtract: [
              collected,
              {
                $add: [
                  { $ifNull: ['$verifiedPaise', 0] },
                  {
                    $reduce: {
                      input: { $ifNull: ['$reserves', []] },
                      initialValue: 0,
                      in: { $add: ['$$value', { $ifNull: ['$$this.paise', 0] }] }
                    }
                  }
                ]
              }
            ]
          },
          paise
        ]
      }
    },
    { $push: { reserves: { key, paise, reference: ref, at: new Date() } } },
    { returnDocument: 'after' }
  );

  if (!reserved) {
    const again = await CodDeposit.findOne({ idempotencyKey: key });
    if (again) {
      if (String(again.collectorId) !== String(collector._id)) {
        return { ok: false, status: 403, message: 'This deposit key belongs to another collector' };
      }
      const mismatch = payloadMismatch(again, paise, ref);
      if (mismatch) return { ok: false, status: 409, message: mismatch };
      return {
        ok: true,
        already: true,
        data: { deposit: publicDeposit(again), balance: await collectorCodBalance(collector._id) }
      };
    }
    const hold = await CodCashHold.findOne({ collectorId: collector._id, 'reserves.key': key });
    if (hold) {
      const slot = hold.reserves.find((row) => row.key === key);
      if (!slot || slot.paise !== paise || slot.reference !== ref) {
        return { ok: false, status: 409, message: 'This deposit key was already used for a different amount' };
      }
      const created = await createFromReserve(collector._id, slot, ref);
      if (!created.ok) return created;
      return {
        ok: true,
        already: created.already,
        data: { deposit: publicDeposit(created.deposit), balance: await collectorCodBalance(collector._id) }
      };
    }
    return { ok: false, status: 409, message: 'Deposit exceeds outstanding COD after pending deposits' };
  }

  const slot = reserved.reserves.find((row) => row.key === key);
  const created = await createFromReserve(collector._id, slot, ref);
  if (!created.ok) return created;
  return {
    ok: true,
    already: created.already,
    data: { deposit: publicDeposit(created.deposit), balance: await collectorCodBalance(collector._id) }
  };
}

async function decideCodDeposit({ depositId, admin, action, note }) {
  if (!admin || admin.role !== 'superadmin') {
    return { ok: false, status: 403, message: 'Only a superadmin can decide a COD deposit' };
  }
  if (!mongoose.isValidObjectId(depositId)) {
    return { ok: false, status: 404, message: 'Deposit not found' };
  }
  const actionName = action === 'verify' ? 'verified' : action === 'reject' ? 'rejected' : '';
  if (!actionName) return { ok: false, status: 400, message: 'Unknown deposit decision' };
  const noteText = String(note || '').trim();
  if (noteText.length > 200) return { ok: false, status: 400, message: 'Decision note is too long' };

  const existing = await CodDeposit.findById(depositId);
  if (!existing) return { ok: false, status: 404, message: 'Deposit not found' };
  if (existing.status === actionName) {
    await settleReserve(existing, action);
    return {
      ok: true,
      already: true,
      data: { deposit: publicDeposit(existing), balance: await collectorCodBalance(existing.collectorId) }
    };
  }
  if (existing.status !== 'pending') {
    return { ok: false, status: 409, message: 'This deposit was already decided' };
  }

  const updated = await CodDeposit.findOneAndUpdate(
    { _id: existing._id, status: 'pending' },
    {
      $set: {
        status: actionName,
        decidedAt: new Date(),
        decidedBy: admin._id,
        decisionNote: noteText
      }
    },
    { returnDocument: 'after' }
  );
  if (!updated) {
    const current = await CodDeposit.findById(existing._id);
    if (current?.status === actionName) {
      await settleReserve(current, action);
      return {
        ok: true,
        already: true,
        data: { deposit: publicDeposit(current), balance: await collectorCodBalance(current.collectorId) }
      };
    }
    return { ok: false, status: 409, message: 'This deposit was already decided' };
  }
  await settleReserve(updated, action);
  return {
    ok: true,
    already: false,
    data: { deposit: publicDeposit(updated), balance: await collectorCodBalance(updated.collectorId) }
  };
}

async function recoverCodRemittance() {
  const holds = await CodCashHold.find({ 'reserves.0': { $exists: true } });
  let fixed = 0;
  for (const hold of holds) {
    for (const slot of [...hold.reserves]) {
      let deposit = await CodDeposit.findOne({ idempotencyKey: slot.key });
      if (!deposit) {
        try {
          deposit = await CodDeposit.create({
            idempotencyKey: slot.key,
            collectorId: hold.collectorId,
            amount: fromPaise(slot.paise),
            reference: slot.reference || 'COD deposit',
            status: 'pending',
            submittedAt: slot.at || new Date()
          });
          fixed += 1;
        } catch (err) {
          if (!err || err.code !== 11000) throw err;
          deposit = await CodDeposit.findOne({ idempotencyKey: slot.key });
        }
      }
      if (!deposit) continue;
      if (String(deposit.collectorId) !== String(hold.collectorId)) {
        const released = await CodCashHold.updateOne(
          { _id: hold._id, 'reserves.key': slot.key },
          { $pull: { reserves: { key: slot.key } } }
        );
        if (released.modifiedCount) fixed += 1;
        continue;
      }
      if (deposit.status === 'pending') continue;
      const paise = Math.round(round2(deposit.amount) * 100);
      const update =
        deposit.status === 'verified'
          ? { $pull: { reserves: { key: slot.key } }, $inc: { verifiedPaise: paise } }
          : { $pull: { reserves: { key: slot.key } } };
      const settled = await CodCashHold.updateOne(
        { _id: hold._id, 'reserves.key': slot.key },
        update
      );
      if (settled.modifiedCount) fixed += 1;
    }
  }
  return fixed;
}

module.exports = {
  submitCodDeposit,
  decideCodDeposit,
  collectorCodBalance,
  recoverCodRemittance,
  publicDeposit
};
