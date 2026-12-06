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

const router = express.Router();

router.post('/validate-stock', validateOrderStock);
router.post('/quote', quoteOrderCheckout);
router.post('/reserve-stock', reserveOrderStock);
router.post('/release-reservation', releaseOrderReservation);
router.get('/payment-attempt/:id', getPaymentAttempt);
router.post('/', placeOrder);
router.get('/', getOrders);
router.patch('/:id/status', updateOrderStatus);

module.exports = router;
