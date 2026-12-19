const mongoose = require('mongoose');

/**
 * Persist checkout + Razorpay payment attempts for refresh recovery,
 * duplicate prevention, and late-payment reconciliation.
 */
const PaymentAttemptSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: [
        'pending_payment',
        'paid',
        'placing',
        'placed',
        'expired',
        'abandoned',
        'refunded',
        'failed'
      ],
      default: 'pending_payment',
      index: true
    },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    customerName: { type: String, default: '' },
    customerPhone: { type: String, default: '', index: true },
    deliveryAddress: { type: String, default: '' },
    pincode: { type: String, default: '' },
    city: { type: String, default: '' },
    orderType: { type: String, enum: ['delivery', 'pickup'], default: 'delivery' },
    timeSlot: { type: String, default: '' },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
        productName: String,
        unitSpec: String,
        quantity: Number,
        unitPrice: Number
      }
    ],
    itemsTotal: { type: Number, default: 0 },
    deliveryFee: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    walletUsed: { type: Number, default: 0 },
    grandTotal: { type: Number, default: 0 },
    amountPaise: { type: Number, default: 0 },
    couponCode: { type: String, default: '' },
    reservationId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryReservation' },
    /** Hash of the checkout token proven when this Razorpay order was created. */
    checkoutTokenHash: { type: String, default: '' },
    razorpayOrderId: { type: String, default: '', index: true },
    razorpayPaymentId: { type: String, default: '', index: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    idempotencyKey: { type: String, default: '', index: true },
    /** Opaque token required to read/recover this attempt (blocks cross-customer access #15) */
    accessToken: { type: String, required: true, index: true },
    quoteSnapshot: { type: mongoose.Schema.Types.Mixed },
    expiresAt: { type: Date, required: true, index: true },
    lastError: { type: String, default: '' },
    /** Dedup webhook processing */
    webhookProcessedAt: Date
  },
  { timestamps: true }
);

PaymentAttemptSchema.index({ status: 1, expiresAt: 1 });
PaymentAttemptSchema.index({ razorpayPaymentId: 1 }, { sparse: true });

module.exports = mongoose.model('PaymentAttempt', PaymentAttemptSchema);
