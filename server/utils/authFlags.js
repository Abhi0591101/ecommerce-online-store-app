/**
 * Temporary switch: OTP auth off → password-only login/register.
 * Set OTP_AUTH_ENABLED=true in .env to turn OTP back on later.
 */
const OTP_AUTH_ENABLED = String(process.env.OTP_AUTH_ENABLED || 'false').toLowerCase() === 'true';

module.exports = { OTP_AUTH_ENABLED };
