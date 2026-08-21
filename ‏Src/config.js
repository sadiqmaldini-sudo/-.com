require('dotenv').config();

function required(name, fallback) {
  const value = process.env[name] ?? fallback;
  if (value === undefined) {
    throw new Error(`متغيّر البيئة المطلوب غير موجود: ${name} (راجع ملف .env.example)`);
  }
  return value;
}

module.exports = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: required('DATABASE_URL'),
  databaseSsl: process.env.DATABASE_SSL === 'true',
  jwtSecret: required('JWT_SECRET'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '30d',
  teacherActivationCode: required('TEACHER_ACTIVATION_CODE'),
  corsOrigin: (process.env.CORS_ORIGIN || '*').split(',').map(s => s.trim()),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 300) * 1024 * 1024,
  uploadsDir: require('path').join(__dirname, '..', 'uploads'),
};
