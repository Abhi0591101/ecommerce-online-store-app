const mongoose = require('mongoose');

/** Durable Razorpay refund tracking — never rely on console-only errors. */
const RefundJobSchema = new mongoose.Schema(
  {
    paymentId: { type: String, required: true, index: true },
    razorpayOrderId: { type: String, default: '', index: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    paymentAttemptId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentAttempt' },
    amountPaise: { type: Number, default: null },
    reason: { type: String, default: '' },
    status: {
      type: String,
      enum: ['pending', 'processing', 'succeeded', 'failed', 'skipped'],
      default: 'pending',
      index: true
    },
    razorpayRefundId: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: '' },
    idempotencyKey: { type: String, required: true, unique: true },
    nextRetryAt: { type: Date, default: Date.now, index: true },
    resolvedAt: Date
  },
  { timestamps: true }
);

RefundJobSchema.index({ status: 1, nextRetryAt: 1 });

module.exports = mongoose.model('RefundJob', RefundJobSchema);
