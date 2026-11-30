import { registerRootComponent } from 'expo';
import React from 'react';
import { getMessaging, setBackgroundMessageHandler } from '@react-native-firebase/messaging';
import notifee, { AndroidStyle, AndroidImportance, EventType } from '@notifee/react-native';

import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';

const getHeadlessApiUrl = async () => {
  try {
    const raw = await AsyncStorage.getItem('relay_backend_config');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.apiUrl === 'string' && /^https?:\/\/.+/i.test(parsed.apiUrl)) {
        return parsed.apiUrl.trim().replace(/\/+$/, '');
      }
    }
  } catch (_) {}
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  return (envUrl ? envUrl.trim().replace(/\/+$/, '') : '') || 'http://10.0.2.2:5000/api';
};

// ═══════════════════════════════════════════════════════════════
// INLINE notification display — no external module imports
// This runs in Android headless JS mode when app is killed
// ═══════════════════════════════════════════════════════════════
async function showNotification(chatId, sender, chat, title, rawBody, imageUrl) {
  try {
    const body = rawBody ? rawBody.replace(/[*_~`]/g, '') : '';
    // 1. Create channel (Use new ID to force Android to apply new sound settings)
    await notifee.createChannel({
      id: 'relay-messages-v5',
      name: 'Relay Messages',
      importance: AndroidImportance.HIGH,
      sound: 'relay_notification_sound', // Android looks up relay_notification_sound.mp3 or .wav
      vibration: true,
    });

    const senderName = sender?.displayName || sender?.username || 'Unknown';
    const senderId = sender?._id ? sender._id.toString() : 'user';

    // 2. Manage message stacking natively via Notifee
    const message = {
      text: body || '',
      timestamp: Date.now(),
      person: {
        id: senderId,
        name: senderName,
        ...(sender?.profilePicture ? { icon: sender.profilePicture } : {})
      },
    };

    let styleMessages = [message];

    try {
      // Fetch currently displayed notifications to see if this chat already has one active
      const displayed = await notifee.getDisplayedNotifications();
      const existing = displayed.find(n => n.id === chatId || n.notification?.id === chatId);
      
      if (existing && existing.notification?.android?.style?.messages) {
        // Sanitize existing messages in case previous bugs corrupted the stored array
        const existingMessages = existing.notification.android.style.messages
          .filter(m => m && m.text !== undefined && m.timestamp)
          .map(m => ({
            text: String(m.text || ''),
            timestamp: Number(m.timestamp) || Date.now(),
            person: {
              name: String(m.person?.name || 'Unknown'),
              id: String(m.person?.id || 'user'),
              ...(m.person?.icon ? { icon: m.person.icon } : {})
            }
          }));
        styleMessages = [...existingMessages, message];
      }
    } catch (e) {
      console.log("Failed to fetch displayed notifications for stacking", e);
    }

    // Keep only the last 15 messages so it doesn't crash the system bundle size
    if (styleMessages.length > 15) {
      styleMessages = styleMessages.slice(styleMessages.length - 15);
    }

    const isGroup = chat?.isGroupChat || false;

    // 3. Display notification with actions using MESSAGING style (like WhatsApp)
    const notificationConfig = {
      id: chatId,
      title: title,
      body: body,
      android: {
        channelId: 'relay-messages-v5',
        pressAction: { id: 'default' },
        importance: AndroidImportance.HIGH,
        style: {
          type: AndroidStyle.MESSAGING,
          person: { name: 'Me', id: 'me' },
          messages: styleMessages,
          ...(isGroup ? { title: String(chat?.chatName || chat?.groupName || title || 'Group'), group: true } : {})
        },
        actions: [
          {
            title: 'Reply',
            pressAction: { id: 'reply' },
            input: {
              allowFreeFormInput: true,
              placeholder: 'Reply...',
            },
          },
          {
            title: '✓ Mark as Read',
            pressAction: { id: 'mark_as_read' },
          },
        ],
      },
      data: { chatId },
    };

    if (imageUrl) {
      notificationConfig.android.largeIcon = imageUrl;
    }

    // Cancel any fallback FCM system notification for this chatId before showing rich MessagingStyle
    try {
      await notifee.cancelNotification('0', chatId);
    } catch (_) {}

    await notifee.displayNotification(notificationConfig);
  } catch (e) {
    console.log("Failed to display notification", e);
    try {
      await notifee.displayNotification({
        id: chatId + '_error',
        title: 'Notification Error',
        body: e.message || 'Unknown error occurred',
        android: {
          channelId: 'relay-messages-v5',
          importance: AndroidImportance.HIGH,
        },
      });
    } catch (fallbackErr) {
      console.log("Fallback failed", fallbackErr);
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// Notifee Background Event Handler (Reply / Mark as Read / Dismiss)
// ═══════════════════════════════════════════════════════════════
const recentBgActions = new Map();

notifee.onBackgroundEvent(async ({ type, detail }) => {
  const { notification, pressAction, input } = detail || {};
  const chatId = notification?.data?.chatId;
  const notifId = notification?.id || chatId;
  console.log('[NotifeeBG] event:', type, 'action:', pressAction?.id, 'chatId:', chatId, 'hasInput:', !!input);

  if (type === EventType.DISMISSED && chatId) {
    try {
      await notifee.cancelNotification(notifId);
    } catch (_) {}
    return;
  }

  if (type !== EventType.ACTION_PRESS || !chatId) return;

  const actionId = pressAction?.id;
  const textContent = (typeof input === 'string' ? input : (input?.text || input?.input || '')).trim();
  const actionKey = `${notifId}:${actionId}:${textContent}`;
  const lastAt = recentBgActions.get(actionKey) || 0;
  if (Date.now() - lastAt < 3000) return;
  recentBgActions.set(actionKey, Date.now());

  try {
    const token = await AsyncStorage.getItem('relay_token');
    if (!token) {
      await notifee.cancelNotification(notifId);
      return;
    }

    const baseUrl = await getHeadlessApiUrl();
    console.log('[NotifeeBG] Sending', actionId, 'to', baseUrl);

    if (actionId === 'reply') {
      if (!textContent) {
        await notifee.cancelNotification(notifId);
        return;
      }
      await axios.post(
        `${baseUrl}/messages`,
        { chatId, content: textContent, messageType: 'text' },
        {
          timeout: 15000,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        }
      );
      await showNotification(
        chatId,
        { displayName: 'You', _id: 'me' },
        null,
        notification?.title || 'Chat',
        textContent,
        null
      );
    } else if (actionId === 'mark_as_read') {
      await axios.put(
        `${baseUrl}/messages/${chatId}/read`,
        {},
        {
          timeout: 15000,
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      await notifee.cancelNotification(notifId);
    }
  } catch (e) {
    const errorMsg = e.response?.data?.message || e.message || 'Unknown network error';
    console.log('[NotifeeBG] Error:', errorMsg);
    try {
      await notifee.displayNotification({
        id: notifId,
        title: '⚠️ Reply Failed',
        body: errorMsg,
        android: { channelId: 'relay-messages-v5', pressAction: { id: 'default' } },
        data: { chatId },
      });
    } catch (_) {}
  }
});

// ═══════════════════════════════════════════════════════════════
// Firebase Background Data Message Handler
// This is what runs when a message arrives and app is CLOSED
// ═══════════════════════════════════════════════════════════════
setBackgroundMessageHandler(getMessaging(), async remoteMessage => {
  const data = remoteMessage.data;
  if (!data) return;

  try {
    const sender = data.sender ? JSON.parse(data.sender) : null;
    const chat = data.chat ? JSON.parse(data.chat) : null;
    const title = data.title || 'New Message';
    const body = data.body || '';
    const chatId = data.chatId;

    if (data.type === 'friend_request' || data.type === 'friend_request_accepted') {
      await notifee.createChannel({
        id: 'relay-messages-v5',
        name: 'Relay Messages',
        importance: AndroidImportance.HIGH,
        sound: 'relay_notification_sound',
        vibration: true,
      });
      await notifee.displayNotification({
        id: data.type,
        title: data.title || 'Relay',
        body: data.body || '',
        android: {
          channelId: 'relay-messages-v5',
          pressAction: { id: 'default' },
          importance: AndroidImportance.HIGH,
        },
        data: { type: data.type },
      });
      return;
    }

    if (chatId && sender) {
      await showNotification(chatId, sender, chat, title, body, data.imageUrl);
    }
  } catch (e) {}
});

function Main() {
  const App = require('./App').default;
  return <App />;
}

registerRootComponent(Main);
