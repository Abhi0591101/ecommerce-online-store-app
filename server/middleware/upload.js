const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { ensureUploadsRoot } = require('../utils/uploadsPath');

const ALLOWED = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf'
]);

const NOTICE_ALLOWED = new Set([
  ...ALLOWED,
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]);

const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf'];
const NOTICE_EXT = [...IMAGE_EXT, '.csv', '.xls', '.xlsx', '.doc', '.docx'];

const uploadFolder = (req) =>
  String(req.query.folder || req.body?.folder || 'misc')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 40) || 'misc';

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    try {
      ensureUploadsRoot();
      const folder = uploadFolder(req);
      const dest = path.join(ensureUploadsRoot(), folder);
      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    const allowedExt = uploadFolder(req) === 'notifications' ? NOTICE_EXT : IMAGE_EXT;
    const safeExt = allowedExt.includes(ext) ? ext : '.jpg';
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${safeExt}`;
    cb(null, name);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 }, // 500 KB — keep disk usage low
  fileFilter: (req, file, cb) => {
    const notice = uploadFolder(req) === 'notifications';
    const allowed = notice ? NOTICE_ALLOWED : ALLOWED;
    const mime = String(file.mimetype || '').toLowerCase();
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (allowed.has(mime) || (notice && NOTICE_EXT.includes(ext))) {
      cb(null, true);
      return;
    }
    cb(new Error(notice ? 'Only image, PDF, Excel, CSV, or Word files are allowed' : 'Only image or PDF files are allowed'));
  }
});

module.exports = { upload };
