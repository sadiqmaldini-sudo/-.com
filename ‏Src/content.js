const express = require('express');
const fs = require('fs');
const path = require('path');
const { pool } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { upload } = require('../utils/upload');
const config = require('../config');

const router = express.Router();
router.use(requireAuth);

/** GET /api/circles/:circleId/content — كل عناصر المكتبة في حلقة */
router.get('/circles/:circleId/content', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM content WHERE circle_id = $1 ORDER BY created_at DESC',
    [req.params.circleId]
  );
  res.json(rows);
});

/**
 * POST /api/circles/:circleId/content — رفع ملف مكتبة جديد (معلم فقط)
 * multipart/form-data: type=audio|videos|book, title=..., file=<الملف>
 * ملاحظة مهمة: أرسل حقل "type" في الـ FormData قبل حقل "file" حتى يستطيع
 * الخادم التحقق من صيغة الملف المسموحة أثناء الاستقبال.
 */
router.post('/circles/:circleId/content', requireRole('teacher'), upload.single('file'), async (req, res) => {
  try {
    const { title, type } = req.body;
    if (!title || !title.trim()) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'يرجى إدخال عنوان للمحتوى' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'لم يتم استلام أي ملف' });
    }

    const fileUrl = `/uploads/${req.file.filename}`;
    const { rows } = await pool.query(
      `INSERT INTO content (circle_id, title, type, file_url, file_size, mime_type, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [req.params.circleId, title.trim(), type, fileUrl, req.file.size, req.file.mimetype, req.user.id]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('upload content error:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء رفع الملف' });
  }
});

/** DELETE /api/content/:id — حذف عنصر مكتبة (معلم فقط) مع حذف الملف الفعلي من القرص */
router.delete('/content/:id', requireRole('teacher'), async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM content WHERE id = $1', [req.params.id]);
  const item = rows[0];
  if (!item) return res.status(404).json({ error: 'العنصر غير موجود' });

  await pool.query('DELETE FROM content WHERE id = $1', [req.params.id]);

  const filePath = path.join(config.uploadsDir, path.basename(item.file_url));
  fs.unlink(filePath, () => {}); // نتجاهل الخطأ إن كان الملف غير موجود أصلاً

  res.json({ ok: true });
});

/**
 * POST /api/content/:id/complete — الطالب يعلّم درساً كمكتمل
 * يسجّل حضوراً تلقائياً من نوع "lesson" (نفس منطق attendance.js الأصلي)
 */
router.post('/content/:id/complete', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM content WHERE id = $1', [req.params.id]);
  const item = rows[0];
  if (!item) return res.status(404).json({ error: 'العنصر غير موجود' });

  await pool.query(
    `INSERT INTO attendance (kind, circle_id, content_id, student_id, present)
     VALUES ('lesson', $1, $2, $3, true)
     ON CONFLICT (circle_id, content_id, student_id) WHERE kind = 'lesson' DO NOTHING`,
    [item.circle_id, item.id, req.user.id]
  );
  res.json({ ok: true });
});

module.exports = router;
