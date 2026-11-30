import notifee, { AndroidStyle, AndroidImportance, EventType } from '@notifee/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { getStoredOrFallbackApiUrl } from './configService';

// Ensure the Notifee channel exists
async function ensureChannel() {
  try {
    await notifee.createChannel({
      id: 'relay-messages-v5',
      name: 'Relay Messages',
      importance: AndroidImportance.HIGH,
      sound: 'relay_notification_sound',
      vibration: true,
    });
  } catch (e) {
    console.log('Channel creation error:', e);
  }
}

export const displayMessagingNotification = async ({ chatId, sender, chat, title, body: rawBody, imageUrl }) => {
  if (!chatId || !sender) return;
  const body = rawBody ? rawBody.replace(/[*_~`]/g, '') : '';

  try {
    await ensureChannel();

    const senderName = sender.displayName || sender.username || 'Unknown';
    const senderId = sender._id ? sender._id.toString() : 'user';

    // Build message for MessagingStyle
    const message = {
      text: body,
      timestamp: Date.now(),
      person: {
        id: senderId,
        name: senderName,
        ...(sender?.profilePicture ? { icon: sender.profilePicture } : {})
      },
    };

    // Try to stack with existing notification (pure Notifee native call, no Expo modules)
    let messages = [message];
    try {
      const displayed = await notifee.getDisplayedNotifications();
      const existing = displayed.find(n => n.id === chatId);
      if (existing && existing.notification && existing.notification.android &&
          existing.notification.android.style && existing.notification.android.style.messages) {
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
        messages = [...existingMessages, message];
      }
    } catch (e) {
      // Stacking failed, just show single message — that's fine
    }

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
          messages: messages,
          ...(chat?.isGroupChat ? { title: String(chat?.chatName || chat?.groupName || title || 'Group'), group: true } : {})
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

    await notifee.displayNotification(notificationConfig);
  } catch (e) {
    console.error('Notifee display failed:', e);
  }
};

export async function clearStoredMessages(chatId) {
  try {
    await notifee.cancelNotification(chatId);
  } catch (e) {}
}

const recentNotificationActions = new Map();

export async function handleNotificationAction({ type, detail }) {
  const { notification, pressAction, input } = detail || {};
  const chatId = notification?.data?.chatId;
  console.log('[NotifeeFG] event:', type, 'action:', pressAction?.id, 'chatId:', chatId, 'hasInput:', !!input);

  if (type === EventType.DISMISSED && chatId) {
    try {
      await notifee.cancelNotification(chatId);
    } catch (_) {}
    return;
  }

  if (type !== EventType.ACTION_PRESS || !chatId) return;

  const actionId = pressAction?.id;
  const textContent = (typeof input === 'string' ? input : (input?.text || input?.input || '')).trim();
  const notifId = notification?.id || chatId;

  const actionKey = `${notifId}:${actionId}:${textContent}`;
  const lastAt = recentNotificationActions.get(actionKey) || 0;
  if (Date.now() - lastAt < 3000) return;
  recentNotificationActions.set(actionKey, Date.now());

  try {
    const token = await AsyncStorage.getItem('relay_token');
    if (!token) {
      console.log('[NotifeeFG] No token found');
      await notifee.cancelNotification(notifId);
      return;
    }

    const baseUrl = await getStoredOrFallbackApiUrl();
    console.log('[NotifeeFG] Sending', actionId, 'to', baseUrl);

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
      await displayMessagingNotification({
        chatId,
        sender: { displayName: 'You', _id: 'me' },
        chat: null,
        title: notification?.title || 'Chat',
        body: textContent,
        imageUrl: null,
      });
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
    console.log('[NotifeeFG] Error:', errorMsg);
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
}
