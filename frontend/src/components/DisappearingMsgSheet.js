import React, { useRef, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, TouchableOpacity,
  Animated, Dimensions, Pressable,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../theme/colors';

const { height: SCREEN_H } = Dimensions.get('window');

// Maps seconds → option config
export const DISAPPEAR_OPTIONS = [
  {
    key: 'off',
    seconds: 0,
    label: 'Off',
    icon: 'close-circle-outline',
    iconColor: Colors.primary,
  },
  {
    key: '5s',
    seconds: 5,
    label: '5 seconds',
    icon: 'time-outline',
    iconColor: Colors.dark.text,
  },
  {
    key: '10s',
    seconds: 10,
    label: '10 seconds',
    icon: 'time-outline',
    iconColor: Colors.dark.text,
  },
  {
    key: '20s',
    seconds: 20,
    label: '20 seconds',
    icon: 'time-outline',
    iconColor: Colors.dark.text,
  },
  {
    key: '30s',
    seconds: 30,
    label: '30 seconds',
    icon: 'time-outline',
    iconColor: Colors.dark.text,
  },
  {
    key: '24h',
    seconds: 86400,
    label: '24 hours',
    icon: 'hourglass-outline',
    iconColor: Colors.dark.text,
  },
];

export function secondsToLabel(s) {
  const opt = DISAPPEAR_OPTIONS.find(o => o.seconds === s);
  return opt ? opt.label : 'Off';
}

export default function DisappearingMsgSheet({
  visible,
  currentSeconds = 0,
  personalSeconds = 0,
  isGroup = false,
  isGroupAdmin = false,
  onSelect,
  onClose,
}) {
  const insets = useSafeAreaInsets();
  const slideAnim = useRef(new Animated.Value(SCREEN_H)).current;
  const [activeTab, setActiveTab] = useState('personal'); // 'personal' | 'group'

  useEffect(() => {
    if (visible) {
      setActiveTab(isGroup ? (isGroupAdmin ? 'group' : 'personal') : 'group');
      Animated.spring(slideAnim, {
        toValue: 0, useNativeDriver: true, bounciness: 3,
      }).start();
    } else {
      Animated.timing(slideAnim, {
        toValue: SCREEN_H, duration: 220, useNativeDriver: true,
      }).start();
    }
  }, [visible, isGroup, isGroupAdmin]);

  const handleSelect = (seconds) => {
    const scope = isGroup ? activeTab : 'group';
    if (isGroup && scope === 'group' && !isGroupAdmin) return;
    onSelect?.(seconds, scope);
    onClose?.();
  };

  const displayedCurrent = isGroup && activeTab === 'personal' ? personalSeconds : currentSeconds;
  const isReadOnlyGroupTab = isGroup && activeTab === 'group' && !isGroupAdmin;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      {/* Backdrop */}
      <Pressable style={styles.backdrop} onPress={onClose} />

      <Animated.View style={[styles.sheet, { paddingBottom: (insets.bottom || 0) + 18, transform: [{ translateY: slideAnim }] }]}>
        {/* Handle */}
        <View style={styles.handle} />

        {/* Title */}
        <Text style={styles.title}>Disappearing Messages</Text>

        {isGroup && (
          <>
            {/* Active status summary */}
            <Text style={styles.activeSummary}>
              Group-wide: {secondsToLabel(currentSeconds)}  •  Personal: {secondsToLabel(personalSeconds)}
            </Text>

            {/* Scope tabs */}
            <View style={styles.tabRow}>
              <TouchableOpacity
                style={[styles.tabBtn, activeTab === 'personal' && styles.tabBtnActive]}
                onPress={() => setActiveTab('personal')}
                activeOpacity={0.8}
              >
                <Text style={[styles.tabText, activeTab === 'personal' && styles.tabTextActive]}>
                  Personal (Just Me)
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabBtn, activeTab === 'group' && styles.tabBtnActive]}
                onPress={() => setActiveTab('group')}
                activeOpacity={0.8}
              >
                <Text style={[styles.tabText, activeTab === 'group' && styles.tabTextActive]}>
                  Group-wide {!isGroupAdmin ? '🔒' : ''}
                </Text>
              </TouchableOpacity>
            </View>

            {isReadOnlyGroupTab && (
              <Text style={styles.readOnlyNote}>
                Only the group owner or admins can change group-wide settings. Switch to "Personal" to set your own timer.
              </Text>
            )}
          </>
        )}

        {/* Options */}
        <View style={[styles.optionsList, isReadOnlyGroupTab && { opacity: 0.55 }]}>
          {DISAPPEAR_OPTIONS.map((opt) => {
            const isSelected = displayedCurrent === opt.seconds;
            return (
              <TouchableOpacity
                key={opt.key}
                style={[
                  styles.option,
                  isSelected && styles.optionSelected,
                  !isSelected && styles.optionNormal,
                ]}
                disabled={isReadOnlyGroupTab}
                onPress={() => handleSelect(opt.seconds)}
                activeOpacity={0.7}
              >
                {/* Icon */}
                <View style={[styles.iconWrap, isSelected && styles.iconWrapActive]}>
                  <Ionicons
                    name={opt.icon}
                    size={22}
                    color={isSelected ? Colors.primary : Colors.dark.muted}
                  />
                </View>

                {/* Label */}
                <Text style={[styles.optionLabel, isSelected && styles.optionLabelActive]}>
                  {opt.label}
                </Text>

                {/* Checkmark if selected */}
                {isSelected && (
                  <View style={styles.checkWrap}>
                    <Ionicons name="checkmark" size={16} color="#FFF" />
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Cancel button */}
        <TouchableOpacity style={styles.cancelBtn} onPress={onClose} activeOpacity={0.8}>
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  sheet: {
    position: 'absolute',
    bottom: 0, left: 0, right: 0,
    backgroundColor: '#1A1A2E',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingBottom: 28,
    paddingTop: 8,
  },
  handle: {
    width: 36, height: 4, borderRadius: 2,
    backgroundColor: Colors.dark.border,
    alignSelf: 'center', marginBottom: 18,
  },
  title: {
    fontSize: 17, fontWeight: '700', color: '#FFF',
    textAlign: 'center', marginBottom: 10,
    paddingHorizontal: 20,
  },
  activeSummary: {
    fontSize: 12,
    color: Colors.primary,
    textAlign: 'center',
    fontWeight: '600',
    marginBottom: 12,
    paddingHorizontal: 16,
  },
  tabRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 12,
    backgroundColor: Colors.dark.card,
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: Colors.primary,
  },
  tabText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.dark.muted,
  },
  tabTextActive: {
    color: '#FFF',
    fontWeight: '700',
  },
  readOnlyNote: {
    fontSize: 12,
    color: Colors.dark.muted,
    textAlign: 'center',
    marginHorizontal: 20,
    marginBottom: 10,
  },
  optionsList: {
    marginHorizontal: 16,
    backgroundColor: Colors.dark.card,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.dark.border,
    marginBottom: 12,
  },

  // Selected option — slightly highlighted
  optionSelected: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 18, paddingVertical: 16, gap: 14,
    borderBottomWidth: 0.5, borderBottomColor: Colors.dark.border,
    backgroundColor: Colors.primary + '0D', // 5% opacity highlight
  },
  // Normal options
  optionNormal: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 18, paddingVertical: 16, gap: 14,
    borderBottomWidth: 0.5, borderBottomColor: Colors.dark.border,
  },
  // Shared (applied via conditional above)
  option: {},

  iconWrap: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
  },
  iconWrapActive: {
    backgroundColor: Colors.primary + '20',
  },

  optionLabel: {
    flex: 1, fontSize: 16, color: Colors.dark.text, fontWeight: '500',
  },
  optionLabelActive: {
    color: Colors.primary, fontWeight: '700',
  },

  checkWrap: {
    width: 26, height: 26, borderRadius: 13,
    backgroundColor: Colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },

  // Cancel
  cancelBtn: {
    marginHorizontal: 16,
    backgroundColor: Colors.dark.card,
    borderRadius: 14, paddingVertical: 16,
    alignItems: 'center',
    borderWidth: 1, borderColor: Colors.dark.border,
  },
  cancelText: { fontSize: 16, fontWeight: '600', color: Colors.dark.text },
});
