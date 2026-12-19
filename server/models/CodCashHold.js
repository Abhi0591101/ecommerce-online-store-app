const mongoose = require('mongoose');

/**
 * Per-collector reservation. Pending deposits sit in `reserves` until
 * verification moves that cash into `verifiedPaise` or rejection removes it.
 */
const CodCashHoldSchema = new mongoose.Schema(
  {
    collectorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    verifiedPaise: { type: Number, default: 0 },
    reserves: [
      {
        _id: false,
        key: { type: String, required: true },
        paise: { type: Number, required: true },
        reference: { type: String, default: '' },
        at: { type: Date, default: Date.now }
      }
    ]
  },
  { timestamps: true }
);

module.exports = mongoose.model('CodCashHold', CodCashHoldSchema);
