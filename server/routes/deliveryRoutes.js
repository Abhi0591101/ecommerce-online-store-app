const express = require('express');
const { protect, requireRole } = require('../middleware/auth');
const {
  trackDelivery,
  updateLocation,
  verifyOtp
} = require('../controllers/deliveryController');

const router = express.Router();

// Public tracking without OTP exposure
router.get('/track/:orderNumber', trackDelivery);

// Rider-authenticated location updates
router.post('/update-location', protect, requireRole('driver', 'superadmin'), updateLocation);

// Rider-authenticated OTP verification + completion
router.post('/verify-otp', protect, requireRole('driver', 'superadmin'), verifyOtp);

module.exports = router;
