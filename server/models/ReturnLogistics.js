const mongoose = require('mongoose');

const HistorySchema = new mongoose.Schema(
  {
    status: { type: String, required: true },
    at: { type: Date, default: Date.now },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    actorRole: { type: String, default: '' }
  },
  { _id: false }
);

const ReturnLogisticsSchema = new mongoose.Schema(
  {
    returnRequestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReturnRequest',
      required: true,
      unique: true
    },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    method: { type: String, enum: ['japto', 'seller_own', 'dropoff'], required: true },
    status: {
      type: String,
      enum: ['selected', 'assigned', 'handed_over', 'received'],
      default: 'selected'
    },
    driverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    assignmentVersion: { type: Number, default: 0 },
    handoverCode: { type: String, required: true },
    handoverVerifiedAt: Date,
    receivedAt: Date,
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    returnPickupCharge: { type: Number, min: 0 },
    statusHistory: { type: [HistorySchema], default: [] }
  },
  { timestamps: true }
);

module.exports = mongoose.model('ReturnLogistics', ReturnLogisticsSchema);
