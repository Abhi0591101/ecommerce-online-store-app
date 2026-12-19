const {
  createEarningPayout,
  confirmEarningPayout,
  cancelEarningPayout,
  flagEarningPayout,
  resolveUncertainNotSent,
  listEarningPayouts
} = require('../utils/payoutSettlement');

const createPayout = async (req, res, next) => {
  try {
    const result = await createEarningPayout({ admin: req.user, ...req.body });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.status(result.already ? 200 : 201).json({ success: true, already: Boolean(result.already), data: result.data });
  } catch (error) {
    return next(error);
  }
};

const confirmPayout = async (req, res, next) => {
  try {
    const result = await confirmEarningPayout({
      admin: req.user,
      payoutId: req.params.id,
      paymentReference: req.body?.paymentReference
    });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({ success: true, already: Boolean(result.already), data: result.data });
  } catch (error) {
    return next(error);
  }
};

const cancelPayout = async (req, res, next) => {
  try {
    const result = await cancelEarningPayout({ admin: req.user, payoutId: req.params.id });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({ success: true, data: result.data });
  } catch (error) {
    return next(error);
  }
};

const flagPayout = async (req, res, next) => {
  try {
    const result = await flagEarningPayout({ admin: req.user, payoutId: req.params.id });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({ success: true, already: Boolean(result.already), data: result.data });
  } catch (error) {
    return next(error);
  }
};

const resolveNotSent = async (req, res, next) => {
  try {
    const result = await resolveUncertainNotSent({
      admin: req.user,
      payoutId: req.params.id,
      evidence: req.body?.evidence
    });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({ success: true, data: result.data });
  } catch (error) {
    return next(error);
  }
};

const listPayouts = async (req, res, next) => {
  try {
    const result = await listEarningPayouts({
      partyType: req.query.partyType,
      partyId: req.query.partyId
    });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({ success: true, data: result.data });
  } catch (error) {
    return next(error);
  }
};

module.exports = { createPayout, confirmPayout, cancelPayout, flagPayout, resolveNotSent, listPayouts };
