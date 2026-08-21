const express = require('express');
const { pool } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

async function getRoster(circleId) {
  const { rows: circleRows } = await pool.query('SELECT * FROM circles WHERE id = $1', [circleId]);
  const circle = circleRows[0];
  if (!circle) return [];

  if (circle.privacy === 'private') {
    const { rows } = await pool.query(
      `SELECT u.id, u.raw_username, u.clean_username FROM circle_allowed_users cau
       JOIN users u ON u.id = cau.user_id WHERE cau.circle_id = $1`,
      [circleId]
    );
    return rows;
  }
  const { rows } = await pool.query("SELECT id, raw_username, clean_username FROM users WHERE role = 'student'");
  return rows;
}

/** GET /api/circles/:circleId/attendance/lessons — تقرير حضور الدروس المسجَّلة */
router.get('/circles/:circleId/attendance/lessons', async (req, res) => {
  const circleId = req.params.circleId;
  const roster = await getRoster(circleId);

  const { rows: lessons } = await pool.query(
    "SELECT * FROM content WHERE circle_id = $1 AND type IN ('audio','videos') ORDER BY created_at",
    [circleId]
  );

  const { rows: completions } = await pool.query(
    `SELECT a.content_id, u.id AS student_id, u.raw_username, u.clean_username
     FROM attendance a JOIN users u ON u.id = a.student_id
     WHERE a.kind = 'lesson' AND a.circle_id = $1`,
    [circleId]
  );

  const result = lessons.map(lesson => ({
    lesson,
    rosterSize: roster.length,
    completions: completions.filter(c => c.content_id === lesson.id),
  }));

  res.json(result);
});

/** GET /api/circles/:circleId/attendance/live?date=YYYY-MM-DD — قائمة الطلاب لتاريخ حصة (معلم) */
router.get('/circles/:circleId/attendance/live', requireRole('teacher'), async (req, res) => {
  const circleId = req.params.circleId;
  const date = req.query.date;
  if (!date) return res.status(400).json({ error: 'يرجى تحديد التاريخ' });

  const roster = await getRoster(circleId);
  const { rows: records } = await pool.query(
    `SELECT student_id, present FROM attendance
     WHERE kind = 'live' AND circle_id = $1 AND session_date = $2`,
    [circleId, date]
  );
  const recordMap = new Map(records.map(r => [r.student_id, r.present]));

  res.json(roster.map(s => ({
    studentId: s.id,
    raw: s.raw_username,
    clean: s.clean_username,
    present: recordMap.has(s.id) ? recordMap.get(s.id) : false,
  })));
});

/** POST /api/circles/:circleId/attendance/live — حفظ حضور حصة (معلم) body: { date, records: [{studentId, present}] } */
router.post('/circles/:circleId/attendance/live', requireRole('teacher'), async (req, res) => {
  const circleId = req.params.circleId;
  const { date, records } = req.body || {};
  if (!date || !Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: 'بيانات غير مكتملة' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const r of records) {
      await client.query(
        `INSERT INTO attendance (kind, circle_id, session_date, student_id, present)
         VALUES ('live', $1, $2, $3, $4)
         ON CONFLICT (circle_id, session_date, student_id) WHERE kind = 'live'
         DO UPDATE SET present = EXCLUDED.present`,
        [circleId, date, r.studentId, !!r.present]
      );
    }
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('save attendance error:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء حفظ الحضور' });
  } finally {
    client.release();
  }
});

/** GET /api/circles/:circleId/attendance/live/history — تواريخ الحصص السابقة مع نسبة الحضور */
router.get('/circles/:circleId/attendance/live/history', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT session_date,
            COUNT(*) FILTER (WHERE present) AS present_count,
            COUNT(*) AS total_count
     FROM attendance
     WHERE kind = 'live' AND circle_id = $1
     GROUP BY session_date
     ORDER BY session_date DESC`,
    [req.params.circleId]
  );
  res.json(rows);
});

/** GET /api/circles/:circleId/attendance/mine — سجل الطالب الحالي في هذه الحلقة */
router.get('/circles/:circleId/attendance/mine', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT session_date, present FROM attendance
     WHERE kind = 'live' AND circle_id = $1 AND student_id = $2
     ORDER BY session_date DESC`,
    [req.params.circleId, req.user.id]
  );
  res.json(rows);
});

module.exports = router;
