const CodDeposit = require('../models/CodDeposit');
const User = require('../models/User');
const {
  submitCodDeposit,
  decideCodDeposit,
  collectorCodBalance,
  publicDeposit
} = require('../utils/codRemittance');

const ROLE_LABEL = { driver: 'Rider', store_owner: 'Seller' };

const submitDeposit = async (req, res, next) => {
  try {
    const result = await submitCodDeposit({
      collector: req.user,
      amount: req.body ? req.body.amount : undefined,
      reference: req.body ? req.body.reference : undefined,
      idempotencyKey: req.body ? req.body.idempotencyKey : undefined
    });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    res.status(result.already ? 200 : 201).json({ success: true, data: result.data });
  } catch (error) {
    next(error);
  }
};

const getOwnRemittance = async (req, res, next) => {
  try {
    if (!req.user || !['driver', 'store_owner'].includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Only a rider or store owner can view COD deposits' });
    }
    const deposits = await CodDeposit.find({ collectorId: req.user._id }).sort({ createdAt: -1 }).limit(100).lean();
    const balance = await collectorCodBalance(req.user._id);
    res.json({ success: true, data: { balance, deposits: deposits.map(publicDeposit) } });
  } catch (error) {
    next(error);
  }
};

const listDeposits = async (req, res, next) => {
  try {
    const filter = {};
    const status = String(req.query.status || '').trim();
    if (status) {
      if (!['pending', 'verified', 'rejected'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Unknown deposit status' });
      }
      filter.status = status;
    }
    if (req.query.collectorId) {
      filter.collectorId = req.query.collectorId;
    }
    const deposits = await CodDeposit.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    const rows = deposits.map(publicDeposit);
    const userIds = [...new Set(rows.flatMap((row) => [row.collectorId, row.decidedBy].filter(Boolean)))];
    const users = await User.find({ _id: { $in: userIds } }).select('name role').lean();
    const usersById = Object.fromEntries(users.map((user) => [String(user._id), user]));
    const collectorIds = [...new Set(rows.map((row) => row.collectorId).filter(Boolean))];
    const balances = new Map();
    await Promise.all(
      collectorIds.map(async (id) => {
        balances.set(id, await collectorCodBalance(id));
      })
    );
    res.json({
      success: true,
      data: {
        deposits: rows.map((row) => {
          const collector = usersById[row.collectorId];
          const admin = row.decidedBy ? usersById[row.decidedBy] : null;
          return {
            ...row,
            collectorName: collector?.name || 'Unknown',
            collectorRole: collector?.role || '',
            collectorRoleLabel: ROLE_LABEL[collector?.role] || collector?.role || '—',
            outstanding: balances.get(row.collectorId)?.outstanding ?? 0,
            decidedByName: admin?.name || ''
          };
        })
      }
    });
  } catch (error) {
    next(error);
  }
};

const verifyDeposit = async (req, res, next) => {
  try {
    const result = await decideCodDeposit({
      depositId: req.params.id,
      admin: req.user,
      action: 'verify',
      note: req.body ? req.body.note : undefined
    });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    res.json({ success: true, data: result.data });
  } catch (error) {
    next(error);
  }
};

const rejectDeposit = async (req, res, next) => {
  try {
    const result = await decideCodDeposit({
      depositId: req.params.id,
      admin: req.user,
      action: 'reject',
      note: req.body ? req.body.note : undefined
    });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    res.json({ success: true, data: result.data });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  submitDeposit,
  getOwnRemittance,
  listDeposits,
  verifyDeposit,
  rejectDeposit
};
