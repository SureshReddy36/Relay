const asyncHandler = require('express-async-handler');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Chat = require('../models/Chat');
const Message = require('../models/Message');
const BotManager = require('../utils/BotManager');
const { getMicaBotId, getRelayBotId, ensureRelayBotId } = require('../utils/botHelper');
const { uploadToCloudinary } = require('../utils/cloudinaryUpload');

const crypto = require('crypto');

// Generate 8 one-time recovery codes
const generateRecoveryCodes = () => {
  const codes = [];
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let i = 0; i < 8; i++) {
    let part1 = '';
    let part2 = '';
    for (let j = 0; j < 4; j++) {
      part1 += chars.charAt(Math.floor(Math.random() * chars.length));
      part2 += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    codes.push(`RELAY-${part1}-${part2}`);
  }
  return codes;
};

// Generate JWT
const generateToken = (id, sessionId) =>
  jwt.sign({ id, sessionId }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '365d' });

// @desc  Register user
// @route POST /api/auth/signup
// @access Public
const signup = asyncHandler(async (req, res) => {
  const { username, email, password, displayName } = req.body;

  if (!username || !email || !password) {
    res.status(400);
    throw new Error('Please provide all required fields');
  }

  const usernameRegex = /^[a-zA-Z_][a-zA-Z0-9_.]*$/;
  if (!usernameRegex.test(username)) {
    res.status(400);
    throw new Error('Username must start with a letter or underscore and contain only letters, numbers, underscores, and dots (no spaces)');
  }
  
  if (username.length < 6) {
    res.status(400);
    throw new Error('Username must be at least 6 characters long');
  }

  const usernameExists = await User.findOne({ username: username.toLowerCase() });
  if (usernameExists) {
    res.status(400);
    throw new Error('Username is already taken');
  }

  const emailExists = await User.findOne({ email: email.toLowerCase() });
  if (emailExists) {
    res.status(400);
    throw new Error('Email is already registered');
  }

  const plainRecoveryCodes = generateRecoveryCodes();
  const recoveryCodes = plainRecoveryCodes.map((code) => ({ code, used: false }));

  let profilePicture = '';
  if (req.file) {
    const result = await uploadToCloudinary(req.file.buffer, 'profiles', 'image');
    profilePicture = result.secure_url;
  }

  const sessionId = crypto.randomBytes(16).toString('hex');
  const deviceName = req.body.deviceName || 'Unknown Device';
  
  const user = await User.create({
    username: username.toLowerCase(),
    email: email.toLowerCase(),
    password,
    recoveryCodes,
    recoveryCodesGeneratedAt: Date.now(),
    displayName: displayName || username,
    profilePicture,
    devices: [{ deviceId: sessionId, deviceName, lastActive: Date.now() }]
  });

  try {
    const relayBotId = await ensureRelayBotId();
    if (relayBotId) {
      const relayChat = await Chat.create({
        isGroupChat: false,
        users: [user._id, relayBotId],
        disappearAfter: 0,
      });

      const welcomeMsg = `🚀 **WELCOME TO RELAY V1.0** 🚀

We are thrilled to officially welcome you to Relay — the lightning-fast, ultra-secure messaging platform. We've packed this release with incredible features. Here is your official patch note guide to everything you can do:

💬 **Instant Messaging & Media**
Chat with your friends effortlessly. Send texts, voice notes, photos, and files. Made a typo? You have 15 minutes to edit your messages.

👻 **Disappearing Messages**
Privacy is our priority. Tap the '+' button to send 'View Once' media, or enable disappearing messages in any chat's settings to have all messages self-destruct automatically.

🤖 **Meet Mica & Mars (AI Bots)**
Relay features two native AI companions! Mica is helpful and friendly. Mars is sarcastic and witty. In any group chat, admins can instantly switch the active bot by typing \`!swap\`. Ask them anything! (Mica will respond if you use help and Mars will respond for command guide)

🎮 **Play Games & Compete**
Bored? Just type \`!scramble\` in any group chat with Mica or Mars. The bot will jumble a word, and everyone can race to solve it. Your scores are tracked on the Global Leaderboard!

👥 **Communities & Group Tags**
Build your community by creating Group Chats. Every group has a unique 'Group Tag' that others can search to join instantly!

🔔 **Native Stacked Notifications**
Even if your app is completely closed, our native background engine ensures you never miss a message. You can even reply and mark messages as read directly from your lock screen.

🔒 **Privacy Control**
Go to Settings to fine-tune your visibility. Hide your Last Seen, Profile Picture, or Read Receipts whenever you want.

We hope you love using Relay as much as we loved building it. Enjoy chatting!`;

      const io = req.app.get('io');
      await BotManager.sendCustomMessage(relayChat, io, relayBotId, welcomeMsg, 'text');
    } else {
      console.warn('⚠️ Relay Bot ID unavailable during signup; welcome message skipped.');
    }
  } catch (welcomeErr) {
    console.error('❌ Failed to send Relay welcome message:', welcomeErr);
  }

  res.status(201).json({
    success: true,
    token: generateToken(user._id, sessionId),
    recoveryCodes: plainRecoveryCodes,
    user: {
      _id: user._id,
      username: user.username,
      email: user.email,
      displayName: user.displayName,
      profilePicture: user.profilePicture,
      bio: user.bio,
      isOnline: user.isOnline,
    },
  });
});

