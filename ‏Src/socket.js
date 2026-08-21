const { Server } = require('socket.io');
const { verifyToken } = require('./utils/auth');
const config = require('./config');

/**
 * كل حلقة = غرفة socket.io باسم `circle:<circleId>`.
 * لا نبث فيديو/صوت عبر الخادم نفسه (مكلف جداً) بل نستخدم الخادم فقط
 * كوسيط لإشارات WebRTC (offer/answer/ice) بين المعلم (المذيع) والطلاب،
 * بالإضافة إلى دردشة نصية مباشرة أثناء الحصة.
 */
function setupSocket(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: config.corsOrigin, methods: ['GET', 'POST'] },
  });

  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('رمز الدخول مفقود'));
      const payload = verifyToken(token);
      socket.user = { id: payload.sub, role: payload.role, cleanUsername: payload.cleanUsername };
      next();
    } catch (err) {
      next(new Error('رمز الدخول غير صالح'));
    }
  });

  io.on('connection', (socket) => {
    let joinedCircle = null;

    socket.on('circle:join', ({ circleId }) => {
      joinedCircle = circleId;
      socket.join(`circle:${circleId}`);
      socket.to(`circle:${circleId}`).emit('presence:joined', { userId: socket.user.id, role: socket.user.role });
    });

    // إشارات WebRTC — تُمرَّر كما هي لباقي أعضاء الغرفة (أو لعضو محدد إن أُرسل targetId)
    socket.on('webrtc:signal', ({ circleId, targetId, data }) => {
      const payload = { fromId: socket.user.id, data };
      if (targetId) {
        io.to(`circle:${circleId}`).sockets.forEach((s) => {
          if (s.user?.id === targetId) s.emit('webrtc:signal', payload);
        });
      } else {
        socket.to(`circle:${circleId}`).emit('webrtc:signal', payload);
      }
    });

    socket.on('live:chat', ({ circleId, message }) => {
      if (!message || !message.trim()) return;
      io.to(`circle:${circleId}`).emit('live:chat', {
        userId: socket.user.id,
        role: socket.user.role,
        message: message.trim().slice(0, 1000),
        at: new Date().toISOString(),
      });
    });

    socket.on('disconnect', () => {
      if (joinedCircle) {
        socket.to(`circle:${joinedCircle}`).emit('presence:left', { userId: socket.user.id });
      }
    });
  });

  return io;
}

module.exports = { setupSocket };
