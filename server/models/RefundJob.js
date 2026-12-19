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
      enum: ['pending', 'processing', 'succeeded', 'failed', 'skipped', 'uncertain'],
      default: 'pending',
      index: true
    },
    failureClass: {
      type: String,
      enum: ['', 'retryable', 'permanent', 'uncertain'],
      default: ''
    },
    gatewayStatusCode: { type: Number, default: null },
    gatewayErrorCode: { type: String, default: '' },
    gatewayErrorDescription: { type: String, default: '' },
    razorpayRefundId: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 12 },
    lastAttemptAt: Date,
    recoveredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    recoveredAt: Date,
    lastError: { type: String, default: '' },
    idempotencyKey: { type: String, required: true, unique: true },
    nextRetryAt: { type: Date, default: Date.now, index: true },
    /** Multi-worker lease — prevents duplicate concurrent processing */
    workerId: { type: String, default: '' },
    leaseExpiresAt: { type: Date, default: null },
    gatewayRefundSucceededAt: { type: Date, default: null },
    resolvedAt: Date
  },
  { timestamps: true }
);

RefundJobSchema.index({ status: 1, nextRetryAt: 1 });

module.exports = mongoose.model('RefundJob', RefundJobSchema);
