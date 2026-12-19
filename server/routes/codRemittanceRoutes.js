const express = require('express');
const { protect, requireRole } = require('../middleware/auth');
const { submitDeposit, getOwnRemittance } = require('../controllers/codRemittanceController');

const router = express.Router();

router.use(protect, requireRole('driver', 'store_owner'));
router.get('/', getOwnRemittance);
router.post('/deposits', submitDeposit);

module.exports = router;