// @desc  Login user (email or username + password)
// @route POST /api/auth/login
// @access Public
const login = asyncHandler(async (req, res) => {
  const { identifier, password } = req.body; // identifier = email OR username

  if (!identifier || !password) {
    res.status(400);
    throw new Error('Please provide identifier and password');
  }

  const isEmail = identifier.includes('@');
  const query = isEmail
    ? { email: identifier.toLowerCase() }
    : { username: identifier.toLowerCase() };

  const user = await User.findOne(query).select('+password');
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  const isMatch = await user.matchPassword(password);
  if (!isMatch) {
    res.status(401);
    throw new Error('Invalid credentials');
  }

  const sessionId = req.body.deviceId || crypto.randomBytes(16).toString('hex');
  const deviceName = req.body.deviceName || 'Unknown Device';

  // Update online status
  user.isOnline = true;
  user.lastSeen = new Date();
  if (!user.devices) user.devices = [];
  
  // Find if this exact deviceId already exists
  let existingDeviceIndex = user.devices.findIndex(d => d.deviceId === sessionId);
  
  // If not found by ID, look for the same deviceName (e.g. user reinstalled the app on the same phone)
  if (existingDeviceIndex === -1 && deviceName !== 'Unknown Device') {
    existingDeviceIndex = user.devices.findIndex(d => d.deviceName === deviceName);
  }

  if (existingDeviceIndex !== -1) {
    // Replace the old session with the new one
    user.devices[existingDeviceIndex].deviceId = sessionId;
    user.devices[existingDeviceIndex].lastActive = Date.now();
    user.devices[existingDeviceIndex].deviceName = deviceName;
  } else {
    // Limit to 3 active devices
    if (user.devices.length >= 3) {
      user.devices.sort((a, b) => new Date(a.lastActive) - new Date(b.lastActive));
      while (user.devices.length >= 3) {
        user.devices.shift();
      }
    }
    user.devices.push({ deviceId: sessionId, deviceName, lastActive: Date.now() });
  }

  await user.save({ validateBeforeSave: false });

  // Send a security notification from Relay (Hardcoded text, zero Groq API usage)
  let relayId = await ensureRelayBotId();
  if (relayId && user._id.toString() !== relayId.toString()) {
    try {
      let chat = await Chat.findOne({
        isGroupChat: false,
        $and: [
          { users: { $elemMatch: { $eq: user._id } } },
          { users: { $elemMatch: { $eq: relayId } } }
        ]
      });

      if (!chat) {
        chat = await Chat.create({
          chatName: "Relay Security",
          isGroupChat: false,
          users: [user._id, relayId],
          disappearAfter: 86400,
        });
      }

      const io = req.app.get('io');
      const dateString = new Date().toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' });
      const msgContent = `🔒 **Security Alert: New Login**\n\nYour account was just accessed from a new device.\n\n📱 **Device:** ${deviceName}\n🕒 **Time:** ${dateString}\n\n⚠️ **Note:** For security, only 3 active devices are allowed at once. Older sessions will be automatically terminated.\n\nIf this was you, simply ignore this message.`;

      await BotManager.sendCustomMessage(
        chat,
        io,
        relayId,
        msgContent,
        'text'
      );
    } catch (err) {
      console.error('Failed to send login notification:', err);
    }
  }

  res.status(200).json({
    success: true,
    token: generateToken(user._id, sessionId),
    user: {
      _id: user._id,
      username: user.username,
      email: user.email,
      displayName: user.displayName,
      profilePicture: user.profilePicture,
      bio: user.bio,
      isOnline: true,
      theme: user.theme,
    },
  });
});

