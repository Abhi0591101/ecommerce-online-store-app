const express = require('express');
const {
  placeOrder,
  getOrders,
  updateOrderStatus,
  validateOrderStock,
  quoteOrderCheckout,
  getPaymentAttempt,
  reserveOrderStock,
  releaseOrderReservation
} = require('../controllers/orderController');
const { optionalAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/validate-stock', validateOrderStock);
router.post('/quote', quoteOrderCheckout);
router.post('/reserve-stock', optionalAuth, reserveOrderStock);
router.post('/release-reservation', optionalAuth, releaseOrderReservation);
router.get('/payment-attempt/:id', getPaymentAttempt);
router.post('/', optionalAuth, placeOrder);
router.get('/', getOrders);
router.patch('/:id/status', updateOrderStatus);

module.exports = router;
