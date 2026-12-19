const mongoose = require('mongoose');

/**
 * Admin payout of existing earning postings.
 * `reserving` holds the planned slices before the source rows are locked.
 * Pending reserves those slices. Confirmed has a unique payment reference.
 * Cancelled releases the reserve. This row does not move COD cash or wallets.
 */
const EarningPayoutSchema = new mongoose.Schema(
  {
    idempotencyKey: { type: String, required: true, unique: true },
    partyType: { type: String, required: true, enum: ['seller', 'rider', 'franchise'] },
    partyId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    amount: { type: Number, required: true },
    allocations: [
      {
        _id: false,
        postingId: { type: mongoose.Schema.Types.ObjectId, required: true },
        orderId: { type: mongoose.Schema.Types.ObjectId },
        paise: { type: Number, required: true }
      }
    ],
    status: {
      type: String,
      enum: ['reserving', 'pending', 'confirmed', 'cancelled'],
      default: 'reserving',
      index: true
    },
    paymentReference: { type: String, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    confirmedAt: Date,
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    cancelledAt: Date,
    reconciliationRequired: { type: Boolean, default: false },
    reconciliationFlaggedAt: Date,
    reconciliationFlaggedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reconciliationEvidence: { type: String, default: '' },
    balanceApplied: { type: Boolean, default: false }
  },
  { timestamps: true }
);

EarningPayoutSchema.index({ partyType: 1, partyId: 1, status: 1 });
EarningPayoutSchema.index(
  { paymentReference: 1 },
  { unique: true, partialFilterExpression: { paymentReference: { $type: 'string', $gt: '' } } }
);

module.exports = mongoose.model('EarningPayout', EarningPayoutSchema);
