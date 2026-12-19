const { recoverExhaustedRefund, listRefundJobs } = require('../utils/refundService');

const listRefunds = async (req, res, next) => {
  try {
    const result = await listRefundJobs({
      admin: req.user,
      status: req.query.status,
      q: req.query.q,
      page: req.query.page,
      limit: req.query.limit
    });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({ success: true, data: result.data });
  } catch (error) {
    return next(error);
  }
};

const recoverRefund = async (req, res, next) => {
  try {
    const result = await recoverExhaustedRefund({ admin: req.user, jobId: req.params.id });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    return res.json({ success: true, data: result.data });
  } catch (error) {
    return next(error);
  }
};

module.exports = { listRefunds, recoverRefund };
