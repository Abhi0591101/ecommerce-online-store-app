const fs = require('fs');
const ReturnEvidence = require('../models/ReturnEvidence');
const {
  createReturnRequest,
  listOwnReturns,
  getOwnReturn,
  decideReturn,
  listSellerReturns,
  getSellerReturn
} = require('../utils/returnRequest');

function sendError(res, err) {
  const status = err.statusCode || 500;
  if (status >= 500) return res.status(status).json({ success: false, message: 'Return request failed' });
  return res.status(status).json({ success: false, message: err.message });
}

const uploadReturnEvidence = async (req, res, next) => {
  try {
    if (!req.user || req.user.role !== 'customer') {
      return res.status(403).json({ success: false, message: 'Only a customer can upload return evidence' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'A photo is required' });
    }
    const url = `/api/media/return-evidence/${req.file.filename}`;
    const row = await ReturnEvidence.create({
      userId: req.user._id,
      url,
      filename: req.file.filename
    });
    return res.status(201).json({
      success: true,
      data: { id: row._id, url }
    });
  } catch (err) {
    if (req.file?.path) {
      fs.unlink(req.file.path, () => {});
    }
    return next(err);
  }
};

const postReturn = async (req, res) => {
  try {
    const result = await createReturnRequest({ customer: req.user, body: req.body });
    return res.status(result.duplicate ? 200 : 201).json({
      success: true,
      duplicate: result.duplicate,
      data: result.returnRequest
    });
  } catch (err) {
    return sendError(res, err);
  }
};

const getReturns = async (req, res) => {
  try {
    const data = await listOwnReturns(req.user);
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const getReturn = async (req, res) => {
  try {
    const data = await getOwnReturn(req.user, req.params.id);
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const disputeReturn = async (req, res) => {
  try {
    const data = await decideReturn({
      actor: req.user,
      returnId: req.params.id,
      action: 'dispute',
      reason: req.body?.reason
    });
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const sellerReturns = async (req, res) => {
  try {
    const data = await listSellerReturns(req.user);
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const sellerReturn = async (req, res) => {
  try {
    const data = await getSellerReturn(req.user, req.params.id);
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const sellerDecision = (action) => async (req, res) => {
  try {
    const data = await decideReturn({
      actor: req.user,
      returnId: req.params.id,
      action,
      reason: req.body?.reason
    });
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const adminDecision = async (req, res) => {
  try {
    const action = req.body?.decision === 'approved' ? 'final_approve' : req.body?.decision === 'rejected' ? 'final_reject' : '';
    const data = await decideReturn({
      actor: req.user,
      returnId: req.params.id,
      action,
      reason: req.body?.reason
    });
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

module.exports = {
  uploadReturnEvidence,
  postReturn,
  getReturns,
  getReturn,
  disputeReturn,
  sellerReturns,
  sellerReturn,
  sellerDecision,
  adminDecision
};
