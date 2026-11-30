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

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    try {
      ensureUploadsRoot();
      const folder = String(req.query.folder || req.body?.folder || 'misc')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 40) || 'misc';
      const dest = path.join(ensureUploadsRoot(), folder);
      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    } catch (err) {
      cb(err);
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf'].includes(ext)
      ? ext
      : '.jpg';
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${safeExt}`;
    cb(null, name);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 }, // 500 KB — keep disk usage low
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.has(String(file.mimetype || '').toLowerCase())) {
      cb(null, true);
      return;
    }
    cb(new Error('Only image or PDF files are allowed'));
  }
});

module.exports = { upload };
