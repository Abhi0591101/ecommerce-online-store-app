/**
 * Manual admin payouts against existing earning postings.
 * Amounts already stored on those postings are not recalculated.
 * COD cash and the customer wallet are not updated here.
 * Standalone Mongo uses a payout row plus a conditional reserve, recovered later.
 */
const mongoose = require('mongoose');
const EarningPayout = require('../models/EarningPayout');
const EarningPayoutHold = require('../models/EarningPayoutHold');
const FinancialPosting = require('../models/FinancialPosting');
const Order = require('../models/Order');
const User = require('../models/User');
const Store = require('../models/Store');
const Franchise = require('../models/Franchise');
const CodDeposit = require('../models/CodDeposit');

const KEY_PATTERN = /^[A-Za-z0-9:_-]{8,80}$/;
const REFERENCE_PATTERN = /^[A-Za-z0-9:_./-]{4,80}$/;
const KINDS = {
  seller: 'seller_settlement',
  rider: 'rider_earning',
  franchise: 'franchise_commission'
};

function toPaise(amount) {
  const raw = Number(amount);
  if (!Number.isFinite(raw)) return null;
  const paise = Math.round(raw * 100);
  if (Math.abs(raw * 100 - paise) > 1e-6) return null;
  return paise;
}

function fromPaise(paise) {
  return Math.round(Number(paise) || 0) / 100;
}

function sameParty(payout, partyType, partyId, paise) {
  return (
    payout.partyType === partyType &&
    String(payout.partyId) === String(partyId) &&
    toPaise(payout.amount) === paise
  );
}

