const express = require('express');
const { submitRegistration } = require('../controllers/codapionController');

const router = express.Router();

router.post('/register', submitRegistration);

module.exports = router;
