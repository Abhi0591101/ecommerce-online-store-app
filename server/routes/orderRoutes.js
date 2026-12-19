const express = require('express');
const {
  placeOrder,
  getOrders,
  getOrderByViewToken,
  updateOrderStatus,
  confirmCodCollection,
  validateOrderStock,
  quoteOrderCheckout,
  getPaymentAttempt,
  reserveOrderStock,
  releaseOrderReservation
} = require('../controllers/orderController');
const { protect, requireRole, optionalAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/validate-stock', validateOrderStock);
router.post('/quote', quoteOrderCheckout);
router.post('/reserve-stock', optionalAuth, reserveOrderStock);
router.post('/release-reservation', optionalAuth, releaseOrderReservation);
router.get('/payment-attempt/:id', getPaymentAttempt);
router.get('/view', getOrderByViewToken);
router.post('/', optionalAuth, placeOrder);
router.get('/', protect, getOrders);
router.patch('/:id/status', protect, requireRole('store_owner', 'superadmin'), updateOrderStatus);
router.post('/:id/cod-collection', protect, requireRole('store_owner', 'driver'), confirmCodCollection);

module.exports = router;
