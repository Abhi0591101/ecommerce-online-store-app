/** www.google.com → https://www.google.com. Site paths that start with / stay internal. */
const externalUrl = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^(https?:\/\/|mailto:|tel:)/i.test(raw)) return raw;
  if (raw.startsWith('/')) return raw;
  return `https://${raw.replace(/^\/+/, '')}`;
};

const bannerSize = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.round(n), 2400);
};

const TEXT_POSITIONS = [
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right'
];

const normalizeTextPosition = (value) =>
  TEXT_POSITIONS.includes(String(value || '')) ? String(value) : 'center';

const normalizeImageFit = (value) => (value === 'cover' ? 'cover' : 'contain');

const FONT_FAMILIES = ['arial', 'georgia', 'times', 'verdana', 'trebuchet', 'courier'];
const FONT_WEIGHTS = ['400', '500', '600', '700', '800', '900'];

const normalizeHexColor = (value, fallback) => {
  const raw = String(value || '').trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(raw)) return raw;
  return fallback;
};

const normalizeFontSize = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 20;
  return Math.min(72, Math.max(12, Math.round(n)));
};

const normalizeFontFamily = (value) =>
  FONT_FAMILIES.includes(String(value || '')) ? String(value) : 'arial';

const normalizeFontWeight = (value) =>
  FONT_WEIGHTS.includes(String(value || '')) ? String(value) : '800';

const normalizeFontStyle = (value) => (value === 'italic' ? 'italic' : 'normal');

const clampNumber = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

const normalizeBorder = (body = {}) => ({
  borderRadius: clampNumber(body.borderRadius, 24, 0, 80),
  borderWidth: clampNumber(body.borderWidth, 1, 0, 20),
  borderColor: normalizeHexColor(body.borderColor, '#e2e8f0')
});

const normalizeTextStyle = (body = {}) => ({
  textColor: normalizeHexColor(body.textColor, '#ffffff'),
  textBackground: normalizeHexColor(body.textBackground, '#0f172a'),
  textBackgroundOn: body.textBackgroundOn !== false && body.textBackgroundOn !== 'false' && body.textBackgroundOn !== '0',
  fontSize: normalizeFontSize(body.fontSize),
  fontStyle: normalizeFontStyle(body.fontStyle),
  fontFamily: normalizeFontFamily(body.fontFamily),
  fontWeight: normalizeFontWeight(body.fontWeight)
});

const parseBannerSchedule = (startRaw, endRaw) => {
  const startText = String(startRaw || '').trim();
  const endText = String(endRaw || '').trim();
  if (!startText || !endText) {
    return { error: 'Start date and end date are required' };
  }
  const startDate = new Date(startText);
  const endDate = new Date(endText);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return { error: 'Start date and end date are required' };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(startText)) startDate.setUTCHours(0, 0, 0, 0);
  if (/^\d{4}-\d{2}-\d{2}$/.test(endText)) endDate.setUTCHours(23, 59, 59, 999);
  if (endDate < startDate) {
    return { error: 'End date must be on or after the start date' };
  }
  return { startDate, endDate };
};

module.exports = {
  externalUrl,
  bannerSize,
  TEXT_POSITIONS,
  normalizeTextPosition,
  normalizeImageFit,
  normalizeTextStyle,
  normalizeBorder,
  parseBannerSchedule
};
