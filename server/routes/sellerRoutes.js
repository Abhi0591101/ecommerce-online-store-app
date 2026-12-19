const express = require('express');
const {
  getDashboard,
  getReports,
  getSellerProducts,
  getMyStore,
  getSellerEarnings
} = require('../controllers/sellerController');
const { protect, requireRole } = require('../middleware/auth');
const returns = require('../controllers/returnRequestController');
const logistics = require('../controllers/returnLogisticsController');

const router = express.Router();

router.get('/my-store', protect, requireRole('store_owner', 'superadmin'), getMyStore);
router.get('/dashboard', protect, requireRole('store_owner', 'superadmin'), getDashboard);
router.get('/reports', protect, requireRole('store_owner', 'superadmin'), getReports);
router.get('/products', protect, requireRole('store_owner', 'superadmin'), getSellerProducts);
router.get('/earnings', protect, requireRole('store_owner', 'superadmin'), getSellerEarnings);
router.get('/returns', protect, requireRole('store_owner'), returns.sellerReturns);
router.get('/returns/:id', protect, requireRole('store_owner'), returns.sellerReturn);
router.post('/returns/:id/approve', protect, requireRole('store_owner'), returns.sellerDecision('approve'));
router.post('/returns/:id/reject', protect, requireRole('store_owner'), returns.sellerDecision('reject'));
router.get('/returns/:id/logistics', protect, requireRole('store_owner'), logistics.sellerView);
router.post('/returns/:id/logistics', protect, requireRole('store_owner'), logistics.selectMethod);
router.post('/returns/:id/logistics/assign', protect, requireRole('store_owner'), logistics.assignRider);
router.post('/returns/:id/logistics/handover', protect, requireRole('store_owner'), logistics.handover);
router.post('/returns/:id/logistics/receive', protect, requireRole('store_owner'), logistics.receive);

module.exports = router;