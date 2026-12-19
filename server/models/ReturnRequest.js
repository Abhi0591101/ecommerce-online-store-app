const mongoose = require('mongoose');

const ReturnLineSchema = new mongoose.Schema(
  {
    orderItemId: { type: mongoose.Schema.Types.ObjectId, required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    productName: { type: String, default: '' },
    quantity: { type: Number, required: true, min: 1 },
    reason: { type: String, required: true },
    evidence: [{ type: String }]
  },
  { _id: false }
);

const ReturnRequestSchema = new mongoose.Schema(
  {
    returnNumber: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    requestHash: { type: String, required: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, default: '' },
    status: {
      type: String,
      enum: ['requested', 'approved', 'seller_rejected', 'disputed', 'final_approved', 'final_rejected'],
      default: 'requested'
    },
    quantityReleased: { type: Boolean, default: false },
    statusHistory: [
      {
        status: { type: String, required: true },
        at: { type: Date, default: Date.now },
        actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        actorRole: { type: String, default: '' },
        reason: { type: String, default: '' }
      }
    ],
    lines: { type: [ReturnLineSchema], required: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('ReturnRequest', ReturnRequestSchema);
