const mongoose = require('mongoose');

const FRANCHISE_SUPPORT_TYPES = [
  'profile',
  'contact',
  'address',
  'promoters',
  'bank',
  'document',
  'other'
];

const FranchiseSupportRequestSchema = new mongoose.Schema(
  {
    franchiseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Franchise',
      required: true,
      index: true
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: {
      type: String,
      enum: FRANCHISE_SUPPORT_TYPES,
      required: true
    },
    message: { type: String, required: true },
    attachments: [{ type: String }],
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

const FranchiseSupportRequest = mongoose.model(
  'FranchiseSupportRequest',
  FranchiseSupportRequestSchema
);
FranchiseSupportRequest.FRANCHISE_SUPPORT_TYPES = FRANCHISE_SUPPORT_TYPES;
module.exports = FranchiseSupportRequest;
