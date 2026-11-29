/** Keep digits only, optionally capped. */
export const digitsOnly = (value, maxLen) => {
  const d = String(value || '').replace(/\D/g, '');
  return maxLen == null ? d : d.slice(0, maxLen);
};

/**
 * Indian mobile: digits only, max 10.
 * Strips leading 0 / 91 when pasted as 11–12 digit forms.
 */
export const sanitizeIndianMobile = (value) => {
  let d = digitsOnly(value, 13);
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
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

/** For uncontrolled inputs: rewrite value to digits-only (e.g. promoter phone). */
export const bindDigitsInput = (maxLen, sanitizer = digitsOnly) => (e) => {
  e.target.value = sanitizer(e.target.value, maxLen);
};
