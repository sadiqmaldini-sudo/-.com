const express = require('express');
const { pool } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

function stripAnswers(exam) {
  return {
    ...exam,
    questions: exam.questions.map(q => ({ id: q.id, text: q.text, type: q.type, options: q.options })),
  };
}

/** GET /api/circles/:circleId/exams — قائمة الاختبارات (بدون مفتاح الإجابات للطالب) */
router.get('/circles/:circleId/exams', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM exams WHERE circle_id = $1 ORDER BY created_at DESC',
    [req.params.circleId]
  );
  const isTeacher = req.user.role === 'teacher';
  res.json(isTeacher ? rows : rows.map(stripAnswers));
});

/** POST /api/circles/:circleId/exams — إنشاء اختبار (معلم فقط) */
router.post('/circles/:circleId/exams', requireRole('teacher'), async (req, res) => {
  const { title, description = '', questions, durationMinutes = 90 } = req.body || {};
  if (!title || !title.trim()) return res.status(400).json({ error: 'يرجى إدخال اسم الاختبار' });
  if (!Array.isArray(questions) || questions.length === 0) {
    return res.status(400).json({ error: 'يجب إضافة سؤال واحد على الأقل' });
  }
  for (const q of questions) {
    if (!q.text || !q.text.trim()) return res.status(400).json({ error: 'يرجى كتابة نص كل سؤال' });
    if (q.type === 'mcq') {
      if (!Array.isArray(q.options) || q.options.some(o => !o || !o.trim())) {
        return res.status(400).json({ error: 'أكمل جميع خيارات كل سؤال اختياري' });
      }
      if (typeof q.correctIndex !== 'number') {
        return res.status(400).json({ error: 'حدد الإجابة الصحيحة لكل سؤال اختياري' });
      }
    }
  }

  const { rows } = await pool.query(
    `INSERT INTO exams (circle_id, teacher_id, title, description, questions, duration_minutes)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [req.params.circleId, req.user.id, title.trim(), description, JSON.stringify(questions), durationMinutes]
  );
  res.status(201).json(rows[0]);
});

/** DELETE /api/exams/:id — حذف اختبار (المعلم الذي أنشأه فقط) */
router.delete('/exams/:id', requireRole('teacher'), async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM exams WHERE id = $1', [req.params.id]);
  const exam = rows[0];
  if (!exam) return res.status(404).json({ error: 'الاختبار غير موجود' });
  if (exam.teacher_id !== req.user.id) return res.status(403).json({ error: 'لا يمكنك حذف اختبار أنشأه معلم آخر' });
  await pool.query('DELETE FROM exams WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

/**
 * POST /api/exams/:id/start — الطالب يبدأ الاختبار (أول فتح فقط يسجّل started_at)
 * يعيد وقت البداية حتى تحسب الواجهة العد التنازلي من نفس اللحظة على كل الأجهزة
 */
router.post('/exams/:id/start', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM exams WHERE id = $1', [req.params.id]);
  const exam = rows[0];
  if (!exam) return res.status(404).json({ error: 'الاختبار غير موجود' });

  const { rows: subRows } = await pool.query(
    `INSERT INTO exam_submissions (exam_id, student_id, answers, started_at)
     VALUES ($1, $2, '[]', now())
     ON CONFLICT (exam_id, student_id) DO UPDATE SET exam_id = exam_submissions.exam_id
     RETURNING *`,
    [req.params.id, req.user.id]
  );
  const submission = subRows[0];

  const deadline = new Date(new Date(submission.started_at).getTime() + exam.duration_minutes * 60 * 1000);
  res.json({
    exam: stripAnswers(exam),
    startedAt: submission.started_at,
    deadline,
    alreadySubmitted: !!submission.submitted_at,
  });
});

/**
 * POST /api/exams/:id/submit — تسليم الإجابات وتصحيحها تلقائياً
 * body: { answers: [{ questionId, selectedIndex? , text? }] }
 */
router.post('/exams/:id/submit', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM exams WHERE id = $1', [req.params.id]);
  const exam = rows[0];
  if (!exam) return res.status(404).json({ error: 'الاختبار غير موجود' });

  const { rows: subRows } = await pool.query(
    'SELECT * FROM exam_submissions WHERE exam_id = $1 AND student_id = $2',
    [req.params.id, req.user.id]
  );
  const submission = subRows[0];
  if (!submission) return res.status(400).json({ error: 'يجب بدء الاختبار أولاً' });
  if (submission.submitted_at) return res.status(409).json({ error: 'تم تسليم هذا الاختبار مسبقاً' });

  const deadline = new Date(submission.started_at).getTime() + exam.duration_minutes * 60 * 1000;
  // نسمح بالتسليم بعد الوقت بهامش شبكة بسيط (30 ثانية) ثم يُقفل تلقائياً بعدها في كل الأحوال
  const { answers = [] } = req.body || {};

  let score = 0;
  let maxScore = 0;
  const mcqQuestions = exam.questions.filter(q => q.type === 'mcq');
  maxScore = mcqQuestions.length;

  for (const q of mcqQuestions) {
    const given = answers.find(a => a.questionId === q.id);
    if (given && given.selectedIndex === q.correctIndex) score += 1;
  }

  const { rows: updated } = await pool.query(
    `UPDATE exam_submissions
     SET answers = $1, score = $2, max_score = $3, submitted_at = LEAST(now(), $4::timestamptz + interval '30 seconds')
     WHERE exam_id = $5 AND student_id = $6
     RETURNING *`,
    [JSON.stringify(answers), score, maxScore, new Date(deadline).toISOString(), req.params.id, req.user.id]
  );

  res.json(updated[0]);
});

/** GET /api/exams/:id/submissions — إجابات كل الطلاب (المعلم صاحب الاختبار فقط) */
router.get('/exams/:id/submissions', requireRole('teacher'), async (req, res) => {
  const { rows: examRows } = await pool.query('SELECT * FROM exams WHERE id = $1', [req.params.id]);
  const exam = examRows[0];
  if (!exam) return res.status(404).json({ error: 'الاختبار غير موجود' });
  if (exam.teacher_id !== req.user.id) return res.status(403).json({ error: 'لا يمكنك عرض إجابات اختبار معلم آخر' });

  const { rows } = await pool.query(
    `SELECT s.*, u.raw_username FROM exam_submissions s
     JOIN users u ON u.id = s.student_id
     WHERE s.exam_id = $1 ORDER BY s.submitted_at NULLS LAST`,
    [req.params.id]
  );
  res.json({ exam, submissions: rows });
});

/** GET /api/exams/:id/mine — إجابتي وتصحيحي الشخصي بعد التسليم */
router.get('/exams/:id/mine', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM exam_submissions WHERE exam_id = $1 AND student_id = $2',
    [req.params.id, req.user.id]
  );
  res.json(rows[0] || null);
});

module.exports = router;
