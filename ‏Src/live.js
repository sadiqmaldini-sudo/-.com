const express = require('express');
const { pool } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

/** GET /api/circles/:circleId/live — حالة البث الحالية */
router.get('/circles/:circleId/live', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM live_sessions WHERE circle_id = $1', [req.params.circleId]);
  res.json(rows[0] || { circle_id: req.params.circleId, is_active: false });
});

/** POST /api/circles/:circleId/live/start — المعلم يبدأ البث المباشر */
router.post('/circles/:circleId/live/start', requireRole('teacher'), async (req, res) => {
  const { rows } = await pool.query(
    `INSERT INTO live_sessions (circle_id, is_active, host_user_id, started_at)
     VALUES ($1, true, $2, now())
     ON CONFLICT (circle_id) DO UPDATE SET is_active = true, host_user_id = $2, started_at = now()
     RETURNING *`,
    [req.params.circleId, req.user.id]
  );
  req.app.get('io').to(`circle:${req.params.circleId}`).emit('live:started', rows[0]);
  res.json(rows[0]);
});

/** POST /api/circles/:circleId/live/stop — المعلم ينهي البث */
router.post('/circles/:circleId/live/stop', requireRole('teacher'), async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE live_sessions SET is_active = false WHERE circle_id = $1 RETURNING *`,
    [req.params.circleId]
  );
  req.app.get('io').to(`circle:${req.params.circleId}`).emit('live:stopped');
  res.json(rows[0] || { circle_id: req.params.circleId, is_active: false });
});

module.exports = router;
