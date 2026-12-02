/** Keep digits only, optionally capped. */
export const digitsOnly = (value, maxLen) => {
  const d = String(value || '').replace(/\D/g, '');
  return maxLen == null ? d : d.slice(0, maxLen);
};

/**
 * Indian mobile: digits only, max 10.
 * Strips +91 / 91 / leading 0 when pasted so UI can show fixed +91 prefix.
 */
export const sanitizeIndianMobile = (value) => {
  let d = digitsOnly(value, 13);
  if (d.length >= 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
};

export const isValidIndianMobile = (value) => /^[6-9]\d{9}$/.test(String(value || '').trim());

export const sanitizeIndianPincode = (value) => digitsOnly(value, 6);

export const isValidIndianPincode = (value) => /^[1-9]\d{5}$/.test(String(value || '').trim());

export const sanitizeOtp = (value) => digitsOnly(value, 6);

export const sanitizePan = (value) =>
  String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 10);

export const sanitizeIfsc = (value) =>
  String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 11);

export const sanitizeGstin = (value) =>
  String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 15);

export const sanitizeBankAccount = (value) => digitsOnly(value, 18);

export const isValidBankAccount = (value) => /^\d{9,18}$/.test(String(value || '').trim());

export const isValidIfsc = (value) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(value || '').trim().toUpperCase());

/** Aadhaar: 12 digits, first digit 2–9 */
export const sanitizeAadhaar = (value) => digitsOnly(value, 12);

export const isValidAadhaar = (value) => /^[2-9]\d{11}$/.test(String(value || '').trim());

export const isValidEmail = (value) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());

/** For uncontrolled inputs: rewrite value to digits-only (e.g. promoter phone). */
export const bindDigitsInput = (maxLen, sanitizer = digitsOnly) => (e) => {
  e.target.value = sanitizer(e.target.value, maxLen);
};
