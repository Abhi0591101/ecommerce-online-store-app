const crypto = require('crypto');
const mongoose = require('mongoose');
const RefundJob = require('../models/RefundJob');
const Order = require('../models/Order');
const PaymentAttempt = require('../models/PaymentAttempt');

const LEASE_MS = 90 * 1000;
const MAX_ATTEMPTS = 12;
const NETWORK_CODES = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED']);

function redactGatewayText(value) {
  return String(value || '')
    .replace(/rzp_(?:test|live)_[A-Za-z0-9]+/g, '[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeGatewayError(err) {
  const statusCode = Number(err?.statusCode || err?.response?.status) || null;
  const nested = err?.error && typeof err.error === 'object' ? err.error : {};
  const code = redactGatewayText(nested.code || (typeof err?.code === 'string' ? err.code : '')).slice(0, 80);
  const description = redactGatewayText(
    nested.description || (typeof err?.message === 'string' ? err.message : '')
  ).slice(0, 240);
  const lastError = [statusCode ? String(statusCode) : '', code, description].filter(Boolean).join(' ').slice(0, 300) || 'gateway error';
  return { statusCode, code, description, lastError };
}

function classifyGatewayFailure(err, phase) {
  const parsed = sanitizeGatewayError(err);
  const status = parsed.statusCode;
  const network = NETWORK_CODES.has(parsed.code);
  if (phase === 'refund' && (network || status === 408 || status === 409 || (status != null && status >= 500) || !status)) {
    return { ...parsed, failureClass: 'uncertain' };
  }
  if (network || !status || status === 408 || status === 429 || status >= 500) {
    return { ...parsed, failureClass: 'retryable' };
  }
  return { ...parsed, failureClass: 'permanent' };
}

function positivePaise(value) {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount <= 0) return null;
  return amount;
}

function refundRows(listed) {
  return Array.isArray(listed?.items) ? listed.items : [];
}

function processedRefunds(rows) {
  return rows.filter((row) => row?.status === 'processed' && row.id);
}

function confirmProcessedRefund(job, payment, rows) {
  const target = positivePaise(job.amountPaise) || positivePaise(payment?.amount) || 0;
  const processed = processedRefunds(rows);
  const done = processed.reduce((sum, row) => sum + (positivePaise(row.amount) || 0), 0);
  const pending = rows.find((row) => row?.status === 'pending' && row.id);
  if (target > 0 && done >= target && processed[0]?.id) {
    return { confirmed: true, refundId: String(processed[0].id), remaining: Math.max(0, Number(payment?.amount || 0) - done) };
  }
  if (pending) return { confirmed: false, uncertain: true, refundId: String(pending.id), remaining: 0 };
  const captured = positivePaise(payment?.amount) || 0;
  const remaining = Math.max(0, captured - done);
  return { confirmed: false, uncertain: false, refundId: '', remaining };
}

/**
 * Enqueue durable refund. Duplicate paymentId keys collapse via idempotencyKey.
 */
async function enqueueRefund({
  paymentId,
  razorpayOrderId = '',
  orderId = null,
  paymentAttemptId = null,
  amountPaise = null,
  reason = ''
}, options = {}) {
  if (!paymentId) return { ok: false, skipped: true, message: 'no paymentId' };
  const idempotencyKey = `refund:${paymentId}`;
  try {
    const existing = await RefundJob.findOne({ idempotencyKey });
    if (existing) {
      if (existing.status === 'succeeded') return { ok: true, job: existing, duplicate: true };
      if (['pending', 'processing', 'failed'].includes(existing.status)) {
        return { ok: true, job: existing, duplicate: true };
      }
    }
    const job = await RefundJob.create({
      paymentId: String(paymentId),
      razorpayOrderId: razorpayOrderId || '',
      orderId: orderId || undefined,
      paymentAttemptId: paymentAttemptId || undefined,
      amountPaise,
      reason: String(reason || '').slice(0, 200),
      status: 'pending',
      idempotencyKey,
      nextRetryAt: new Date()
    });
    if (orderId) {
      await Order.updateOne(
        { _id: orderId },
        { $set: { refundStatus: 'pending_auto', refundJobId: job._id } }
      );
    }
    if (options.schedule !== false) {
      setImmediate(() => {
        processRefundJob(job._id, options.gateway).catch(() => {});
      });
    }
    return { ok: true, job };
  } catch (err) {
    if (err && err.code === 11000) {
      const job = await RefundJob.findOne({ idempotencyKey });
      return { ok: true, job, duplicate: true };
    }
    throw err;
  }
}

