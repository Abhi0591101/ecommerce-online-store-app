const {
  selectReturnMethod,
  assignReturnRider,
  verifyReturnHandover,
  confirmReturnReceipt,
  customerLogistics,
  sellerLogistics
} = require('../utils/returnLogistics');

function sendError(res, err) {
  const status = err.statusCode || 500;
  if (status >= 500) return res.status(status).json({ success: false, message: 'Return logistics failed' });
  return res.status(status).json({ success: false, message: err.message });
}

const selectMethod = async (req, res) => {
  try {
    const data = await selectReturnMethod({
      actor: req.user,
      returnId: req.params.id,
      method: req.body?.method,
      returnPickupCharge: req.body?.returnPickupCharge
    });
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const assignRider = async (req, res) => {
  try {
    const data = await assignReturnRider({
      actor: req.user,
      returnId: req.params.id,
      driverId: req.body?.driverId
    });
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const handover = async (req, res) => {
  try {
    const data = await verifyReturnHandover({
      actor: req.user,
      returnId: req.params.id,
      code: req.body?.code
    });
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const receive = async (req, res) => {
  try {
    const data = await confirmReturnReceipt({
      actor: req.user,
      returnId: req.params.id,
      code: req.body?.code
    });
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const customerView = async (req, res) => {
  try {
    const data = await customerLogistics(req.user, req.params.id);
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

const sellerView = async (req, res) => {
  try {
    const data = await sellerLogistics(req.user, req.params.id);
    return res.json({ success: true, data });
  } catch (err) {
    return sendError(res, err);
  }
};

module.exports = { selectMethod, assignRider, handover, receive, customerView, sellerView };
