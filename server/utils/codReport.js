/**
 * Admin COD figures from collection records.
 * Unpaid COD is pending only. Pending and rejected deposits do not reduce outstanding.
 * Period totals stay inside the selected dates. Opening outstanding is cash collected
 * before those dates minus deposits verified before those dates. Closing outstanding
 * is opening plus collected in the period minus deposits verified in the period.
 * Earnings and fees are not part of these totals.
 */
const Order = require('../models/Order');
const User = require('../models/User');
const Store = require('../models/Store');
const FinancialPosting = require('../models/FinancialPosting');
const CodDeposit = require('../models/CodDeposit');

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const toPaise = (amount) => Math.round(round2(amount) * 100);
const fromPaise = (paise) => paise / 100;

function rangeStart(createdAt) {
  if (!createdAt || createdAt.$gte == null) return null;
  const start = new Date(createdAt.$gte);
  return Number.isNaN(start.getTime()) ? null : start;
}

function dayFormat(range) {
  return range === 'yearly' ? '%Y-%m' : '%Y-%m-%d';
}

async function collectedCashByCollector(targetIds) {
  if (!targetIds?.length) return new Map();
  const rows = await FinancialPosting.aggregate([
    {
      $match: {
        kind: 'cod_collection',
        status: 'applied',
        targetId: { $in: targetIds }
      }
    },
    {
      $group: {
        _id: { targetId: '$targetId', orderId: '$orderId' },
        amount: { $max: '$amount' }
      }
    },
    { $group: { _id: '$_id.targetId', amount: { $sum: '$amount' } } }
  ]);
  return new Map(rows.map((row) => [String(row._id), round2(row.amount)]));
}

