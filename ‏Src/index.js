const http = require('http');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const config = require('./config');
const { initSchema } = require('./db');
const { setupSocket } = require('./socket');

const authRoutes = require('./routes/auth');
const circleRoutes = require('./routes/circles');
const contentRoutes = require('./routes/content');
const noteRoutes = require('./routes/notes');
const attendanceRoutes = require('./routes/attendance');
const examRoutes = require('./routes/exams');
const liveRoutes = require('./routes/live');

async function main() {
  await initSchema();

  const app = express();
  app.use(helmet({ crossOriginResourcePolicy: false })); // نسمح بعرض ملفات /uploads من نطاق مختلف
  app.use(cors({ origin: config.corsOrigin }));
  app.use(morgan('tiny'));
  app.use(express.json({ limit: '2mb' }));

  // ملفات المكتبة (صوت/فيديو/كتب) — تُخدَّم مباشرة من القرص
  app.use('/uploads', express.static(config.uploadsDir, { maxAge: '7d' }));

  app.get('/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

  app.use('/api/auth', authRoutes);
  app.use('/api/circles', circleRoutes);
  app.use('/api', contentRoutes);
  app.use('/api', noteRoutes);
  app.use('/api', attendanceRoutes);
  app.use('/api', examRoutes);
  app.use('/api', liveRoutes);

  // معالج أخطاء عام (يلتقط أخطاء multer مثل تجاوز الحجم المسموح، ملف غير مدعوم...)
  app.use((err, req, res, next) => {
    if (err) {
      console.error('unhandled error:', err.message);
      const status = err.status || 400;
      return res.status(status).json({ error: err.message || 'حدث خطأ غير متوقع' });
    }
    next();
  });

  app.use((req, res) => res.status(404).json({ error: 'المسار غير موجود' }));

  const httpServer = http.createServer(app);
  const io = setupSocket(httpServer);
  app.set('io', io);

  httpServer.listen(config.port, () => {
    console.log(`✔ الخادم يعمل الآن على المنفذ ${config.port}`);
  });
}

main().catch((err) => {
  console.error('فشل تشغيل الخادم:', err);
  process.exit(1);
});
