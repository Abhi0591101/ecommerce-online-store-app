const mongoose = require('mongoose');

const RIDER_REQUEST_TYPES = [
  'profile',
  'contact',
  'address',
  'bank',
  'vehicle',
  'document',
  'payment',
  'seller_onboarding',
  'general',
  'other'
];

const RiderRequestSchema = new mongoose.Schema(
  {
    riderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: {
      type: String,
      enum: RIDER_REQUEST_TYPES,
      required: true
    },
    message: { type: String, required: true },
    // Seller onboarding fields
    sellerName: { type: String, default: '' },
    sellerPhone: { type: String, default: '' },
    shopName: { type: String, default: '' },
    shopAddress: { type: String, default: '' },
    shopInfo: { type: String, default: '' },
    /** Structured change payload pending Admin approval (like seller SupportRequest) */
    requestedChanges: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending'
    },
    adminNote: { type: String, default: '' },
    decidedAt: Date
  },
  { timestamps: true }
);

const RiderRequest = mongoose.model('RiderRequest', RiderRequestSchema);
RiderRequest.RIDER_REQUEST_TYPES = RIDER_REQUEST_TYPES;
module.exports = RiderRequest;