// @desc  Forgot password — verify one-time recovery code and reset password
// @route POST /api/auth/forgot-password
// @access Public
const forgotPassword = asyncHandler(async (req, res) => {
  const { identifier, recoveryCode, newPassword } = req.body;

  if (!identifier || !recoveryCode || !newPassword) {
    res.status(400);
    throw new Error('Please provide identifier, recovery code, and new password');
  }

  const isEmail = identifier.includes('@');
  const query = isEmail
    ? { email: identifier.toLowerCase() }
    : { username: identifier.toLowerCase() };

  const user = await User.findOne(query).select('+recoveryCodes +lastPasswordChange +passwordChangeHistory');
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  const recentChanges = (user.passwordChangeHistory || []).filter(
    (date) => Date.now() - new Date(date).getTime() < THIRTY_DAYS_MS
  );
  if (recentChanges.length >= 5) {
    res.status(403);
    throw new Error('Password can only be changed 5 times in a 30-day period.');
  }

  const cleanInputCode = recoveryCode.trim().toUpperCase().replace(/\s+/g, '');
  const matchedCodeIndex = user.recoveryCodes?.findIndex(
    (c) => !c.used && c.code.toUpperCase().replace(/\s+/g, '') === cleanInputCode
  );

  if (matchedCodeIndex === undefined || matchedCodeIndex === -1) {
    res.status(401);
    throw new Error('Invalid or already used recovery code');
  }

  // Mark recovery code as used (one-time use)
  user.recoveryCodes[matchedCodeIndex].used = true;
  user.password = newPassword;
  user.lastPasswordChange = Date.now();
  if (!user.passwordChangeHistory) user.passwordChangeHistory = [];
  user.passwordChangeHistory.push(Date.now());
  user.devices = []; // Log out all devices on password reset
  await user.save();

  res.status(200).json({ success: true, message: 'Password reset successfully' });
});

// @desc  Change password (authenticated)
// @route PUT /api/auth/change-password
// @access Private
const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    res.status(400);
    throw new Error('Please provide current password and new password');
  }

  const user = await User.findById(req.user._id).select('+password +lastPasswordChange +passwordChangeHistory');

  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  const recentChanges = (user.passwordChangeHistory || []).filter(
    (date) => Date.now() - new Date(date).getTime() < THIRTY_DAYS_MS
  );
  if (recentChanges.length >= 5) {
    res.status(403);
    throw new Error('Password can only be changed 5 times in a 30-day period.');
  }

  const isMatch = await user.matchPassword(currentPassword);
  if (!isMatch) {
    res.status(401);
    throw new Error('Current password is incorrect');
  }

  user.password = newPassword;
  user.lastPasswordChange = Date.now();
  if (!user.passwordChangeHistory) user.passwordChangeHistory = [];
  user.passwordChangeHistory.push(Date.now());
  // Clear all devices except the current one
  if (req.user && req.user.currentSessionId) {
    user.devices = user.devices.filter(d => d.deviceId === req.user.currentSessionId);
  } else {
    user.devices = [];
  }
  await user.save();

  res.status(200).json({ success: true, message: 'Password changed successfully' });
});

// @desc  Get current user profile
// @route GET /api/auth/me
// @access Private
const getMe = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id)
    .populate('friends', 'username displayName profilePicture isOnline lastSeen')
    .populate('pinnedChats')
    .populate('archivedChats');

  res.status(200).json({ success: true, user });
});

