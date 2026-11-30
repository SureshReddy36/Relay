import React from 'react';
import { View } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';

const OFFICIAL_BOT_USERNAMES = new Set(['relay_bot', 'mica_bot', 'mars_bot']);

export const isVerifiedBot = (user) => {
  if (!user || typeof user !== 'object') return false;
  return (
    user.role === 'system_bot' &&
    (user.isVerified === true || OFFICIAL_BOT_USERNAMES.has(user.username))
  );
};

export const isRelayBotUser = (user) => {
  if (!user || typeof user !== 'object') return false;
  return (
    user.isRelayBot === true ||
    (user.role === 'system_bot' && user.username === 'relay_bot')
  );
};

export default function VerifiedBadge({ size = 15, style }) {
  const innerSize = Math.max(6, Math.round(size * 0.45));
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
          marginLeft: 4,
          flexShrink: 0,
        },
        style,
      ]}
    >
      <View
        style={{
          position: 'absolute',
          width: innerSize,
          height: innerSize,
          borderRadius: innerSize / 2,
          backgroundColor: '#FFFFFF',
        }}
      />
      <MaterialIcons name="verified" size={size} color="#1D9BF0" />
    </View>
  );
}

