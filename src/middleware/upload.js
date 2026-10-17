const multer = require('multer');

// Shared multipart parser for upload endpoints. Files are kept in memory (the
// Vercel filesystem is read-only) and handed to utils/storage.saveImage().
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 4, fields: 60, parts: 80 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) return cb(null, true);
    cb(new Error('Only image uploads are allowed.'));
  },
});

// The global CSRF middleware runs before route handlers, but multipart bodies
// are normally parsed by multer *inside* the route — so the hidden `_csrf` field
// would not be visible yet and every upload would fail the security check.
// Mount this (only on the upload routes) ahead of the CSRF middleware so the
// fields are parsed in time. Non-multipart requests pass straight through, and
// every other path keeps the strict default CSRF behaviour.
function preparseMultipart(req, res, next) {
  const method = (req.method || '').toUpperCase();
  if (!['POST', 'PUT', 'PATCH'].includes(method)) return next();
  const ctype = String(req.headers['content-type'] || '');
  if (!ctype.toLowerCase().startsWith('multipart/form-data')) return next();
  return upload.any()(req, res, next);
}

// First uploaded file for a given field name (multer .any() -> req.files array).
function uploadedFile(req, field) {
  return (req.files || []).find((f) => f.fieldname === field) || null;
}

module.exports = { upload, preparseMultipart, uploadedFile };