// @desc  Logout (set offline)
// @route POST /api/auth/logout
// @access Private
const logout = asyncHandler(async (req, res) => {
  const sessionId = req.user.currentSessionId;
  const user = await User.findById(req.user._id);
  if (user) {
    user.devices = user.devices.filter(d => d.deviceId !== sessionId);
    if (user.devices.length === 0) {
      user.isOnline = false;
      user.lastSeen = new Date();
    }
    await user.save();
  }
  res.status(200).json({ success: true, message: 'Logged out successfully' });
});

// @desc  Get active devices
// @route GET /api/auth/devices
// @access Private
const getDevices = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('devices');
  const devicesWithCurrent = user.devices.map(d => ({
    ...d.toObject(),
    isCurrent: d.deviceId === req.user.currentSessionId
  }));
  res.status(200).json({ success: true, devices: devicesWithCurrent });
});

// @desc  Logout a specific device (Requires Password Confirmation)
// @route DELETE /api/auth/devices/:deviceId
// @access Private
const logoutDevice = asyncHandler(async (req, res) => {
  const { deviceId } = req.params;
  const { password } = req.body;

  if (!password) {
    res.status(400);
    throw new Error('Password is required to terminate a session');
  }

  const user = await User.findById(req.user._id).select('+password');
  const isMatch = await user.matchPassword(password);
  if (!isMatch) {
    res.status(401);
    throw new Error('Invalid password');
  }

  user.devices = user.devices.filter(d => d.deviceId !== deviceId);
  await user.save();
  res.status(200).json({ success: true, message: 'Device logged out' });
});

// @desc  Get security status
// @route GET /api/auth/security-status
// @access Private
const getSecurityStatus = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+recoveryCodes +passwordChangeHistory +recoveryCodesGeneratedAt createdAt');
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  const recentChanges = (user.passwordChangeHistory || []).filter(
    (date) => Date.now() - new Date(date).getTime() < THIRTY_DAYS_MS
  );
  
  const totalCodes = 8;
  const usedCodes = user.recoveryCodes?.filter((c) => c.used).length || 0;
  const generatedAt = user.recoveryCodesGeneratedAt || user.createdAt;

  const codesAreOldEnough = Date.now() - new Date(generatedAt).getTime() >= THIRTY_DAYS_MS;
  const allCodesUsed = usedCodes === totalCodes;
  const canRegenerate = allCodesUsed || codesAreOldEnough;

  res.status(200).json({
    success: true,
    security: {
      recoveryCodes: {
        total: totalCodes,
        used: usedCodes,
        remaining: totalCodes - usedCodes,
        canRegenerate,
        generatedAt,
      },
      passwordChanges: {
        recentCount: recentChanges.length,
        remaining: Math.max(0, 5 - recentChanges.length),
        limit: 5,
      },
    },
  });
});

// @desc  Regenerate recovery codes
// @route POST /api/auth/regenerate-recovery-codes
// @access Private
const regenerateRecoveryCodes = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+recoveryCodes +recoveryCodesGeneratedAt createdAt');
  if (!user) {
    res.status(404);
    throw new Error('User not found');
  }

  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  const totalCodes = user.recoveryCodes?.length || 8;
  const usedCodes = user.recoveryCodes?.filter((c) => c.used).length || 0;
  const generatedAt = user.recoveryCodesGeneratedAt || user.createdAt;

  const codesAreOldEnough = Date.now() - new Date(generatedAt).getTime() >= THIRTY_DAYS_MS;
  const allCodesUsed = usedCodes === totalCodes;
  const canRegenerate = allCodesUsed || codesAreOldEnough;

  if (!canRegenerate) {
    res.status(403);
    throw new Error('Regeneration is available when all codes are used or the set is 30+ days old.');
  }

  const plainRecoveryCodes = generateRecoveryCodes();
  user.recoveryCodes = plainRecoveryCodes.map((code) => ({ code, used: false }));
  user.recoveryCodesGeneratedAt = Date.now();
  await user.save();

  res.status(200).json({
    success: true,
    message: 'Recovery codes regenerated successfully',
    recoveryCodes: plainRecoveryCodes,
  });
});

module.exports = { signup, login, forgotPassword, changePassword, getMe, logout, getDevices, logoutDevice, getSecurityStatus, regenerateRecoveryCodes };
