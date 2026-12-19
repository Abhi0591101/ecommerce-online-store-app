const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { ensureUploadsRoot } = require('../utils/uploadsPath');

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const IMAGE_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      const dest = path.join(ensureUploadsRoot(), 'return-evidence');
      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    } catch (err) {
      cb(err);
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = IMAGE_EXT.has(ext) ? ext : '.jpg';
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 12)}${safeExt}`);
  }
});

const returnEvidenceUpload = multer({
  storage,
  limits: { fileSize: 500 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (IMAGE_MIME.has(String(file.mimetype || '').toLowerCase())) {
      cb(null, true);
      return;
    }
    cb(new Error('Only a photo can be uploaded as return evidence'));
  }
});

module.exports = { returnEvidenceUpload, IMAGE_EXT };
