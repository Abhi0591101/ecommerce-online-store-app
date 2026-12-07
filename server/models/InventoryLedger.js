const mongoose = require('mongoose');

/**
 * Append-only inventory adjustment history.
 * stockQuantity on StoreProductPricing = sellable available units
 * (holds decrement available immediately; confirmed sales stay decremented).
 */
const InventoryLedgerSchema = new mongoose.Schema(
  {
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    delta: { type: Number, required: true },
    balanceAfter: { type: Number, default: null },
    status: {
      type: String,
      enum: ['pending', 'committed', 'aborted'],
      default: 'committed',
      index: true
    },
    committedAt: Date,
    reason: {
      type: String,
      required: true,
      enum: [
        'hold_reserve',
        'hold_release',
        'hold_expire',
        'sale_decrement',
        'order_cancel_restore',
        'manual_set',
        'manual_adjust',
        'compensation',
        'reconciliation'
      ]
    },
    actorType: {
      type: String,
      enum: ['system', 'customer', 'seller', 'admin'],
      default: 'system'
    },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    referenceType: { type: String, default: '' },
    referenceId: { type: String, default: '', index: true },
    /** Dedup key — unique when set (do not also set index:true on the field) */
    idempotencyKey: { type: String, default: '' },
    note: { type: String, default: '' },
    meta: { type: mongoose.Schema.Types.Mixed }
  },
  { timestamps: true }
);

InventoryLedgerSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } }
  }
);

module.exports = mongoose.model('InventoryLedger', InventoryLedgerSchema);
