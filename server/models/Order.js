const mongoose = require('mongoose');

const OrderItemSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  productName: { type: String, required: true },
  unitSpec: { type: String, required: true },
  quantity: { type: Number, required: true, min: 1 },
  unitPrice: { type: Number, required: true },
  totalPrice: { type: Number, required: true },
  /**
   * Copied at purchase. No defaults, so older lines stay without a snapshot.
   */
  returnPolicy: {
    policySet: { type: Boolean },
    perishable: { type: Boolean },
    returnEligible: { type: Boolean },
    returnWindow: { type: String, enum: ['24h', '2d', '3d', '7d', ''] },
    returnWindowHours: { type: Number },
    damageComplaintAllowed: { type: Boolean },
    lockedByAdmin: { type: Boolean },
    capturedAt: { type: Date }
  }
});

const OrderSchema = new mongoose.Schema({
  orderNumber: { type: String, required: true, unique: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  orderType: { type: String, enum: ['delivery', 'pickup'], default: 'delivery' },
  timeSlot: { type: String, default: '⚡ Express Delivery (15-25 Mins)' },
  customerName: { type: String, required: true },
  customerPhone: { type: String, required: true },
  deliveryAddress: { type: String, required: true },
  pincode: { type: String, default: '201301' },
  items: [OrderItemSchema],
  itemsTotal: { type: Number, required: true },
  deliveryFee: { type: Number, default: 0.0 },
  grandTotal: { type: Number, required: true },
  paymentMode: {
    type: String,
    enum: ['COD', 'UPI', 'CARD', 'ONLINE', 'NETBANKING', 'WALLET'],
    default: 'COD'
  },
  paymentStatus: { type: String, enum: ['pending', 'paid', 'failed', 'refunded'], default: 'pending' },
  paymentTxnId: { type: String, default: '' },
  razorpayOrderId: { type: String, default: '' },
  razorpayPaymentId: { type: String, default: '' },
  reservationId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryReservation' },
  idempotencyKey: { type: String, default: '' },
  /** SHA-256 of canonical order payload — rejects idempotencyKey reuse with different cart */
  idempotencyPayloadHash: { type: String, default: '' },
  /** SHA-256 of guest/customer order view token. Raw token is returned once at place. */
  viewTokenHash: { type: String, default: '' },
  refundStatus: {
    type: String,
    enum: ['none', 'requested', 'approved', 'rejected', 'processed', 'pending_auto', 'failed'],
    default: 'none'
  },
  refundNote: { type: String, default: '' },
  refundJobId: { type: mongoose.Schema.Types.ObjectId, ref: 'RefundJob' },
  /**
   * Inventory restore state machine (cancel / reject).
   * blocked_pending_return: shipped/out_for_delivery — do not restock until physical return.
   */
  inventoryRestoreStatus: {
    type: String,
    enum: ['none', 'pending', 'restored', 'blocked_pending_return', 'not_applicable'],
    default: 'none'
  },
  inventoryRestoredAt: Date,
  inventoryRestoreIdempotencyKey: { type: String, default: '' },
  platformFee: { type: Number, default: 0 },
  sellerEarning: { type: Number, default: 0 },
  commissionPaid: { type: Boolean, default: false },
  /** Set only by an authorized COD confirmation. Completion does not fill these. */
  codCollectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  codCollectedAt: Date,
  /** Franchise that owns delivery PIN — earns % of deliveryFee */
  franchiseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Franchise' },
  franchiseCommissionPct: { type: Number, default: 0 },
  franchiseCommission: { type: Number, default: 0 },
  franchiseCommissionPosted: { type: Boolean, default: false },
  gstAmount: { type: Number, default: 0 },
  gstPct: { type: Number, default: 0 },
  status: {
    type: String,
    enum: ['placed', 'accepted', 'packing', 'out_for_delivery', 'ready_for_pickup', 'completed', 'cancelled', 'rejected'],
    default: 'placed'
  },
  otpCode: { type: String, required: true } // 4-digit security code e.g. '4821'
  ,
  /**
   * Home-delivery method. `unselected` is not Japto.
   * Legacy documents may still store `japto` from the old default.
   */
  deliveryMethod: {
    type: String,
    enum: ['unselected', 'japto', 'seller_own'],
    default: 'unselected'
  },
  /** True only after the seller confirms Japto or own delivery, or the customer chose pickup. */
  fulfillmentSelected: { type: Boolean, default: false },
  /** Single active method. `none` means no fulfillment has been confirmed. */
  fulfillmentLock: {
    type: String,
    enum: ['none', 'japto', 'seller_own', 'pickup'],
    default: 'none'
  },
  fulfillmentHistory: [
    {
      method: { type: String },
      at: { type: Date, default: Date.now },
      fromStatus: { type: String, default: '' }
    }
  ],
  /** Bumped on method switch, accept, and terminal seal so stale writers lose. */
  fulfillmentEpoch: { type: Number, default: 0 },
  couponCode: { type: String, default: '' },
  discountAmount: { type: Number, default: 0 },
  walletUsed: { type: Number, default: 0 },
  cancellationRequest: {
    requested: { type: Boolean, default: false },
    reason: { type: String, default: '' },
    status: {
      type: String,
      enum: ['none', 'pending', 'approved', 'rejected'],
      default: 'none'
    },
    requestedAt: Date,
    decidedAt: Date,
    adminNote: { type: String, default: '' }
  }
}, { timestamps: true });

OrderSchema.index({ storeId: 1, status: 1 });
OrderSchema.index(
  { razorpayPaymentId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      razorpayPaymentId: { $type: 'string', $gt: '' }
    }
  }
);
OrderSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $type: 'string', $gt: '' }
    }
  }
);

module.exports = mongoose.model('Order', OrderSchema);
