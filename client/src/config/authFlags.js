/**
 * Temporary: OTP login/register off — password only.
 * Keep in sync with server OTP_AUTH_ENABLED (default false).
 * Set VITE_OTP_AUTH_ENABLED=true to re-enable OTP in the UI.
 */
export const OTP_AUTH_ENABLED =
  String(import.meta.env.VITE_OTP_AUTH_ENABLED || 'false').toLowerCase() === 'true';
