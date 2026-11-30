const path = require('path');
const { toAbsoluteUploadUrl } = require('../utils/uploadsPath');

const uploadFile = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'file is required' });
    }
    const folder = String(req.query.folder || req.body?.folder || 'misc')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 40) || 'misc';
    // Prefer /api/media so production nginx that only proxies /api still serves files
    const relative = `/api/media/${folder}/${req.file.filename}`.replace(/\\/g, '/');
    res.status(201).json({
      success: true,
      data: {
        url: relative,
        absoluteUrl: toAbsoluteUploadUrl(relative),
        filename: req.file.filename,
        size: req.file.size,
        mime: req.file.mimetype
      }
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { uploadFile };
