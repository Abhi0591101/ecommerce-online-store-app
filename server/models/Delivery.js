const mongoose = require('mongoose');

const DeliverySchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    driverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    driverName: { type: String, default: '' },
    driverPhone: { type: String, default: '' },
    driverVehicle: { type: String, default: '' },
    status: {
      type: String,
      enum: [
        'offered',
        'assigned', // legacy
        'accepted',
        'rejected',
        'reached_pickup',
        'arrived_at_store', // legacy → reached_pickup
        'picked_up',
        'on_the_way',
        'out_for_delivery', // legacy → on_the_way
        'reached_customer',
        'delivered',
        'cancelled'
      ],
      default: 'offered'
    },
    rejectReason: { type: String, default: '' },
    deliveryCharge: { type: Number, default: 0 },
    distanceKm: { type: Number, default: 0 },
    packageCount: { type: Number, default: 1 },
    deliveryInstructions: { type: String, default: '' },
    statusHistory: [
      {
        status: String,
        at: { type: Date, default: Date.now }
      }
    ],
    pickupConfirmedAt: Date,
    otpVerifiedAt: Date,
    otpVerified: { type: Boolean, default: false },
    currentLat: { type: Number },
    currentLng: { type: Number },
    etaMins: { type: Number },
    distanceRemainingKm: { type: Number },
    lastPingAt: { type: Date },
    earningPaid: { type: Boolean, default: false },
    /** Incremented when an offer is accepted, reopened, or revoked. Existing rows stay valid at 0. */
    assignmentVersion: { type: Number, default: 0 },
    /** Rider who held the job when it was cancelled. driverId is cleared so dashboards drop the job. */
    revokedRiderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

DeliverySchema.index({ driverId: 1, status: 1 });

module.exports = mongoose.model('Delivery', DeliverySchema);