function publicPayout(row) {
  return {
    id: String(row._id),
    idempotencyKey: row.idempotencyKey,
    partyType: row.partyType,
    partyId: String(row.partyId),
    amount: fromPaise(toPaise(row.amount)),
    status: row.status,
    paymentReference: row.paymentReference || '',
    allocations: (row.allocations || []).map((slice) => ({
      postingId: String(slice.postingId),
      orderId: slice.orderId ? String(slice.orderId) : null,
      amount: fromPaise(slice.paise)
    })),
    createdBy: row.createdBy ? String(row.createdBy) : null,
    confirmedBy: row.confirmedBy ? String(row.confirmedBy) : null,
    confirmedAt: row.confirmedAt || null,
    cancelledBy: row.cancelledBy ? String(row.cancelledBy) : null,
    cancelledAt: row.cancelledAt || null,
    reconciliationRequired: Boolean(row.reconciliationRequired),
    reconciliationFlaggedAt: row.reconciliationFlaggedAt || null,
    reconciliationFlaggedBy: row.reconciliationFlaggedBy ? String(row.reconciliationFlaggedBy) : null,
    reconciliationEvidence: row.reconciliationEvidence || '',
    balanceApplied: Boolean(row.balanceApplied),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

async function presentPayouts(rows) {
  const ids = [];
  for (const row of rows) {
    for (const id of [row.createdBy, row.confirmedBy, row.cancelledBy, row.reconciliationFlaggedBy]) {
      if (id) ids.push(String(id));
    }
  }
  const unique = [...new Set(ids)];
  const users = unique.length ? await User.find({ _id: { $in: unique } }).select('name').lean() : [];
  const names = new Map(users.map((user) => [String(user._id), user.name || '']));
  return rows.map((row) => {
    const view = publicPayout(row);
    view.createdByName = names.get(String(row.createdBy || '')) || '';
    view.confirmedByName = names.get(String(row.confirmedBy || '')) || '';
    view.cancelledByName = names.get(String(row.cancelledBy || '')) || '';
    view.reconciliationFlaggedByName = names.get(String(row.reconciliationFlaggedBy || '')) || '';
    return view;
  });
}

async function presentPayout(row) {
  const [view] = await presentPayouts(row ? [row] : []);
  return view || null;
}

function openPaise(posting, hold, ownKey) {
  const gross = toPaise(posting.amount);
  if (gross == null || gross <= 0) return 0;
  const paid = Math.min(gross, Number(hold?.paidPaise) || 0);
  let reserved = 0;
  for (const slot of hold?.reserves || []) {
    if (ownKey && slot.key === ownKey) continue;
    reserved += Number(slot.paise) || 0;
  }
  return Math.max(0, gross - paid - reserved);
}

function postingBuckets(posting, hold, eligible) {
  const gross = toPaise(posting.amount);
  if (gross == null || gross <= 0) {
    return { earned: 0, held: 0, payable: 0, reserved: 0, paid: 0 };
  }
  const paid = Math.min(gross, Number(hold?.paidPaise) || 0);
  let reservedRaw = 0;
  for (const slot of hold?.reserves || []) reservedRaw += Number(slot.paise) || 0;
  const reserved = Math.min(Math.max(0, gross - paid), reservedRaw);
  const open = Math.max(0, gross - paid - reserved);
  return {
    earned: gross,
    held: eligible ? 0 : open,
    payable: eligible ? open : 0,
    reserved,
    paid
  };
}

async function verifiedPaise(collectorId) {
  const rows = await CodDeposit.find({ collectorId, status: 'verified' }).select('amount').lean();
  let sum = 0;
  for (const row of rows) {
    const paise = toPaise(row.amount);
    if (paise != null && paise > 0) sum += paise;
  }
  return sum;
}

async function coveredOrderIds(orderIds) {
  const ids = [...new Set((orderIds || []).filter(Boolean).map((id) => String(id)))];
  if (!ids.length) return new Set();
  const objectIds = ids.map((id) => new mongoose.Types.ObjectId(id));
  const related = await FinancialPosting.find({
    kind: 'cod_collection',
    status: 'applied',
    orderId: { $in: objectIds }
  })
    .select('_id orderId targetId')
    .lean();
  const coveredRows = new Set();
  const collectorIds = [...new Set(related.map((row) => String(row.targetId)))];
  for (const collectorId of collectorIds) {
    const rows = await FinancialPosting.find({
      kind: 'cod_collection',
      status: 'applied',
      targetId: new mongoose.Types.ObjectId(collectorId)
    })
      .sort({ appliedAt: 1, _id: 1 })
      .select('_id amount')
      .lean();
    let left = await verifiedPaise(collectorId);
    for (const row of rows) {
      const need = toPaise(row.amount);
      if (need == null || need < 0) break;
      if (need === 0) {
        coveredRows.add(String(row._id));
        continue;
      }
      if (left < need) break;
      left -= need;
      coveredRows.add(String(row._id));
    }
  }
  const grouped = new Map();
  for (const row of related) {
    const key = String(row.orderId);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(String(row._id));
  }
  const fully = new Set();
  for (const [orderId, rowIds] of grouped) {
    if (rowIds.length && rowIds.every((id) => coveredRows.has(id))) fully.add(orderId);
  }
  return fully;
}

function orderPayable(order, covered) {
  if (!order || order.status !== 'completed') return false;
  if (String(order.paymentMode || '').toUpperCase() === 'COD') {
    return covered.has(String(order._id));
  }
  return order.paymentStatus === 'paid';
}

async function assertParty(partyType, partyId) {
  if (!KINDS[partyType]) return { ok: false, status: 400, message: 'partyType must be seller, rider, or franchise' };
  if (!mongoose.isValidObjectId(partyId)) return { ok: false, status: 400, message: 'A valid party is required' };
  if (partyType === 'seller') {
    const store = await Store.findById(partyId).select('_id');
    if (!store) return { ok: false, status: 404, message: 'Seller not found' };
  } else if (partyType === 'rider') {
    const rider = await User.findById(partyId).select('role');
    if (!rider || rider.role !== 'driver') return { ok: false, status: 404, message: 'Rider not found' };
  } else {
    const franchise = await Franchise.findById(partyId).select('_id');
    if (!franchise) return { ok: false, status: 404, message: 'Franchise not found' };
  }
  return { ok: true };
}

async function loadPartyPostings(partyType, partyId) {
  const rows = await FinancialPosting.find({
    kind: KINDS[partyType],
    status: 'applied',
    targetId: new mongoose.Types.ObjectId(String(partyId))
  }).sort({ appliedAt: 1, _id: 1 });
  return rows;
}

async function partySettlementBalance(partyType, partyId) {
  const postings = await loadPartyPostings(partyType, partyId);
  const orders = await Order.find({ _id: { $in: postings.map((row) => row.orderId) } })
    .select('status paymentMode paymentStatus')
    .lean();
  const orderById = new Map(orders.map((row) => [String(row._id), row]));
  const covered = await coveredOrderIds(
    postings
      .filter((row) => String(orderById.get(String(row.orderId))?.paymentMode || '').toUpperCase() === 'COD')
      .map((row) => row.orderId)
  );
  const holds = await EarningPayoutHold.find({ postingId: { $in: postings.map((row) => row._id) } }).lean();
  const holdById = new Map(holds.map((row) => [String(row.postingId), row]));
  const totals = { earned: 0, held: 0, payable: 0, reserved: 0, paid: 0 };
  for (const posting of postings) {
    const order = orderById.get(String(posting.orderId));
    const buckets = postingBuckets(posting, holdById.get(String(posting._id)), orderPayable(order, covered));
    totals.earned += buckets.earned;
    totals.held += buckets.held;
    totals.payable += buckets.payable;
    totals.reserved += buckets.reserved;
    totals.paid += buckets.paid;
  }
  return {
    partyType,
    partyId: String(partyId),
    earned: fromPaise(totals.earned),
    held: fromPaise(totals.held),
    payable: fromPaise(totals.payable),
    reserved: fromPaise(totals.reserved),
    paid: fromPaise(totals.paid)
  };
}

async function planAllocations(partyType, partyId, paise, ownKey) {
  const postings = await loadPartyPostings(partyType, partyId);
  const orders = await Order.find({ _id: { $in: postings.map((row) => row.orderId) } })
    .select('status paymentMode paymentStatus')
    .lean();
  const orderById = new Map(orders.map((row) => [String(row._id), row]));
  const covered = await coveredOrderIds(
    postings
      .filter((row) => String(orderById.get(String(row.orderId))?.paymentMode || '').toUpperCase() === 'COD')
      .map((row) => row.orderId)
  );
  const holds = await EarningPayoutHold.find({ postingId: { $in: postings.map((row) => row._id) } }).lean();
  const holdById = new Map(holds.map((row) => [String(row.postingId), row]));
  let left = paise;
  const allocations = [];
  for (const posting of postings) {
    if (left <= 0) break;
    const order = orderById.get(String(posting.orderId));
    if (!orderPayable(order, covered)) continue;
    const open = openPaise(posting, holdById.get(String(posting._id)), ownKey);
    if (open <= 0) continue;
    const take = Math.min(open, left);
    allocations.push({ postingId: posting._id, orderId: posting.orderId, paise: take });
    left -= take;
  }
  return { allocations, shortfall: left };
}

async function ensureHold(postingId) {
  try {
    await EarningPayoutHold.create({ postingId, paidPaise: 0, reserves: [] });
  } catch (err) {
    if (!err || err.code !== 11000) throw err;
  }
}

async function reserveSlice(posting, paise, key) {
  const postingPaise = toPaise(posting.amount);
  if (postingPaise == null || paise <= 0 || paise > postingPaise) return { ok: false };
  await ensureHold(posting._id);
  const reserved = await EarningPayoutHold.findOneAndUpdate(
    {
      postingId: posting._id,
      'reserves.key': { $ne: key },
      $expr: {
        $gte: [
          {
            $subtract: [
              postingPaise,
              {
                $add: [
                  { $ifNull: ['$paidPaise', 0] },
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
    { $push: { reserves: { key, paise, at: new Date() } } },
    { returnDocument: 'after' }
  );
  if (reserved) return { ok: true };
  const again = await EarningPayoutHold.findOne({ postingId: posting._id, 'reserves.key': key });
  if (!again) return { ok: false };
  const slot = again.reserves.find((row) => row.key === key);
  if (!slot || slot.paise !== paise) return { ok: false, mismatch: true };
  return { ok: true };
}

async function releaseKey(key) {
  await EarningPayoutHold.updateMany({ 'reserves.key': key }, { $pull: { reserves: { key } } });
}

async function settlePayout(payout) {
  for (const slice of payout.allocations || []) {
    await EarningPayoutHold.updateOne(
      { postingId: slice.postingId, 'reserves.key': payout.idempotencyKey },
      {
        $pull: { reserves: { key: payout.idempotencyKey } },
        $inc: { paidPaise: slice.paise }
      }
    );
  }
}

async function sliceStillEligible(payout, slice) {
  const posting = await FinancialPosting.findById(slice.postingId);
  if (!posting || posting.status !== 'applied') return null;
  if (posting.kind !== KINDS[payout.partyType]) return null;
  if (String(posting.targetId) !== String(payout.partyId)) return null;
  const gross = toPaise(posting.amount);
  if (gross == null || slice.paise > gross) return null;
  const order = await Order.findById(posting.orderId).select('status paymentMode paymentStatus');
  const covered = await coveredOrderIds([posting.orderId]);
  if (!orderPayable(order, covered)) return null;
  return posting;
}

async function finishReservation(payout) {
  if (!payout) return { ok: false, status: 409, message: 'Payout exceeds payable earnings' };
  if (payout.status === 'pending' || payout.status === 'confirmed') return { ok: true, payout };
  if (payout.status !== 'reserving') {
    return { ok: false, status: 409, message: 'This payout key was already used' };
  }
  for (const slice of payout.allocations || []) {
    const posting = await sliceStillEligible(payout, slice);
    if (!posting) {
      await releaseKey(payout.idempotencyKey);
      await EarningPayout.deleteOne({ _id: payout._id, status: 'reserving' });
      return { ok: false, status: 409, message: 'Payout exceeds payable earnings' };
    }
    const reserved = await reserveSlice(posting, slice.paise, payout.idempotencyKey);
    if (!reserved.ok) {
      await releaseKey(payout.idempotencyKey);
      await EarningPayout.deleteOne({ _id: payout._id, status: 'reserving' });
      return { ok: false, status: 409, message: 'Payout exceeds payable earnings' };
    }
  }
  const pending = await EarningPayout.findOneAndUpdate(
    { _id: payout._id, status: 'reserving' },
    { $set: { status: 'pending' } },
    { returnDocument: 'after' }
  );
  if (pending) return { ok: true, payout: pending };
  const current = await EarningPayout.findById(payout._id);
  if (current && (current.status === 'pending' || current.status === 'confirmed')) {
    return { ok: true, payout: current };
  }
  await releaseKey(payout.idempotencyKey);
  return { ok: false, status: 409, message: 'Payout exceeds payable earnings' };
}

async function applyPartyBalance(payout) {
  if (!payout || payout.balanceApplied) return true;
  if (payout.partyType === 'rider') {
    const amount = fromPaise(toPaise(payout.amount));
    const updated = await User.updateOne(
      {
        _id: payout.partyId,
        payoutApplyKeys: { $ne: payout.idempotencyKey },
        pendingPayout: { $gte: amount }
      },
      {
        $inc: { pendingPayout: -amount, paidPayout: amount },
        $addToSet: { payoutApplyKeys: payout.idempotencyKey },
        $push: {
          payoutHistory: {
            amount,
            note: payout.paymentReference || 'Admin payout',
            status: 'paid',
            paidAt: payout.confirmedAt || new Date()
          }
        }
      }
    );
    const user = await User.findById(payout.partyId).select('payoutApplyKeys');
    const applied =
      updated.matchedCount === 1 || (user?.payoutApplyKeys || []).includes(payout.idempotencyKey);
    if (!applied) return false;
  }
  if (payout.partyType === 'franchise') {
    for (const slice of payout.allocations || []) {
      const posting = await FinancialPosting.findById(slice.postingId).select('amount orderId');
      const hold = await EarningPayoutHold.findOne({ postingId: slice.postingId }).select('paidPaise');
      if (!posting || !hold) continue;
      const gross = toPaise(posting.amount);
      if (gross == null || hold.paidPaise < gross) continue;
      await Franchise.updateOne(
        {
          _id: payout.partyId,
          commissionLedger: { $elemMatch: { orderId: posting.orderId, status: 'pending' } }
        },
        { $set: { 'commissionLedger.$.status': 'paid' } }
      );
    }
  }
  await EarningPayout.updateOne(
    { _id: payout._id, balanceApplied: { $ne: true } },
    { $set: { balanceApplied: true } }
  );
  return true;
}

function requireAdmin(admin) {
  if (!admin || admin.role !== 'superadmin') {
    return { ok: false, status: 403, message: 'Only a superadmin can pay earnings' };
  }
  return null;
}

async function createEarningPayout({ admin, partyType, partyId, amount, idempotencyKey }) {
  const denied = requireAdmin(admin);
  if (denied) return denied;
  const key = String(idempotencyKey || '').trim();
  if (!KEY_PATTERN.test(key)) {
    return { ok: false, status: 400, message: 'A valid idempotency key is required' };
  }
  const paise = toPaise(amount);
  if (paise == null || paise <= 0) {
    return { ok: false, status: 400, message: 'Payout amount must be a positive amount in paise' };
  }
  const party = await assertParty(partyType, partyId);
  if (!party.ok) return party;

  const existing = await EarningPayout.findOne({ idempotencyKey: key });
  if (existing) {
    if (!sameParty(existing, partyType, partyId, paise)) {
      return { ok: false, status: 409, message: 'This payout key was already used for a different amount' };
    }
    if (existing.status === 'cancelled') {
      return { ok: false, status: 409, message: 'This payout key was already used' };
    }
    const finished = await finishReservation(existing);
    if (!finished.ok) return finished;
    return {
      ok: true,
      already: true,
      data: {
        payout: await presentPayout(finished.payout),
        balance: await partySettlementBalance(partyType, partyId)
      }
    };
  }

  const uncertain = await EarningPayout.findOne({
    partyType,
    partyId,
    status: 'pending',
    reconciliationRequired: true
  }).select('_id');
  if (uncertain) {
    return { ok: false, status: 409, message: 'An uncertain external payment is waiting for reconciliation' };
  }

  const plan = await planAllocations(partyType, partyId, paise, key);
  if (plan.shortfall > 0) {
    return { ok: false, status: 409, message: 'Payout exceeds payable earnings' };
  }
  let created = null;
  try {
    created = await EarningPayout.create({
      idempotencyKey: key,
      partyType,
      partyId,
      amount: fromPaise(paise),
      allocations: plan.allocations,
      status: 'reserving',
      createdBy: admin._id
    });
  } catch (err) {
    if (!err || err.code !== 11000) throw err;
    const raced = await EarningPayout.findOne({ idempotencyKey: key });
    if (!raced || !sameParty(raced, partyType, partyId, paise)) {
      return { ok: false, status: 409, message: 'This payout key was already used for a different amount' };
    }
    const finished = await finishReservation(raced);
    if (!finished.ok) return finished;
    return {
      ok: true,
      already: true,
      data: {
        payout: await presentPayout(finished.payout),
        balance: await partySettlementBalance(partyType, partyId)
      }
    };
  }

  const finished = await finishReservation(created);
  if (!finished.ok) return finished;
  return {
    ok: true,
    already: false,
    data: {
      payout: await presentPayout(finished.payout),
      balance: await partySettlementBalance(partyType, partyId)
    }
  };
}

async function confirmEarningPayout({ admin, payoutId, paymentReference }) {
  const denied = requireAdmin(admin);
  if (denied) return denied;
  if (!mongoose.isValidObjectId(payoutId)) return { ok: false, status: 404, message: 'Payout not found' };
  const ref = String(paymentReference || '').trim();
  if (!REFERENCE_PATTERN.test(ref)) {
    return { ok: false, status: 400, message: 'A unique payment reference is required' };
  }
  const existing = await EarningPayout.findById(payoutId);
  if (!existing) return { ok: false, status: 404, message: 'Payout not found' };
  if (existing.status === 'confirmed') {
    if (existing.paymentReference !== ref) {
      return { ok: false, status: 409, message: 'This payout was already confirmed with a different reference' };
    }
    await settlePayout(existing);
    const applied = await applyPartyBalance(existing);
    if (!applied) return { ok: false, status: 409, message: 'Rider pending payout is below this amount' };
    const saved = await EarningPayout.findById(existing._id);
    return {
      ok: true,
      already: true,
      data: {
        payout: await presentPayout(saved),
        balance: await partySettlementBalance(saved.partyType, saved.partyId)
      }
    };
  }
  if (existing.status !== 'pending') {
    return { ok: false, status: 409, message: 'Only a pending payout can be confirmed' };
  }
  for (const slice of existing.allocations || []) {
    const hold = await EarningPayoutHold.findOne({ postingId: slice.postingId, 'reserves.key': existing.idempotencyKey });
    const slot = hold?.reserves?.find((row) => row.key === existing.idempotencyKey);
    if (!slot || slot.paise !== slice.paise) {
      return { ok: false, status: 409, message: 'Payout reserve is incomplete' };
    }
  }
  if (existing.partyType === 'rider') {
    const rider = await User.findById(existing.partyId).select('pendingPayout payoutApplyKeys');
    const amount = fromPaise(toPaise(existing.amount));
    const alreadyApplied = (rider?.payoutApplyKeys || []).includes(existing.idempotencyKey);
    if (!alreadyApplied && Number(rider?.pendingPayout || 0) < amount) {
      return { ok: false, status: 409, message: 'Rider pending payout is below this amount' };
    }
  }
  let updated;
  try {
    updated = await EarningPayout.findOneAndUpdate(
      { _id: existing._id, status: 'pending' },
      {
        $set: {
          status: 'confirmed',
          paymentReference: ref,
          confirmedBy: admin._id,
          confirmedAt: new Date()
        }
      },
      { returnDocument: 'after' }
    );
  } catch (err) {
    if (err && err.code === 11000) {
      return { ok: false, status: 409, message: 'This payment reference was already used' };
    }
    throw err;
  }
  if (!updated) {
    const current = await EarningPayout.findById(existing._id);
    if (current?.status === 'confirmed' && current.paymentReference === ref) {
      await settlePayout(current);
      await applyPartyBalance(current);
      const saved = await EarningPayout.findById(current._id);
      return {
        ok: true,
        already: true,
        data: {
          payout: await presentPayout(saved),
          balance: await partySettlementBalance(saved.partyType, saved.partyId)
        }
      };
    }
    if (current?.status === 'confirmed') {
      return { ok: false, status: 409, message: 'This payout was already confirmed with a different reference' };
    }
    return { ok: false, status: 409, message: 'Only a pending payout can be confirmed' };
  }
  await settlePayout(updated);
  const applied = await applyPartyBalance(updated);
  if (!applied) return { ok: false, status: 409, message: 'Rider pending payout is below this amount' };
  const saved = await EarningPayout.findById(updated._id);
  return {
    ok: true,
    already: false,
    data: {
      payout: await presentPayout(saved),
      balance: await partySettlementBalance(saved.partyType, saved.partyId)
    }
  };
}

async function flagEarningPayout({ admin, payoutId }) {
  const denied = requireAdmin(admin);
  if (denied) return denied;
  if (!mongoose.isValidObjectId(payoutId)) return { ok: false, status: 404, message: 'Payout not found' };
  const existing = await EarningPayout.findById(payoutId);
  if (!existing) return { ok: false, status: 404, message: 'Payout not found' };
  if (existing.status === 'pending' && existing.reconciliationRequired) {
    return {
      ok: true,
      already: true,
      data: {
        payout: await presentPayout(existing),
        balance: await partySettlementBalance(existing.partyType, existing.partyId)
      }
    };
  }
  if (existing.status !== 'pending') {
    return { ok: false, status: 409, message: 'Only a pending payout can be flagged for reconciliation' };
  }
  const updated = await EarningPayout.findOneAndUpdate(
    { _id: existing._id, status: 'pending', reconciliationRequired: { $ne: true } },
    {
      $set: {
        reconciliationRequired: true,
        reconciliationFlaggedAt: new Date(),
        reconciliationFlaggedBy: admin._id
      }
    },
    { returnDocument: 'after' }
  );
  if (!updated) {
    const current = await EarningPayout.findById(existing._id);
    if (current?.status === 'pending' && current.reconciliationRequired) {
      return {
        ok: true,
        already: true,
        data: {
          payout: await presentPayout(current),
          balance: await partySettlementBalance(current.partyType, current.partyId)
        }
      };
    }
    return { ok: false, status: 409, message: 'Only a pending payout can be flagged for reconciliation' };
  }
  return {
    ok: true,
    already: false,
    data: {
      payout: await presentPayout(updated),
      balance: await partySettlementBalance(updated.partyType, updated.partyId)
    }
  };
}

async function resolveUncertainNotSent({ admin, payoutId, evidence }) {
  const denied = requireAdmin(admin);
  if (denied) return denied;
  if (!mongoose.isValidObjectId(payoutId)) return { ok: false, status: 404, message: 'Payout not found' };
  const note = String(evidence || '').trim().replace(/\s+/g, ' ');
  if (note.length < 8 || note.length > 240) {
    return { ok: false, status: 400, message: 'Record why the external transfer was not sent' };
  }
  const current = await EarningPayout.findById(payoutId);
  if (!current) return { ok: false, status: 404, message: 'Payout not found' };
  if (!(current.status === 'pending' && current.reconciliationRequired)) {
    return { ok: false, status: 409, message: 'Only an uncertain payout can be closed as not sent' };
  }
  const updated = await EarningPayout.findOneAndUpdate(
    { _id: payoutId, status: 'pending', reconciliationRequired: true },
    {
      $set: {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledBy: admin._id,
        reconciliationEvidence: note
      }
    },
    { returnDocument: 'after' }
  );
  if (!updated) {
    return { ok: false, status: 409, message: 'Only an uncertain payout can be closed as not sent' };
  }
  await releaseKey(updated.idempotencyKey);
  return {
    ok: true,
    already: false,
    data: {
      payout: await presentPayout(updated),
      balance: await partySettlementBalance(updated.partyType, updated.partyId)
    }
  };
}

async function cancelEarningPayout({ admin, payoutId }) {
  const denied = requireAdmin(admin);
  if (denied) return denied;
  if (!mongoose.isValidObjectId(payoutId)) return { ok: false, status: 404, message: 'Payout not found' };
  const current = await EarningPayout.findById(payoutId);
  if (!current) return { ok: false, status: 404, message: 'Payout not found' };
  if (current.status === 'pending' && current.reconciliationRequired) {
    return { ok: false, status: 409, message: 'This payout is flagged for reconciliation' };
  }
  const updated = await EarningPayout.findOneAndUpdate(
    { _id: payoutId, status: 'pending', reconciliationRequired: { $ne: true } },
    { $set: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: admin._id } },
    { returnDocument: 'after' }
  );
  if (!updated) {
    const again = await EarningPayout.findById(payoutId);
    if (!again) return { ok: false, status: 404, message: 'Payout not found' };
    if (again.status === 'pending' && again.reconciliationRequired) {
      return { ok: false, status: 409, message: 'This payout is flagged for reconciliation' };
    }
    return { ok: false, status: 409, message: 'Only a pending payout can be cancelled' };
  }
  await releaseKey(updated.idempotencyKey);
  return {
    ok: true,
    already: false,
    data: {
      payout: await presentPayout(updated),
      balance: await partySettlementBalance(updated.partyType, updated.partyId)
    }
  };
}

function recipientPayout(row) {
  const uncertain = row.status === 'pending' && row.reconciliationRequired;
  return {
    id: String(row._id),
    amount: fromPaise(toPaise(row.amount)),
    status: uncertain ? 'uncertain' : row.status,
    paymentReference: row.status === 'confirmed' ? row.paymentReference || '' : '',
    createdAt: row.createdAt,
    confirmedAt: row.confirmedAt || null,
    cancelledAt: row.cancelledAt || null
  };
}

async function recipientEarningStatement(partyType, partyId) {
  if (!KINDS[partyType] || !mongoose.isValidObjectId(partyId)) {
    return { ok: false, status: 400, message: 'partyType and partyId are required' };
  }
  const party = await assertParty(partyType, partyId);
  if (!party.ok) return party;
  const rows = await EarningPayout.find({ partyType, partyId }).sort({ createdAt: -1 }).limit(100);
  return {
    ok: true,
    data: {
      balance: await partySettlementBalance(partyType, partyId),
      payouts: rows.map(recipientPayout)
    }
  };
}

async function listEarningPayouts({ partyType, partyId }) {
  if (!KINDS[partyType] || !mongoose.isValidObjectId(partyId)) {
    return { ok: false, status: 400, message: 'partyType and partyId are required' };
  }
  const party = await assertParty(partyType, partyId);
  if (!party.ok) return party;
  const rows = await EarningPayout.find({ partyType, partyId }).sort({ createdAt: -1 }).limit(100);
  return {
    ok: true,
    data: {
      balance: await partySettlementBalance(partyType, partyId),
      payouts: await presentPayouts(rows)
    }
  };
}

async function recoverPayouts() {
  const reserving = await EarningPayout.find({ status: 'reserving' });
  for (const payout of reserving) {
    await finishReservation(payout);
  }
  const holds = await EarningPayoutHold.find({ 'reserves.0': { $exists: true } });
  let fixed = 0;
  for (const hold of holds) {
    for (const slot of [...hold.reserves]) {
      const payout = await EarningPayout.findOne({ idempotencyKey: slot.key });
      if (!payout || payout.status === 'cancelled') {
        const released = await EarningPayoutHold.updateOne(
          { _id: hold._id, 'reserves.key': slot.key },
          { $pull: { reserves: { key: slot.key } } }
        );
        if (released.modifiedCount) fixed += 1;
        continue;
      }
      if (payout.status !== 'confirmed') continue;
      const settled = await EarningPayoutHold.updateOne(
        { _id: hold._id, 'reserves.key': slot.key },
        { $pull: { reserves: { key: slot.key } }, $inc: { paidPaise: slot.paise } }
      );
      if (settled.modifiedCount) fixed += 1;
    }
  }
  const unapplied = await EarningPayout.find({ status: 'confirmed', balanceApplied: { $ne: true } });
  for (const payout of unapplied) {
    const applied = await applyPartyBalance(payout);
    if (applied) fixed += 1;
  }
  return fixed;
}

module.exports = {
  createEarningPayout,
  confirmEarningPayout,
  cancelEarningPayout,
  flagEarningPayout,
  resolveUncertainNotSent,
  listEarningPayouts,
  recipientEarningStatement,
  partySettlementBalance,
  recoverPayouts,
  publicPayout
};
