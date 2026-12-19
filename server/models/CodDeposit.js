const mongoose = require('mongoose');

/**
 * One COD cash handover. Pending and rejected rows do not reduce outstanding.
 * Verification is a separate conditional update from the collector's reserve.
 */
const CodDepositSchema = new mongoose.Schema(
  {
    idempotencyKey: { type: String, required: true, unique: true },
    collectorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    amount: { type: Number, required: true },
    reference: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'verified', 'rejected'],
      default: 'pending',
      index: true
    },
    submittedAt: { type: Date, default: Date.now },
    decidedAt: Date,
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    decisionNote: { type: String, default: '' }
  },
  { timestamps: true }
);

CodDepositSchema.index({ collectorId: 1, status: 1 });

module.exports = mongoose.model('CodDeposit', CodDepositSchema);