async function claimRefundJob(jobId) {
  const workerId = `rw_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date();
  const claimed = await RefundJob.findOneAndUpdate(
    {
      _id: jobId,
      $or: [
        {
          status: { $in: ['pending', 'failed', 'uncertain'] },
          failureClass: { $ne: 'permanent' },
          nextRetryAt: { $lte: now },
          attempts: { $lt: MAX_ATTEMPTS }
        },
        {
          status: 'processing',
          leaseExpiresAt: { $lte: now },
          attempts: { $lt: MAX_ATTEMPTS }
        },
        // Gateway succeeded but local DB mark failed — resume local completion
        {
          status: 'processing',
          gatewayRefundSucceededAt: { $ne: null },
          razorpayRefundId: { $gt: '' }
        }
      ]
    },
    {
      $set: {
        status: 'processing',
        workerId,
        leaseExpiresAt: new Date(Date.now() + LEASE_MS),
        lastAttemptAt: new Date()
      },
      $inc: { attempts: 1 }
    },
    { new: true }
  );
  if (!claimed || claimed.workerId !== workerId) return null;
  return claimed;
}

async function recordFailure(claimed, parsed) {
  claimed.failureClass = parsed.failureClass;
  claimed.gatewayStatusCode = parsed.statusCode;
  claimed.gatewayErrorCode = parsed.code;
  claimed.gatewayErrorDescription = parsed.description;
  claimed.lastError = parsed.lastError;
  claimed.workerId = '';
  claimed.leaseExpiresAt = null;
  if (parsed.failureClass === 'permanent' || claimed.attempts >= (claimed.maxAttempts || MAX_ATTEMPTS)) {
    claimed.status = 'failed';
    if (parsed.failureClass !== 'permanent' && parsed.failureClass !== 'uncertain') claimed.failureClass = 'retryable';
    claimed.resolvedAt = new Date();
  } else if (parsed.failureClass === 'uncertain') {
    claimed.status = 'uncertain';
    claimed.resolvedAt = null;
    claimed.nextRetryAt = new Date(Date.now() + Math.min(60, claimed.attempts) * 60 * 1000);
  } else {
    claimed.status = 'failed';
    claimed.failureClass = 'retryable';
    claimed.resolvedAt = null;
    claimed.nextRetryAt = new Date(Date.now() + Math.min(60, claimed.attempts) * 60 * 1000);
  }
  await claimed.save();
  await pushRefundAlert(claimed);
  return claimed;
}

async function markRefundSucceeded(claimed, refundId) {
  claimed.status = 'succeeded';
  claimed.failureClass = '';
  claimed.razorpayRefundId = refundId;
  claimed.gatewayRefundSucceededAt = claimed.gatewayRefundSucceededAt || new Date();
  claimed.resolvedAt = new Date();
  claimed.lastError = '';
  claimed.gatewayErrorCode = '';
  claimed.gatewayErrorDescription = '';
  claimed.workerId = '';
  claimed.leaseExpiresAt = null;
  await claimed.save();
  await markEntitiesRefunded(claimed);
  return claimed;
}

async function loadGatewayRefunds(rzp, paymentId) {
  const payment = await rzp.payments.fetch(paymentId);
  const listed = await rzp.payments.fetchMultipleRefund(paymentId, { count: 20 });
  return { payment, rows: refundRows(listed) };
}

async function processRefundJob(jobId, gateway = null) {
  const claimed = await claimRefundJob(jobId);
  if (!claimed) return null;

  try {
    const rzp = gateway || await require('./razorpayClient').getRazorpay();
    let payment;
    let rows;
    try {
      const loaded = await loadGatewayRefunds(rzp, claimed.paymentId);
      payment = loaded.payment;
      rows = loaded.rows;
    } catch (fetchErr) {
      return recordFailure(claimed, classifyGatewayFailure(fetchErr, 'fetch'));
    }

    const confirmed = confirmProcessedRefund(claimed, payment, rows);
    if (confirmed.confirmed && confirmed.refundId) {
      return markRefundSucceeded(claimed, confirmed.refundId);
    }
    if (confirmed.uncertain) {
      claimed.razorpayRefundId = confirmed.refundId || '';
      return recordFailure(claimed, {
        failureClass: 'uncertain',
        statusCode: null,
        code: 'REFUND_PENDING',
        description: 'A Razorpay refund is pending and has not been confirmed',
        lastError: 'REFUND_PENDING A Razorpay refund is pending and has not been confirmed'
      });
    }

    if (!['captured', 'authorized'].includes(payment.status)) {
      claimed.status = 'skipped';
      claimed.failureClass = 'permanent';
      claimed.lastError = `payment status ${payment.status}`;
      claimed.resolvedAt = new Date();
      claimed.workerId = '';
      claimed.leaseExpiresAt = null;
      await claimed.save();
      return claimed;
    }

    const placed = await Order.findOne({
      $or: [
        { razorpayPaymentId: claimed.paymentId },
        { paymentTxnId: claimed.paymentId }
      ],
      status: { $nin: ['cancelled', 'rejected'] },
      paymentStatus: 'paid'
    }).select('_id');
    if (placed && !claimed.orderId) {
      claimed.status = 'skipped';
      claimed.failureClass = 'permanent';
      claimed.lastError = 'order_exists_for_payment';
      claimed.resolvedAt = new Date();
      claimed.workerId = '';
      claimed.leaseExpiresAt = null;
      await claimed.save();
      return claimed;
    }

    const wanted = positivePaise(claimed.amountPaise) || confirmed.remaining;
    const amount = Math.min(wanted, confirmed.remaining);
    if (amount <= 0) {
      return recordFailure(claimed, {
        failureClass: 'uncertain',
        statusCode: null,
        code: 'REFUND_UNCONFIRMED',
        description: 'No confirmed Razorpay refund id was found',
        lastError: 'REFUND_UNCONFIRMED No confirmed Razorpay refund id was found'
      });
    }

    let refund;
    try {
      refund = await rzp.payments.refund(claimed.paymentId, {
        amount,
        receipt: `rfnd_${claimed.paymentId}_${claimed.attempts}`.slice(0, 40),
        notes: { reason: String(claimed.reason || 'Auto refund').slice(0, 100) }
      });
    } catch (refundErr) {
      return recordFailure(claimed, classifyGatewayFailure(refundErr, 'refund'));
    }

    const outcome = String(refund?.status || '');
    const refundId = String(refund?.id || '').trim();
    if (outcome === 'processed' && refundId) {
      claimed.gatewayRefundSucceededAt = new Date();
      claimed.workerId = '';
      claimed.leaseExpiresAt = null;
      await claimed.save();
      return markRefundSucceeded(claimed, refundId);
    }
    if (outcome === 'pending' && refundId) {
      claimed.razorpayRefundId = refundId;
      return recordFailure(claimed, {
        failureClass: 'uncertain',
        statusCode: null,
        code: 'REFUND_PENDING',
        description: 'Razorpay accepted the refund but has not processed it',
        lastError: 'REFUND_PENDING Razorpay accepted the refund but has not processed it'
      });
    }
    return recordFailure(claimed, {
      failureClass: 'uncertain',
      statusCode: null,
      code: 'REFUND_UNCONFIRMED',
      description: 'Razorpay did not confirm a processed refund',
      lastError: 'REFUND_UNCONFIRMED Razorpay did not confirm a processed refund'
    });
  } catch (err) {
    return recordFailure(claimed, classifyGatewayFailure(err, 'refund'));
  }
}

function publicRefundJob(job) {
  return {
    id: String(job._id),
    paymentId: job.paymentId,
    status: job.status,
    failureClass: job.failureClass || '',
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    lastError: job.lastError || '',
    gatewayStatusCode: job.gatewayStatusCode,
    gatewayErrorCode: job.gatewayErrorCode || '',
    gatewayErrorDescription: job.gatewayErrorDescription || '',
    razorpayRefundId: job.razorpayRefundId || ''
  };
}

async function recoverExhaustedRefund({ admin, jobId, gateway = null }) {
  if (!admin || admin.role !== 'superadmin') {
    return { ok: false, status: 403, message: 'Only a superadmin can recover a refund' };
  }
  if (!mongoose.isValidObjectId(jobId)) return { ok: false, status: 404, message: 'Refund job not found' };
  const job = await RefundJob.findById(jobId);
  if (!job) return { ok: false, status: 404, message: 'Refund job not found' };
  const exhausted = job.attempts >= (job.maxAttempts || MAX_ATTEMPTS) || job.failureClass === 'permanent';
  if (!exhausted || !['failed', 'uncertain'].includes(job.status)) {
    return { ok: false, status: 409, message: 'Only an exhausted refund can be recovered' };
  }
  job.recoveredBy = admin._id;
  job.recoveredAt = new Date();
  const rzp = gateway || await require('./razorpayClient').getRazorpay();
  let payment;
  let rows;
  try {
    const loaded = await loadGatewayRefunds(rzp, job.paymentId);
    payment = loaded.payment;
    rows = loaded.rows;
  } catch (err) {
    const parsed = classifyGatewayFailure(err, 'fetch');
    job.lastError = parsed.lastError;
    job.gatewayStatusCode = parsed.statusCode;
    job.gatewayErrorCode = parsed.code;
    job.gatewayErrorDescription = parsed.description;
    job.failureClass = parsed.failureClass === 'uncertain' ? 'retryable' : parsed.failureClass;
    await job.save();
    return { ok: false, status: 502, message: parsed.lastError };
  }
  const confirmed = confirmProcessedRefund(job, payment, rows);
  if (confirmed.confirmed && confirmed.refundId) {
    await markRefundSucceeded(job, confirmed.refundId);
    return { ok: true, data: { job: publicRefundJob(job), recovered: 'confirmed' } };
  }
  if (confirmed.uncertain) {
    job.status = 'uncertain';
    job.failureClass = 'uncertain';
    job.razorpayRefundId = confirmed.refundId || '';
    job.gatewayRefundSucceededAt = null;
    job.resolvedAt = null;
    job.nextRetryAt = new Date(Date.now() + 60 * 1000);
    job.workerId = '';
    job.leaseExpiresAt = null;
    job.lastError = 'REFUND_PENDING A Razorpay refund is pending and has not been confirmed';
    await job.save();
    return { ok: true, data: { job: publicRefundJob(job), recovered: 'uncertain' } };
  }
  if (!['captured', 'authorized'].includes(payment.status)) {
    job.status = 'skipped';
    job.failureClass = 'permanent';
    job.lastError = `payment status ${payment.status}`;
    job.resolvedAt = new Date();
    job.workerId = '';
    job.leaseExpiresAt = null;
    await job.save();
    return { ok: true, data: { job: publicRefundJob(job), recovered: 'skipped' } };
  }
  job.status = 'pending';
  job.failureClass = '';
  job.attempts = 0;
  job.resolvedAt = null;
  job.lastError = '';
  job.gatewayStatusCode = null;
  job.gatewayErrorCode = '';
  job.gatewayErrorDescription = '';
  job.gatewayRefundSucceededAt = null;
  job.nextRetryAt = new Date();
  job.workerId = '';
  job.leaseExpiresAt = null;
  await job.save();
  return { ok: true, data: { job: publicRefundJob(job), recovered: 'reopened' } };
}

async function markEntitiesRefunded(job) {
  if (job.orderId) {
    await Order.updateOne(
      { _id: job.orderId },
      {
        $set: {
          paymentStatus: 'refunded',
          refundStatus: 'processed',
          refundNote: job.reason || 'Auto refund processed'
        }
      }
    );
  }
  if (job.paymentAttemptId) {
    await PaymentAttempt.updateOne(
      { _id: job.paymentAttemptId },
      { $set: { status: 'refunded', lastError: job.reason || '' } }
    );
  }
  await PaymentAttempt.updateMany(
    { razorpayPaymentId: job.paymentId, status: { $ne: 'placed' } },
    { $set: { status: 'refunded' } }
  );
}

async function pushRefundAlert(job) {
  try {
    const { pushAdminAlert } = require('./adminAlerts');
    await pushAdminAlert({
      type: 'refund_failed',
      title: 'Refund needs attention',
      body: `Payment ${job.paymentId}: ${job.lastError || job.reason}`,
      entityType: 'refund',
      entityId: job._id,
      linkTab: 'payments',
      dedupeKey: `refund_fail:${job.paymentId}`
    });
  } catch {
    /* non-blocking */
  }
}

async function processDueRefunds(limit = 20, gateway = null) {
  const due = await RefundJob.find({
    $or: [
      {
        status: { $in: ['pending', 'failed', 'uncertain'] },
        failureClass: { $ne: 'permanent' },
        nextRetryAt: { $lte: new Date() },
        attempts: { $lt: MAX_ATTEMPTS }
      },
      {
        status: 'processing',
        leaseExpiresAt: { $lte: new Date() }
      },
      {
        status: 'processing',
        gatewayRefundSucceededAt: { $ne: null },
        resolvedAt: null
      }
    ]
  })
    .sort({ nextRetryAt: 1 })
    .limit(limit)
    .select('_id');
  let n = 0;
  for (const row of due) {
    await processRefundJob(row._id, gateway);
    n += 1;
  }
  return n;
}

async function reconcilePaidAttemptsWithoutOrders() {
  const stale = await PaymentAttempt.find({
    status: 'paid',
    orderId: null,
    razorpayPaymentId: { $ne: '' },
    updatedAt: { $lte: new Date(Date.now() - 2 * 60 * 1000) }
  }).limit(50);

  let n = 0;
  for (const attempt of stale) {
    // Skip if order appeared for this payment
    const order = await Order.findOne({
      $or: [
        { razorpayPaymentId: attempt.razorpayPaymentId },
        { paymentTxnId: attempt.razorpayPaymentId }
      ]
    }).select('_id');
    if (order) {
      await PaymentAttempt.updateOne(
        { _id: attempt._id },
        { $set: { orderId: order._id, status: 'placed' } }
      );
      continue;
    }
    await enqueueRefund({
      paymentId: attempt.razorpayPaymentId,
      razorpayOrderId: attempt.razorpayOrderId,
      paymentAttemptId: attempt._id,
      amountPaise: attempt.amountPaise,
      reason: 'Paid without placed order — auto refund'
    });
    n += 1;
  }
  return n;
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function gatewayRefundState(job) {
  if (job.status === 'succeeded' && job.razorpayRefundId) return 'processed';
  if (job.razorpayRefundId) return 'pending';
  return 'none';
}

async function listRefundJobs({ admin, status = '', q = '', page = 1, limit = 20 }) {
  if (!admin || admin.role !== 'superadmin') {
    return { ok: false, status: 403, message: 'Only a superadmin can view refunds' };
  }
  const allowed = ['pending', 'processing', 'uncertain', 'failed', 'succeeded', 'skipped'];
  const filter = {};
  if (status && allowed.includes(status)) filter.status = status;
  const query = String(q || '').trim().slice(0, 80);
  if (query) {
    const pattern = new RegExp(escapeRegex(query), 'i');
    const orders = await Order.find({ orderNumber: pattern }).select('_id').limit(50).lean();
    filter.$or = [
      { paymentId: pattern },
      { razorpayRefundId: pattern },
      { orderId: { $in: orders.map((row) => row._id) } }
    ];
  }
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
  const [total, rows] = await Promise.all([
    RefundJob.countDocuments(filter),
    RefundJob.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean()
  ]);
  const orderIds = rows.map((row) => row.orderId).filter(Boolean);
  const attemptIds = rows.map((row) => row.paymentAttemptId).filter(Boolean);
  const paymentIds = rows.map((row) => row.paymentId).filter(Boolean);
  const adminIds = rows.map((row) => row.recoveredBy).filter(Boolean);
  const attemptFilter = [];
  if (attemptIds.length) attemptFilter.push({ _id: { $in: attemptIds } });
  if (paymentIds.length) attemptFilter.push({ razorpayPaymentId: { $in: paymentIds } });
  const User = require('../models/User');
  const [orders, attempts, admins] = await Promise.all([
    Order.find({ _id: { $in: orderIds } }).select('orderNumber grandTotal').lean(),
    attemptFilter.length
      ? PaymentAttempt.find({ $or: attemptFilter }).select('amountPaise razorpayPaymentId').lean()
      : [],
    User.find({ _id: { $in: adminIds } }).select('name').lean()
  ]);
  const orderById = Object.fromEntries(orders.map((row) => [String(row._id), row]));
  const attemptById = Object.fromEntries(attempts.map((row) => [String(row._id), row]));
  const attemptByPayment = Object.fromEntries(attempts.filter((row) => row.razorpayPaymentId).map((row) => [row.razorpayPaymentId, row]));
  const adminById = Object.fromEntries(admins.map((row) => [String(row._id), row]));
  const jobs = rows.map((row) => {
    const order = orderById[String(row.orderId)];
    const attempt = attemptById[String(row.paymentAttemptId)] || attemptByPayment[row.paymentId];
    const paymentPaise = positivePaise(attempt?.amountPaise) || (order ? Math.round(Number(order.grandTotal || 0) * 100) : null);
    const intendedPaise = positivePaise(row.amountPaise);
    const gatewayRefundStatus = gatewayRefundState(row);
    return {
      id: String(row._id),
      orderId: row.orderId ? String(row.orderId) : '',
      orderNumber: order?.orderNumber || '',
      paymentId: row.paymentId,
      razorpayRefundId: row.razorpayRefundId || '',
      paymentPaise,
      intendedPaise,
      processedPaise: gatewayRefundStatus === 'processed' ? intendedPaise : 0,
      reason: row.reason || '',
      status: row.status,
      gatewayRefundStatus,
      attempts: row.attempts || 0,
      maxAttempts: row.maxAttempts || MAX_ATTEMPTS,
      lastAttemptAt: row.lastAttemptAt || (row.attempts ? row.updatedAt : null),
      lastError: row.lastError || '',
      gatewayStatusCode: row.gatewayStatusCode,
      gatewayErrorCode: row.gatewayErrorCode || '',
      gatewayErrorDescription: row.gatewayErrorDescription || '',
      failureClass: row.failureClass || '',
      recoveredByName: adminById[String(row.recoveredBy)]?.name || '',
      recoveredAt: row.recoveredAt || null,
      createdAt: row.createdAt,
      canRecover: (row.attempts >= (row.maxAttempts || MAX_ATTEMPTS) || row.failureClass === 'permanent')
        && ['failed', 'uncertain'].includes(row.status)
    };
  });
  return {
    ok: true,
    data: {
      jobs,
      page: safePage,
      limit: safeLimit,
      total,
      pages: Math.max(1, Math.ceil(total / safeLimit))
    }
  };
}

module.exports = {
  enqueueRefund,
  processRefundJob,
  processDueRefunds,
  reconcilePaidAttemptsWithoutOrders,
  recoverExhaustedRefund,
  listRefundJobs,
  claimRefundJob,
  sanitizeGatewayError,
  classifyGatewayFailure
};
