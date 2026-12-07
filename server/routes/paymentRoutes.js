const express = require('express');
const {
  getRazorpayConfig,
  createRazorpayOrder,
  verifyRazorpayPayment
} = require('../controllers/paymentController');
const { optionalAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/razorpay/config', getRazorpayConfig);
router.post('/razorpay/create-order', optionalAuth, createRazorpayOrder);
router.post('/razorpay/verify', optionalAuth, verifyRazorpayPayment);

module.exports = router;
