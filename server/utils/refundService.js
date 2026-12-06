const RefundJob = require('../models/RefundJob');
const Order = require('../models/Order');
const PaymentAttempt = require('../models/PaymentAttempt');

/**
 * Enqueue durable refund. Duplicate paymentId+reason keys collapse via idempotencyKey.
 */
async function enqueueRefund({
  paymentId,
  razorpayOrderId = '',
  orderId = null,
  paymentAttemptId = null,
  amountPaise = null,
  reason = ''
}) {
  if (!paymentId) return { ok: false, skipped: true, message: 'no paymentId' };
  const idempotencyKey = `refund:${paymentId}`;
  try {
    const existing = await RefundJob.findOne({ idempotencyKey });
    if (existing) {
      if (existing.status === 'succeeded') return { ok: true, job: existing, duplicate: true };
      if (existing.status === 'pending' || existing.status === 'processing' || existing.status === 'failed') {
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
    // Fire async process (non-blocking)
    setImmediate(() => {
      processRefundJob(job._id).catch(() => {});
    });
    return { ok: true, job };
  } catch (err) {
    if (err && err.code === 11000) {
      const job = await RefundJob.findOne({ idempotencyKey });
      return { ok: true, job, duplicate: true };
    }
    throw err;
  }
}

async function processRefundJob(jobId) {
  const claimed = await RefundJob.findOneAndUpdate(
    {
      _id: jobId,
      status: { $in: ['pending', 'failed'] },
      nextRetryAt: { $lte: new Date() }
    },
    {
      $set: { status: 'processing' },
      $inc: { attempts: 1 }
    },
    { new: true }
  );
  if (!claimed) return null;

  try {
    const { getRazorpay } = require('./razorpayClient');
    const rzp = await getRazorpay();

    // Verify payment status before refund
    let payment;
    try {
      payment = await rzp.payments.fetch(claimed.paymentId);
    } catch (fetchErr) {
      claimed.status = 'failed';
      claimed.lastError = `fetch: ${fetchErr.message}`;
      claimed.nextRetryAt = new Date(Date.now() + Math.min(60, claimed.attempts) * 60 * 1000);
      await claimed.save();
      await pushRefundAlert(claimed);
      return claimed;
    }

    if (payment.status === 'refunded') {
      claimed.status = 'succeeded';
      claimed.razorpayRefundId = payment.refund_status || 'already_refunded';
      claimed.resolvedAt = new Date();
      await claimed.save();
      await markEntitiesRefunded(claimed);
      return claimed;
    }

    if (!['captured', 'authorized'].includes(payment.status)) {
      claimed.status = 'skipped';
      claimed.lastError = `payment status ${payment.status}`;
      claimed.resolvedAt = new Date();
      await claimed.save();
      return claimed;
    }

    const refund = await rzp.payments.refund(claimed.paymentId, {
      notes: { reason: String(claimed.reason || 'Auto refund').slice(0, 100) }
    });

    claimed.status = 'succeeded';
    claimed.razorpayRefundId = refund?.id || '';
    claimed.resolvedAt = new Date();
    claimed.lastError = '';
    await claimed.save();
    await markEntitiesRefunded(claimed);
    return claimed;
  } catch (err) {
    claimed.status = 'failed';
    claimed.lastError = err.message || String(err);
    claimed.nextRetryAt = new Date(Date.now() + Math.min(60, claimed.attempts) * 60 * 1000);
    await claimed.save();
    await pushRefundAlert(claimed);
    return claimed;
  }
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

/** Process due refund jobs (background). */
async function processDueRefunds(limit = 20) {
  const due = await RefundJob.find({
    status: { $in: ['pending', 'failed'] },
    nextRetryAt: { $lte: new Date() }
  })
    .sort({ nextRetryAt: 1 })
    .limit(limit)
    .select('_id');
  let n = 0;
  for (const row of due) {
    await processRefundJob(row._id);
    n += 1;
  }
  return n;
}

/**
 * Reconcile captured payments without orders → enqueue refund.
 */
async function reconcilePaidAttemptsWithoutOrders() {
  const stale = await PaymentAttempt.find({
    status: 'paid',
    orderId: null,
    razorpayPaymentId: { $ne: '' },
    updatedAt: { $lte: new Date(Date.now() - 2 * 60 * 1000) }
  }).limit(50);

  let n = 0;
  for (const attempt of stale) {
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

module.exports = {
  enqueueRefund,
  processRefundJob,
  processDueRefunds,
  reconcilePaidAttemptsWithoutOrders
};
