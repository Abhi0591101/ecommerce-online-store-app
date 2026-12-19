/**
 * Durable delivery settlement for standalone Mongo.
 * A unique posting row is claimed first. The balance or ledger update is a
 * separate conditional write that can be repeated without a second credit.
 * A pending row is recovered by the next completion or recoverPendingFinancialPostings.
 */
const FinancialPosting = require('../models/FinancialPosting');
const User = require('../models/User');
const Order = require('../models/Order');
const Franchise = require('../models/Franchise');

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

function riderEarningAmount(delivery) {
  const charge = Number(delivery?.deliveryCharge);
  if (Number.isFinite(charge) && charge > 0) return round2(charge);
  return 30;
}

async function claimPosting(spec) {
  try {
    const posting = await FinancialPosting.create({ ...spec, status: 'pending' });
    return { posting, alreadyApplied: false };
  } catch (err) {
    if (!err || err.code !== 11000) throw err;
    const posting = await FinancialPosting.findOne({ idempotencyKey: spec.idempotencyKey });
    if (!posting) throw err;
    return { posting, alreadyApplied: posting.status === 'applied' };
  }
}

function queryOptions(session) {
  return session ? { session } : {};
}

async function existsIn(model, filter, session) {
  const query = model.exists(filter);
  if (session) query.session(session);
  return Boolean(await query);
}

async function markApplied(postingId, session) {
  await FinancialPosting.updateOne(
    { _id: postingId, status: 'pending' },
    { $set: { status: 'applied', appliedAt: new Date() } },
    queryOptions(session)
  );
}

async function applyRiderCredit(posting, session) {
  const key = posting.idempotencyKey;
  const amount = round2(posting.amount);
  const updated = await User.updateOne(
    { _id: posting.targetId, earningCreditKeys: { $ne: key } },
    {
      $inc: {
        todayEarnings: amount,
        monthEarnings: amount,
        pendingPayout: amount,
        completedDeliveries: 1
      },
      $addToSet: { earningCreditKeys: key }
    },
    queryOptions(session)
  );
  const credited =
    updated.matchedCount === 1 ||
    (await existsIn(User, { _id: posting.targetId, earningCreditKeys: key }, session));
  if (!credited) return false;
  if (posting.deliveryId) {
    const Delivery = require('../models/Delivery');
    await Delivery.updateOne(
      { _id: posting.deliveryId, earningPaid: { $ne: true } },
      { $set: { earningPaid: true } },
      queryOptions(session)
    );
  }
  return true;
}

async function applyFranchiseLedger(posting, session) {
  const orderId = posting.orderId;
  const meta = posting.meta || {};
  const updated = await Franchise.updateOne(
    {
      _id: posting.targetId,
      commissionLedger: { $not: { $elemMatch: { orderId } } }
    },
    {
      $push: {
        commissionLedger: {
          amount: round2(posting.amount),
          note: meta.note || `Delivery commission · ${meta.orderNumber || ''}`,
          weekOf: meta.weekOf || new Date().toISOString().slice(0, 10),
          status: 'pending',
          at: new Date(),
          orderId,
          orderNumber: meta.orderNumber || ''
        }
      }
    },
    queryOptions(session)
  );
  const present =
    updated.matchedCount === 1 ||
    (await existsIn(
      Franchise,
      { _id: posting.targetId, commissionLedger: { $elemMatch: { orderId } } },
      session
    ));
  if (!present) return false;
  if (updated.matchedCount === 1) {
    try {
      const FranchiseNotification = require('../models/FranchiseNotification');
      await FranchiseNotification.create({
        franchiseId: posting.targetId,
        type: 'payment',
        title: 'Delivery commission earned',
        body: `₹${round2(posting.amount)} on order ${meta.orderNumber || ''}`,
        meta: { orderId, orderNumber: meta.orderNumber || '', dedupeKey: posting.idempotencyKey }
      });
    } catch {
      /* notice is not the financial entry */
    }
  }
  await Order.updateOne(
    { _id: orderId, franchiseCommissionPosted: { $ne: true } },
    { $set: { franchiseCommissionPosted: true } },
    queryOptions(session)
  );
  return true;
}

async function applyPosting(posting, session) {
  if (posting.kind === 'rider_earning') return applyRiderCredit(posting, session);
  if (posting.kind === 'franchise_commission') return applyFranchiseLedger(posting, session);
  if (posting.kind === 'seller_settlement') return true;
  if (posting.kind === 'cod_collection') {
    const { applyCodCollection } = require('./codCollection');
    return applyCodCollection(posting, session);
  }
  return false;
}

