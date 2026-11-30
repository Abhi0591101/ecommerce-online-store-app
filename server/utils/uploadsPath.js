const path = require('path');
const fs = require('fs');

const UPLOADS_ROOT = path.join(__dirname, '..', 'uploads');

const ensureUploadsRoot = () => {
  if (!fs.existsSync(UPLOADS_ROOT)) {
    fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
  }
  return UPLOADS_ROOT;
};

const publicAppBase = () =>
  String(process.env.PUBLIC_APP_URL || process.env.APP_URL || 'https://www.japto.in')
    .trim()
    .replace(/\/$/, '');

/** `/api/media/...` or `/uploads/...` → absolute https URL */
const toAbsoluteUploadUrl = (url) => {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw;
  if (raw.startsWith('/')) return `${publicAppBase()}${raw}`;
  return raw;
};

/** Resolve media URL to local disk path under server/uploads */
const toLocalUploadPath = (url) => {
  const raw = String(url || '').trim();
  if (!raw || raw.startsWith('data:')) return null;
  let rel = '';
  const mediaIdx = raw.indexOf('/api/media/');
  const uploadsIdx = raw.indexOf('/uploads/');
  if (mediaIdx !== -1) {
    rel = raw.slice(mediaIdx + '/api/media/'.length);
  } else if (uploadsIdx !== -1) {
    rel = raw.slice(uploadsIdx + '/uploads/'.length);
  } else {
    return null;
  }
  rel = rel.split('?')[0].replace(/^\/+/, '');
  if (!rel || rel.includes('..')) return null;
  return path.join(UPLOADS_ROOT, rel);
};

module.exports = {
  UPLOADS_ROOT,
  ensureUploadsRoot,
  publicAppBase,
  toAbsoluteUploadUrl,
  toLocalUploadPath
};
