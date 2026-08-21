const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const config = require('./config');

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
});

pool.on('error', (err) => {
  // خطأ في اتصال خامل بالقاعدة — لا يجب أن يُسقط العملية كاملة
  console.error('خطأ غير متوقع في اتصال قاعدة البيانات:', err);
});

async function initSchema() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
  console.log('✔ تم التأكد من مخطط قاعدة البيانات (schema) بنجاح');
}

/**
 * نفس منطق تنظيف اسم المستخدم الموجود في الواجهة الأمامية (utils.js)
 * — يجب أن يبقى مطابقاً تماماً حتى تتطابق الحسابات القديمة والجديدة.
 */
function normalizeUsername(username) {
  return (username || '')
    .trim()
    .toLowerCase()
    .replace(/[_\-\s.,/\\]/g, '')
    .replace(/[^\w\s\u0600-\u06FF]/g, '');
}

module.exports = { pool, initSchema, normalizeUsername };
