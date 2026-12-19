const mongoose = require('mongoose');

/**
 * One durable financial entry per idempotency key.
 * `pending` means the row exists but the balance or ledger effect may still need to be applied.
 */
const FinancialPostingSchema = new mongoose.Schema(
  {
    idempotencyKey: { type: String, required: true, unique: true },
    kind: {
      type: String,
      required: true,
      enum: ['rider_earning', 'franchise_commission', 'seller_settlement', 'cod_collection']
    },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', index: true },
    deliveryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Delivery' },
    targetId: { type: mongoose.Schema.Types.ObjectId },
    amount: { type: Number, required: true },
    status: {
      type: String,
      enum: ['pending', 'applied'],
      default: 'pending',
      index: true
    },
    appliedAt: Date,
    meta: { type: mongoose.Schema.Types.Mixed }
  },
  { timestamps: true }
);

module.exports = mongoose.model('FinancialPosting', FinancialPostingSchema);