async function postOnce(spec) {
  const { posting, alreadyApplied } = await claimPosting(spec);
  if (alreadyApplied) return { ok: true, already: true, posting };
  const inPlace = await applyPosting(posting);
  if (!inPlace) return { ok: false, pending: true, posting };
  await markApplied(posting._id);
  const saved = await FinancialPosting.findById(posting._id);
  return { ok: true, already: false, posting: saved };
}

async function postRiderEarning(order, delivery) {
  if (!delivery?.driverId) return null;
  const amount = riderEarningAmount(delivery);
  return postOnce({
    idempotencyKey: `rider-earning:${delivery._id}`,
    kind: 'rider_earning',
    orderId: order._id,
    deliveryId: delivery._id,
    targetId: delivery.driverId,
    amount,
    meta: { orderNumber: order.orderNumber, deliveryCharge: delivery.deliveryCharge || 0 }
  });
}

async function postFranchiseCommission(order) {
  if (!order || order.status !== 'completed') return order;
  if (!order.franchiseId || !(Number(order.franchiseCommission) > 0)) return order;
  const amount = round2(order.franchiseCommission);
  await postOnce({
    idempotencyKey: `franchise-commission:${order._id}`,
    kind: 'franchise_commission',
    orderId: order._id,
    targetId: order.franchiseId,
    amount,
    meta: {
      orderNumber: order.orderNumber,
      franchiseCommissionPct: order.franchiseCommissionPct,
      deliveryFee: order.deliveryFee,
      note: `Delivery commission · ${order.orderNumber}`,
      weekOf: new Date().toISOString().slice(0, 10)
    }
  });
  return Order.findById(order._id);
}

async function postCodCollection(order, collectorId, method) {
  if (!order || order.status !== 'completed') return null;
  return postOnce({
    idempotencyKey: `cod-collection:${order._id}`,
    kind: 'cod_collection',
    orderId: order._id,
    targetId: collectorId,
    amount: round2(order.grandTotal),
    meta: {
      orderNumber: order.orderNumber,
      method,
      grandTotal: round2(order.grandTotal)
    }
  });
}

async function postSellerSettlement(order) {
  if (!order || order.status !== 'completed') return null;
  return postOnce({
    idempotencyKey: `seller-settlement:${order._id}`,
    kind: 'seller_settlement',
    orderId: order._id,
    targetId: order.storeId?._id || order.storeId,
    amount: round2(order.sellerEarning),
    meta: {
      orderNumber: order.orderNumber,
      sellerEarning: round2(order.sellerEarning),
      platformFee: round2(order.platformFee)
    }
  });
}

function shouldCreditRider(order, delivery) {
  if (!delivery?.driverId) return false;
  if (delivery.status !== 'delivered' || !delivery.otpVerified) return false;
  if (order.orderType === 'pickup' || order.fulfillmentLock === 'pickup') return false;
  if (order.deliveryMethod === 'seller_own' || order.fulfillmentLock === 'seller_own') return false;
  return true;
}

async function postDeliveryFinancials({ order, delivery }) {
  if (!order || order.status !== 'completed') return { ok: false };
  const seller = await postSellerSettlement(order);
  const franchise = await postFranchiseCommission(order);
  const rider = shouldCreditRider(order, delivery) ? await postRiderEarning(order, delivery) : null;
  return { ok: true, seller, franchise, rider };
}

async function recoverPendingFinancialPostings(limit = 50, extraFilter = {}) {
  const pending = await FinancialPosting.find({ status: 'pending', ...extraFilter }).limit(limit);
  let recovered = 0;
  for (const posting of pending) {
    const inPlace = await applyPosting(posting);
    if (!inPlace) continue;
    await markApplied(posting._id);
    recovered += 1;
  }
  const { recoverCodRemittance } = require('./codRemittance');
  await recoverCodRemittance();
  const { recoverPayouts } = require('./payoutSettlement');
  await recoverPayouts();
  return recovered;
}

module.exports = {
  riderEarningAmount,
  postOnce,
  postRiderEarning,
  postFranchiseCommission,
  postSellerSettlement,
  postCodCollection,
  postDeliveryFinancials,
  recoverPendingFinancialPostings,
  applyPosting,
  markApplied
};
