const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');

const ALLOWED_MIME = {
  audio: ['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/x-m4a'],
  videos: ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'],
  book: ['application/pdf'],
  image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, config.uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '';
    const uniqueName = crypto.randomBytes(16).toString('hex') + ext;
    cb(null, uniqueName);
  },
});

function fileFilter(req, file, cb) {
  const kind = req.body?.type || req.query?.type;
  const allowed = ALLOWED_MIME[kind];
  if (!allowed) {
    return cb(new Error('نوع المحتوى غير معروف (type يجب أن يكون audio أو videos أو book أو image)'));
  }
  if (!allowed.includes(file.mimetype)) {
    return cb(new Error(`صيغة الملف (${file.mimetype}) غير مسموحة لنوع "${kind}"`));
  }
  cb(null, true);
}

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: config.maxUploadBytes },
});

module.exports = { upload, ALLOWED_MIME };
