const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

/** GET /api/circles/:circleId/notes */
router.get('/circles/:circleId/notes', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT n.*, u.raw_username AS author_name
     FROM notes n JOIN users u ON u.id = n.author_id
     WHERE n.circle_id = $1 ORDER BY n.created_at DESC`,
    [req.params.circleId]
  );
  res.json(rows);
});

/** POST /api/circles/:circleId/notes */
router.post('/circles/:circleId/notes', async (req, res) => {
  const { content } = req.body || {};
  if (!content || !content.trim()) {
    return res.status(400).json({ error: 'لا يمكن إضافة ملاحظة فارغة' });
  }
  const { rows } = await pool.query(
    `INSERT INTO notes (circle_id, author_id, content) VALUES ($1, $2, $3) RETURNING *`,
    [req.params.circleId, req.user.id, content.trim()]
  );
  res.status(201).json(rows[0]);
});

/** DELETE /api/notes/:id — يحذفها فقط كاتبها أو معلم */
router.delete('/notes/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM notes WHERE id = $1', [req.params.id]);
  const note = rows[0];
  if (!note) return res.status(404).json({ error: 'الملاحظة غير موجودة' });
  if (note.author_id !== req.user.id && req.user.role !== 'teacher') {
    return res.status(403).json({ error: 'لا يمكنك حذف ملاحظة لا تخصك' });
  }
  await pool.query('DELETE FROM notes WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

module.exports = router;
