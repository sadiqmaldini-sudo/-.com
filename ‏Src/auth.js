const express = require('express');
const rateLimit = require('express-rate-limit');
const { pool, normalizeUsername } = require('../db');
const config = require('../config');
const { hashPassword, verifyPassword, signToken } = require('../utils/auth');

const router = express.Router();

const MAX_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 10;

// حماية إضافية من هجمات القوة الغاشمة على مستوى الشبكة (فوق حماية القفل بالاسم)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'محاولات كثيرة جداً — يرجى المحاولة لاحقاً' },
});

router.use(authLimiter);

async function getLockout(cleanUsername) {
  const { rows } = await pool.query(
    'SELECT attempts, locked_until FROM login_lockouts WHERE clean_username = $1',
    [cleanUsername]
  );
  return rows[0] || { attempts: 0, locked_until: null };
}

async function registerFailedAttempt(cleanUsername) {
  const lock = await getLockout(cleanUsername);
  const attempts = (lock.attempts || 0) + 1;
  let lockedUntil = lock.locked_until;

  if (attempts >= MAX_ATTEMPTS) {
    lockedUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000);
    await pool.query(
      `INSERT INTO login_lockouts (clean_username, attempts, locked_until)
       VALUES ($1, 0, $2)
       ON CONFLICT (clean_username) DO UPDATE SET attempts = 0, locked_until = $2`,
      [cleanUsername, lockedUntil]
    );
  } else {
    await pool.query(
      `INSERT INTO login_lockouts (clean_username, attempts, locked_until)
       VALUES ($1, $2, NULL)
       ON CONFLICT (clean_username) DO UPDATE SET attempts = $2`,
      [cleanUsername, attempts]
    );
  }
}

async function clearLockout(cleanUsername) {
  await pool.query('DELETE FROM login_lockouts WHERE clean_username = $1', [cleanUsername]);
}

/**
 * POST /api/auth/register
 * body: { username, password, role, teacherCode? }
 * إنشاء حساب جديد. دور "معلم" يتطلب رمز التفعيل الصحيح.
 */
router.post('/register', async (req, res) => {
  try {
    const { username, password, role, teacherCode } = req.body || {};

    if (!username || !username.trim()) {
      return res.status(400).json({ error: 'يرجى كتابة اسم المستخدم' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' });
    }
    if (!['teacher', 'student'].includes(role)) {
      return res.status(400).json({ error: 'الدور غير صالح' });
    }

    const cleanUsername = normalizeUsername(username);
    if (!cleanUsername) {
      return res.status(400).json({ error: 'اسم المستخدم غير صالح' });
    }

    const existing = await pool.query('SELECT id FROM users WHERE clean_username = $1', [cleanUsername]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل — استخدم تسجيل الدخول بدلاً من ذلك' });
    }

    if (role === 'teacher') {
      const lock = await getLockout(cleanUsername);
      if (lock.locked_until && new Date(lock.locked_until) > new Date()) {
        const minutesLeft = Math.ceil((new Date(lock.locked_until) - Date.now()) / 60000);
        return res.status(429).json({ error: `تم إيقاف محاولات إدخال رمز المعلم مؤقتاً. حاول بعد ${minutesLeft} دقيقة.` });
      }
      if (teacherCode !== config.teacherActivationCode) {
        await registerFailedAttempt(cleanUsername);
        return res.status(403).json({ error: 'رمز تفعيل المعلم غير صحيح' });
      }
      await clearLockout(cleanUsername);
    }

    const passwordHash = await hashPassword(password);
    const { rows } = await pool.query(
      `INSERT INTO users (clean_username, raw_username, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, clean_username, raw_username, role`,
      [cleanUsername, username.trim(), passwordHash, role]
    );

    const user = rows[0];
    const token = signToken(user);
    res.status(201).json({
      token,
      user: { id: user.id, username: user.raw_username, cleanUsername: user.clean_username, role: user.role },
    });
  } catch (err) {
    console.error('register error:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء إنشاء الحساب' });
  }
});

/**
 * POST /api/auth/login
 * body: { username, password }
 */
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور' });
    }

    const cleanUsername = normalizeUsername(username);
    const { rows } = await pool.query('SELECT * FROM users WHERE clean_username = $1', [cleanUsername]);
    const user = rows[0];

    if (!user) {
      return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    }

    const lock = await getLockout(cleanUsername);
    if (lock.locked_until && new Date(lock.locked_until) > new Date()) {
      const minutesLeft = Math.ceil((new Date(lock.locked_until) - Date.now()) / 60000);
      return res.status(429).json({ error: `الحساب موقوف مؤقتاً بسبب محاولات خاطئة متكررة. حاول بعد ${minutesLeft} دقيقة.` });
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      await registerFailedAttempt(cleanUsername);
      return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    }

    await clearLockout(cleanUsername);
    const token = signToken(user);
    res.json({
      token,
      user: { id: user.id, username: user.raw_username, cleanUsername: user.clean_username, role: user.role },
    });
  } catch (err) {
    console.error('login error:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء تسجيل الدخول' });
  }
});

/**
 * GET /api/auth/students
 * قائمة كل الطلاب المسجَّلين (لدعوتهم لحلقة خاصة) — للمعلمين فقط، يُطبَّق عبر middleware في index.js
 */
router.get('/students', async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, raw_username, clean_username FROM users WHERE role = 'student' ORDER BY raw_username"
  );
  res.json(rows.map(r => ({ id: r.id, raw: r.raw_username, clean: r.clean_username })));
});

module.exports = router;
