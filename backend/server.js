// Relay API v1.1.0 — message editing, disappearing media, expo-video migration
require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const connectDB = require('./config/db');
require('./config/cloudinary'); // initialize cloudinary

const admin = require('firebase-admin');
let serviceAccount;
try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  } else {
    serviceAccount = require('./firebase-adminsdk.json');
  }
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
  console.log('🔥 Firebase Admin SDK initialized successfully');
} catch (e) {
  console.warn('⚠️ Firebase Admin SDK failed to initialize. Background notifications may fail:', e.message);
}

const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const chatRoutes = require('./routes/chatRoutes');
const messageRoutes = require('./routes/messageRoutes');
const storyRoutes = require('./routes/storyRoutes');
const configRoutes = require('./routes/configRoutes');

const { notFound, errorHandler } = require('./middlewares/errorMiddleware');
const socketHandler = require('./config/socketHandler');

// Connect DB
connectDB().then(async () => {
  try {
    const User = require('./models/User');
    await User.updateMany({ isOnline: true }, { $set: { isOnline: false, isCameraActive: false } });
    console.log('🧹 Purged ghost online sessions');
  } catch(e) { console.error('Failed to purge online sessions', e); }

  const { initializeMicaBot, initializeRelayBot, initializeMarsBot } = require('./utils/botHelper');
  initializeMicaBot();
  initializeRelayBot();
  initializeMarsBot();
});

const app = express();
app.set('trust proxy', 1); // Crucial for rate limiting behind Render's proxy
const server = http.createServer(app);

// Socket.IO — supports WebSocket natively on Render
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true,
  },
  pingTimeout: 60000,
  pingInterval: 25000,
  transports: ['polling', 'websocket'],
});

// Make io accessible in controllers via req.app.get('io')
app.set('io', io);
app.set('trust proxy', 1); // IMPORTANT: Required for rate limiter on Render
socketHandler(io);

// ─── Middleware ────────────────────────────────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: process.env.CLIENT_URL || '*',
  credentials: true,
}));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1500, // 1500 requests per 15 minutes per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again later.' },
});
app.use('/api', limiter);

// Stricter limit for auth routes (login/signup only)
const authLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 50, // 50 attempts per 5 minutes per IP
  message: { success: false, message: 'Too many auth attempts, please try again in a few minutes.' },
  skip: (req) => req.path === '/me' || req.path === '/logout' || req.path === '/devices', // Don't limit non-login routes
});
app.use('/api/auth', authLimiter);


// ─── Routes ────────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/chats', chatRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/stories', storyRoutes);
app.use('/api/config', configRoutes);

// Health check (root + /health for Render compatibility)
app.get('/', (req, res) => res.status(200).json({ status: 'OK', app: 'Relay API' }));
app.get('/health', (req, res) => res.status(200).json({ status: 'OK', app: 'Relay API' }));

// ─── Error Handlers ────────────────────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

// ─── Background Jobs ───────────────────────────────────────────────────────
// Fast cleanup for short-lived disappearing messages (5s, 10s, 20s, 30s, 24h)
setInterval(async () => {
  try {
    const Message = require('./models/Message');
    const { deleteMessagePermanently } = require('./utils/messageCleanup');

    const now = new Date();
    const expiredMessages = await Message.find({
      expiresAt: { $lte: now },
      deletedForEveryone: { $ne: true }
    });

    for (const message of expiredMessages) {
      await deleteMessagePermanently(message);
      io.to(message.chat.toString()).emit('message_deleted', {
        messageId: message._id,
        chatId: message.chat,
        forEveryone: true,
        newContent: 'Message disappeared',
      });
    }

    // Per-user personal disappearing messages in groups
    const personalExpiredMsgs = await Message.find({
      'userExpirations.expiresAt': { $lte: now },
      deletedForEveryone: { $ne: true },
    });

    for (const msg of personalExpiredMsgs) {
      const expiredEntries = (msg.userExpirations || []).filter(e => new Date(e.expiresAt) <= now);
      if (expiredEntries.length === 0) continue;

      const expiredUserIds = expiredEntries.map(e => e.user);
      await Message.updateOne(
        { _id: msg._id },
        {
          $addToSet: { deletedBy: { $each: expiredUserIds } },
          $pull: { userExpirations: { expiresAt: { $lte: now } } },
        }
      );

      expiredUserIds.forEach((uId) => {
        io.to(uId.toString()).emit('message_deleted', {
          messageId: msg._id,
          chatId: msg.chat,
          forEveryone: false,
        });
      });
    }

    if (expiredMessages.length || personalExpiredMsgs.length) {
      console.log(`[Cleanup] Removed ${expiredMessages.length} global and ${personalExpiredMsgs.length} personal expired message(s)`);
    }
  } catch (err) {
    console.error('Message cleanup job error:', err);
  }
}, 5 * 1000); // Run every 5 seconds

// Story cleanup (24h stories)
setInterval(async () => {
  try {
    const Story = require('./models/Story');
    const { deleteFromCloudinary } = require('./utils/cloudinaryUpload');

    const expiredStories = await Story.find({ expiresAt: { $lte: new Date() } });

    for (const story of expiredStories) {
      const publicId = story.mediaPublicId || story.mediaUrl;
      if (publicId) {
        await deleteFromCloudinary(publicId);
      }
      io.emit('story_expired', { storyId: story._id, userId: story.user });
      await story.deleteOne();
    }

    if (expiredStories.length) {
      console.log(`[Cleanup] Removed ${expiredStories.length} story/stories`);
    }
  } catch (err) {
    console.error('Story cleanup job error:', err);
  }
}, 60 * 1000); // Run every 60 seconds

// ─── Start Server ──────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`🚀 Relay server running on port ${PORT} [${process.env.NODE_ENV}]`);
});

module.exports = { app, server };
