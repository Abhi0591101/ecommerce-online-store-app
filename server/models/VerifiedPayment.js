const mongoose = require('mongoose');

/** Durable Razorpay verification records — survives server restart (abuse case #14). */
const VerifiedPaymentSchema = new mongoose.Schema(
  {
    paymentId: { type: String, required: true, unique: true, index: true },
    razorpayOrderId: { type: String, default: '', index: true },
    amountPaise: { type: Number, default: null },
    method: { type: String, default: '' },
    used: { type: Boolean, default: false, index: true },
    usedAt: Date,
    source: { type: String, enum: ['verify', 'webhook', 'unknown'], default: 'unknown' }
  },
  { timestamps: true }
);

// Auto-expire after 30 days (TTL index)
VerifiedPaymentSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

module.exports = mongoose.model('VerifiedPayment', VerifiedPaymentSchema);
