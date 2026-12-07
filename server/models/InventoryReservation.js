const mongoose = require('mongoose');

/** Soft hold on stock during checkout/payment (default TTL 10 minutes). */
const InventoryReservationSchema = new mongoose.Schema(
  {
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        quantity: { type: Number, required: true, min: 1 },
        productName: { type: String, default: '' }
      }
    ],
    status: {
      type: String,
      // releasing = claimed for stock restore (crash-safe mid-state)
      enum: ['held', 'releasing', 'confirmed', 'released', 'expired'],
      default: 'held',
      index: true
    },
    expiresAt: { type: Date, required: true, index: true },
    customerPhone: { type: String, default: '' },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    /**
     * Guest ownership: server-generated opaque token (NOT phone).
     * Required for all guest reserve/pay/release/recover operations.
     */
    checkoutTokenHash: { type: String, default: '', index: true },
    paymentAttemptId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentAttempt' },
    razorpayOrderId: { type: String, default: '', index: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', index: true },
    releaseReason: { type: String, default: '' },
    releaseStartedAt: Date,
    releaseWorkerId: { type: String, default: '' },
    releasedAt: Date,
    confirmedAt: Date,
    stockRestoreComplete: { type: Boolean, default: false }
  },
  { timestamps: true }
);

InventoryReservationSchema.index({ status: 1, expiresAt: 1 });

module.exports = mongoose.model('InventoryReservation', InventoryReservationSchema);
