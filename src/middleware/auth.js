const { verifyToken } = require('../utils/auth');

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'رمز الدخول مفقود — يرجى تسجيل الدخول' });
  }

  try {
    const payload = verifyToken(token);
    req.user = { id: payload.sub, role: payload.role, cleanUsername: payload.cleanUsername };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'رمز الدخول غير صالح أو منتهي — يرجى تسجيل الدخول مجدداً' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'لا تملك الصلاحية للقيام بهذا الإجراء' });
    }
    next();
  };
}

module.exports = { requireAuth, requireRole };
