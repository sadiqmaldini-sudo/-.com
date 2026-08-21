const express = require('express');
const { pool, normalizeUsername } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

async function attachAllowedUsers(circle) {
  const { rows } = await pool.query(
    `SELECT u.id, u.raw_username, u.clean_username
     FROM circle_allowed_users cau
     JOIN users u ON u.id = cau.user_id
     WHERE cau.circle_id = $1`,
    [circle.id]
  );
  circle.allowedUsers = rows.map(r => r.raw_username);
  circle.allowedUserIds = rows.map(r => r.id);
  return circle;
}

async function userCanSeeCircle(circle, user) {
  if (circle.privacy !== 'private') return true;
  if (user.role === 'teacher') return true;
  const { rows } = await pool.query(
    'SELECT 1 FROM circle_allowed_users WHERE circle_id = $1 AND user_id = $2',
    [circle.id, user.id]
  );
  return rows.length > 0;
}

/** GET /api/circles — كل الحلقات المرئية للمستخدم الحالي */
router.get('/', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM circles ORDER BY created_at DESC');
  const visible = [];
  for (const circle of rows) {
    if (await userCanSeeCircle(circle, req.user)) {
      visible.push(await attachAllowedUsers(circle));
    }
  }
  res.json(visible);
});

/** GET /api/circles/:id */
router.get('/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM circles WHERE id = $1', [req.params.id]);
  const circle = rows[0];
  if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });
  if (!(await userCanSeeCircle(circle, req.user))) {
    return res.status(403).json({ error: 'هذه الحلقة خاصة وغير مسموح لحسابك بالدخول إليها' });
  }
  res.json(await attachAllowedUsers(circle));
});

/** POST /api/circles — إنشاء حلقة (معلم فقط) */
router.post('/', requireRole('teacher'), async (req, res) => {
  const { title, privacy = 'public', type = 'live', imageUrl = null, allowedUsernames = [] } = req.body || {};

  if (!title || !title.trim()) {
    return res.status(400).json({ error: 'يرجى إدخال اسم الحلقة' });
  }
  if (privacy === 'private' && allowedUsernames.length === 0) {
    return res.status(400).json({ error: 'يرجى اختيار طالب واحد على الأقل للحلقة الخاصة' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO circles (title, privacy, type, image_url, teacher_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [title.trim(), privacy, type, imageUrl, req.user.id]
    );
    const circle = rows[0];

    if (privacy === 'private' && allowedUsernames.length > 0) {
      const cleanNames = allowedUsernames.map(normalizeUsername);
      const { rows: students } = await client.query(
        'SELECT id FROM users WHERE clean_username = ANY($1::text[])',
        [cleanNames]
      );
      for (const s of students) {
        await client.query(
          'INSERT INTO circle_allowed_users (circle_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [circle.id, s.id]
        );
      }
    }

    await client.query('COMMIT');
    res.status(201).json(await attachAllowedUsers(circle));
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('create circle error:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء إنشاء الحلقة' });
  } finally {
    client.release();
  }
});

/** DELETE /api/circles/:id — حذف نهائي (يحذف تلقائياً كل المحتوى المرتبط عبر ON DELETE CASCADE) */
router.delete('/:id', requireRole('teacher'), async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM circles WHERE id = $1', [req.params.id]);
  const circle = rows[0];
  if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });
  if (circle.teacher_id !== req.user.id) {
    return res.status(403).json({ error: 'لا يمكنك حذف حلقة أنشأها معلم آخر' });
  }
  await pool.query('DELETE FROM circles WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

module.exports = router;
