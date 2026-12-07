const crypto = require('crypto');
const RefundJob = require('../models/RefundJob');
const Order = require('../models/Order');
const PaymentAttempt = require('../models/PaymentAttempt');

const LEASE_MS = 90 * 1000;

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
}) {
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

async function claimRefundJob(jobId) {
  const workerId = `rw_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date();
  const claimed = await RefundJob.findOneAndUpdate(
    {
      _id: jobId,
      $or: [
        {
          status: { $in: ['pending', 'failed'] },
          nextRetryAt: { $lte: now },
          attempts: { $lt: 12 }
        },
        {
          status: 'processing',
          leaseExpiresAt: { $lte: now },
          attempts: { $lt: 12 }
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
        leaseExpiresAt: new Date(Date.now() + LEASE_MS)
      },
      $inc: { attempts: 1 }
    },
    { new: true }
  );
  if (!claimed || claimed.workerId !== workerId) return null;
  return claimed;
}

async function processRefundJob(jobId) {
  const claimed = await claimRefundJob(jobId);
  if (!claimed) return null;

  try {
    const { getRazorpay } = require('./razorpayClient');
    const rzp = await getRazorpay();

    // Resume after gateway success + local DB failure
    if (claimed.gatewayRefundSucceededAt && claimed.razorpayRefundId) {
      claimed.status = 'succeeded';
      claimed.resolvedAt = new Date();
      claimed.lastError = '';
      claimed.workerId = '';
      claimed.leaseExpiresAt = null;
      await claimed.save();
      await markEntitiesRefunded(claimed);
      return claimed;
    }

    let payment;
    try {
      payment = await rzp.payments.fetch(claimed.paymentId);
    } catch (fetchErr) {
      claimed.status = 'failed';
      claimed.lastError = `fetch: ${fetchErr.message}`;
      claimed.nextRetryAt = new Date(Date.now() + Math.min(60, claimed.attempts) * 60 * 1000);
      claimed.workerId = '';
      claimed.leaseExpiresAt = null;
      await claimed.save();
      await pushRefundAlert(claimed);
      return claimed;
    }

    if (payment.status === 'refunded' || payment.amount_refunded > 0) {
      claimed.status = 'succeeded';
      claimed.razorpayRefundId = claimed.razorpayRefundId || 'already_refunded';
      claimed.gatewayRefundSucceededAt = claimed.gatewayRefundSucceededAt || new Date();
      claimed.resolvedAt = new Date();
      claimed.workerId = '';
      claimed.leaseExpiresAt = null;
      await claimed.save();
      await markEntitiesRefunded(claimed);
      return claimed;
    }

    if (!['captured', 'authorized'].includes(payment.status)) {
      claimed.status = 'skipped';
      claimed.lastError = `payment status ${payment.status}`;
      claimed.resolvedAt = new Date();
      claimed.workerId = '';
      claimed.leaseExpiresAt = null;
      await claimed.save();
      return claimed;
    }

    // Do not refund if an order was successfully placed for this payment
    const placed = await Order.findOne({
      $or: [
        { razorpayPaymentId: claimed.paymentId },
        { paymentTxnId: claimed.paymentId }
      ],
      status: { $nin: ['cancelled', 'rejected'] },
      paymentStatus: 'paid'
    }).select('_id');
    if (placed && !claimed.orderId) {
      // Paid attempt race: order exists — abort orphan refund
      claimed.status = 'skipped';
      claimed.lastError = 'order_exists_for_payment';
      claimed.resolvedAt = new Date();
      claimed.workerId = '';
      claimed.leaseExpiresAt = null;
      await claimed.save();
      return claimed;
    }

    const refund = await rzp.payments.refund(claimed.paymentId, {
      notes: { reason: String(claimed.reason || 'Auto refund').slice(0, 100) }
    });

    // Persist gateway success BEFORE local entity updates (crash window recoverable)
    claimed.razorpayRefundId = refund?.id || '';
    claimed.gatewayRefundSucceededAt = new Date();
    claimed.workerId = '';
    claimed.leaseExpiresAt = null;
    await claimed.save();

    claimed.status = 'succeeded';
    claimed.resolvedAt = new Date();
    claimed.lastError = '';
    await claimed.save();
    await markEntitiesRefunded(claimed);
    return claimed;
  } catch (err) {
    // If gateway already recorded success, keep that and retry local only
    if (claimed.gatewayRefundSucceededAt) {
      claimed.lastError = `local_after_gateway: ${err.message || String(err)}`;
      claimed.nextRetryAt = new Date(Date.now() + 60 * 1000);
      claimed.workerId = '';
      claimed.leaseExpiresAt = null;
      await claimed.save();
      await pushRefundAlert(claimed);
      return claimed;
    }
    claimed.status = claimed.attempts >= (claimed.maxAttempts || 12) ? 'failed' : 'failed';
    claimed.lastError = err.message || String(err);
    claimed.nextRetryAt = new Date(Date.now() + Math.min(60, claimed.attempts) * 60 * 1000);
    claimed.workerId = '';
    claimed.leaseExpiresAt = null;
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

async function processDueRefunds(limit = 20) {
  const due = await RefundJob.find({
    $or: [
      {
        status: { $in: ['pending', 'failed'] },
        nextRetryAt: { $lte: new Date() },
        attempts: { $lt: 12 }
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
    await processRefundJob(row._id);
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

module.exports = {
  enqueueRefund,
  processRefundJob,
  processDueRefunds,
  reconcilePaidAttemptsWithoutOrders,
  claimRefundJob
};
