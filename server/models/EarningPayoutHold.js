const mongoose = require('mongoose');

/**
 * Per earning posting. Pending payouts sit in `reserves`.
 * Confirmation moves that paise into `paidPaise` once.
 */
const EarningPayoutHoldSchema = new mongoose.Schema(
  {
    postingId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    paidPaise: { type: Number, default: 0 },
    reserves: [
      {
        _id: false,
        key: { type: String, required: true },
        paise: { type: Number, required: true },
        at: { type: Date, default: Date.now }
      }
    ]
  },
  { timestamps: true }
);

module.exports = mongoose.model('EarningPayoutHold', EarningPayoutHoldSchema);
