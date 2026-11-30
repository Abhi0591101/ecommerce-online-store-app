const errorHandler = (err, req, res, next) => {
  console.error(err);

  if (err?.name === 'MulterError') {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'File too large (max 500 KB)'
        : err.message || 'Upload failed';
    return res.status(400).json({ success: false, message });
  }
  if (err?.message === 'Only image or PDF files are allowed') {
    return res.status(400).json({ success: false, message: err.message });
  }

  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    success: false,
    message: err.message || 'Internal Server Error'
  });
};

module.exports = errorHandler;