async function codReport(range, createdAt) {
  const orderMatch = {
    paymentMode: 'COD',
    paymentStatus: 'pending',
    status: { $nin: ['cancelled', 'rejected'] }
  };
  const postingMatch = { kind: 'cod_collection', status: 'applied' };
  if (createdAt) {
    orderMatch.createdAt = createdAt;
    postingMatch.createdAt = createdAt;
  }
  const format = dayFormat(range);

  const [pendingRows, pendingByDay, perOrder, collectedByDay] = await Promise.all([
    Order.aggregate([{ $match: orderMatch }, { $group: { _id: null, amount: { $sum: '$grandTotal' } } }]),
    Order.aggregate([
      { $match: orderMatch },
      {
        $group: {
          _id: { $dateToString: { format, date: '$createdAt' } },
          pendingCod: { $sum: '$grandTotal' }
        }
      }
    ]),
    FinancialPosting.aggregate([
      { $match: postingMatch },
      {
        $group: {
          _id: '$orderId',
          amount: { $max: '$amount' },
          targetId: { $first: '$targetId' }
        }
      }
    ]),
    FinancialPosting.aggregate([
      { $match: postingMatch },
      {
        $group: {
          _id: {
            day: { $dateToString: { format, date: '$createdAt' } },
            orderId: '$orderId'
          },
          amount: { $max: '$amount' }
        }
      },
      { $group: { _id: '$_id.day', collectedCod: { $sum: '$amount' } } }
    ])
  ]);

  const start = rangeStart(createdAt);
  const verifiedMatch = { status: 'verified' };
  if (createdAt) verifiedMatch.decidedAt = createdAt;
  const openingCollectionMatch = { kind: 'cod_collection', status: 'applied' };
  const openingDepositMatch = { status: 'verified' };
  if (start) {
    openingCollectionMatch.createdAt = { $lt: start };
    openingDepositMatch.decidedAt = { $lt: start };
  }
  const [verifiedRows, openingOrders, openingDeposits] = await Promise.all([
    CodDeposit.find(verifiedMatch).select('amount collectorId').lean(),
    start
      ? FinancialPosting.aggregate([
          { $match: openingCollectionMatch },
          {
            $group: {
              _id: '$orderId',
              amount: { $max: '$amount' },
              targetId: { $first: '$targetId' }
            }
          }
        ])
      : [],
    start ? CodDeposit.find(openingDepositMatch).select('amount collectorId').lean() : []
  ]);
  const verifiedPaise = verifiedRows.reduce((sum, row) => sum + toPaise(row.amount), 0);
  const verifiedCod = verifiedPaise / 100;
  const openingVerifiedPaise = openingDeposits.reduce((sum, row) => sum + toPaise(row.amount), 0);
  const periodCollectedPaise = perOrder.reduce((sum, row) => sum + toPaise(row.amount), 0);
  const openingCollectedPaise = openingOrders.reduce((sum, row) => sum + toPaise(row.amount), 0);

  const pendingCod = round2(pendingRows[0]?.amount || 0);
  const collectedCod = round2(perOrder.reduce((sum, row) => sum + Number(row.amount || 0), 0));
  const outstandingCod = Math.max(0, Math.round((collectedCod - verifiedCod) * 100) / 100);
  const openingOutstanding = fromPaise(openingCollectedPaise - openingVerifiedPaise);
  const verifiedDeposits = fromPaise(verifiedPaise);
  const closingOutstanding = fromPaise(openingCollectedPaise - openingVerifiedPaise + periodCollectedPaise - verifiedPaise);
  const targetIds = [
    ...new Set(
      [...perOrder, ...openingOrders, ...verifiedRows, ...openingDeposits]
        .map((row) => String(row.targetId || row.collectorId || ''))
        .filter(Boolean)
    )
  ];
  const orderIds = [...perOrder, ...openingOrders].map((row) => row._id).filter(Boolean);
  const [users, orders] = await Promise.all([
    User.find({ _id: { $in: targetIds } }).select('name phone role').lean(),
    Order.find({ _id: { $in: orderIds } }).select('storeId sellerEarning platformFee franchiseCommission').lean()
  ]);
  const usersById = Object.fromEntries(users.map((user) => [String(user._id), user]));
  const ordersById = Object.fromEntries(orders.map((order) => [String(order._id), order]));
  const sellerIds = users.filter((user) => user.role === 'store_owner').map((user) => user._id);
  const storeIds = [...new Set(orders.map((order) => String(order.storeId)).filter(Boolean))];
  const stores = await Store.find({
    $or: [{ _id: { $in: storeIds } }, { ownerId: { $in: sellerIds } }]
  }).select('name ownerId').lean();
  const storeNames = Object.fromEntries(stores.map((store) => [String(store._id), store.name]));

  const riderTotals = new Map();
  const storeTotals = new Map();
  const blankRider = (user) => ({
    _id: user._id,
    name: user.name,
    phone: user.phone,
    collectedCash: 0,
    openingCollectedPaise: 0,
    periodCollectedPaise: 0,
    openingVerifiedPaise: 0,
    periodVerifiedPaise: 0
  });
  const blankStore = (storeId, ownerId) => ({
    _id: storeId,
    storeId,
    ownerId: ownerId || null,
    storeName: storeNames[String(storeId)] || 'Unknown',
    collectedCash: 0,
    openingCollectedPaise: 0,
    periodCollectedPaise: 0,
    openingVerifiedPaise: 0,
    periodVerifiedPaise: 0
  });
  const addCollection = (row, bucket) => {
    const amount = round2(row.amount);
    const paise = toPaise(row.amount);
    const user = usersById[String(row.targetId)];
    const order = ordersById[String(row._id)];
    if (user?.role === 'driver') {
      const key = String(user._id);
      const current = riderTotals.get(key) || blankRider(user);
      if (bucket === 'period') {
        current.collectedCash = round2(current.collectedCash + amount);
        current.periodCollectedPaise += paise;
      } else current.openingCollectedPaise += paise;
      riderTotals.set(key, current);
    }
    if (user?.role === 'store_owner' && order?.storeId) {
      const key = String(order.storeId);
      const current = storeTotals.get(key) || blankStore(order.storeId, user._id);
      current.ownerId = user._id;
      if (bucket === 'period') {
        current.collectedCash = round2(current.collectedCash + amount);
        current.periodCollectedPaise += paise;
      } else current.openingCollectedPaise += paise;
      storeTotals.set(key, current);
    }
  };
  for (const row of perOrder) addCollection(row, 'period');
  for (const row of openingOrders) addCollection(row, 'opening');

  const ownersWithStores = new Set([...storeTotals.values()].map((row) => String(row.ownerId)));
  const spareStores = stores
    .filter((store) => !ownersWithStores.has(String(store.ownerId)) && !storeTotals.has(String(store._id)))
    .sort((a, b) => String(a._id).localeCompare(String(b._id)));
  const spareOwners = new Set();
  for (const store of spareStores) {
    const ownerKey = String(store.ownerId);
    if (spareOwners.has(ownerKey)) continue;
    const hasCash = [...verifiedRows, ...openingDeposits].some((row) => String(row.collectorId) === ownerKey);
    if (!hasCash) continue;
    spareOwners.add(ownerKey);
    storeTotals.set(String(store._id), blankStore(store._id, store.ownerId));
  }

  const applyDeposits = (rows, bucket) => {
    const byOwner = new Map();
    for (const row of rows) {
      const user = usersById[String(row.collectorId)];
      const paise = toPaise(row.amount);
      if (user?.role === 'driver') {
        const key = String(user._id);
        const current = riderTotals.get(key) || blankRider(user);
        if (bucket === 'period') current.periodVerifiedPaise += paise;
        else current.openingVerifiedPaise += paise;
        riderTotals.set(key, current);
      } else if (user?.role === 'store_owner') {
        byOwner.set(String(user._id), (byOwner.get(String(user._id)) || 0) + paise);
      }
    }
    for (const [ownerId, paise] of byOwner) {
      const owned = [...storeTotals.values()]
        .filter((store) => String(store.ownerId) === ownerId)
        .sort((a, b) => String(a.storeId).localeCompare(String(b.storeId)));
      if (!owned.length || !paise) continue;
      let left = paise;
      owned.forEach((store, index) => {
        const cap = bucket === 'period' ? store.periodCollectedPaise : store.openingCollectedPaise;
        const take = index === owned.length - 1 ? left : Math.min(left, Math.max(0, cap));
        if (bucket === 'period') store.periodVerifiedPaise += take;
        else store.openingVerifiedPaise += take;
        left -= take;
      });
    }
  };
  applyDeposits(verifiedRows, 'period');
  applyDeposits(openingDeposits, 'opening');

  const withOutstanding = (row) => {
    const openingOutstandingPaise = row.openingCollectedPaise - row.openingVerifiedPaise;
    const periodCollectedPaise = row.periodCollectedPaise != null ? row.periodCollectedPaise : toPaise(row.collectedCash);
    const closingOutstandingPaise = openingOutstandingPaise + periodCollectedPaise - row.periodVerifiedPaise;
    return {
      ...row,
      openingOutstanding: fromPaise(openingOutstandingPaise),
      verifiedDeposits: fromPaise(row.periodVerifiedPaise),
      closingOutstanding: fromPaise(closingOutstandingPaise)
    };
  };
  const present = (row) => {
    const next = { ...row };
    delete next.openingCollectedPaise;
    delete next.openingVerifiedPaise;
    delete next.periodCollectedPaise;
    delete next.periodVerifiedPaise;
    delete next.ownerId;
    return next;
  };

  return {
    pendingCod,
    collectedCod,
    outstandingCod,
    verifiedDeposits,
    openingOutstanding,
    closingOutstanding,
    riders: [...riderTotals.values()].map(withOutstanding).map(present).sort((a, b) => b.collectedCash - a.collectedCash),
    stores: [...storeTotals.values()].map(withOutstanding).map(present).sort((a, b) => b.collectedCash - a.collectedCash),
    pendingByDay: new Map(pendingByDay.map((row) => [row._id, round2(row.pendingCod)])),
    collectedByDay: new Map(collectedByDay.map((row) => [row._id, round2(row.collectedCod)]))
  };
}

module.exports = { codReport, collectedCashByCollector, round2 };
