import React, { useState, useMemo, useCallback } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList,
  Modal, Pressable, StyleSheet, Dimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import emojisByCategory from 'rn-emoji-keyboard/src/assets/emojis.json';
import { Colors } from '../theme/colors';

const CATEGORY_META = [
  { key: 'smileys_emotion', icon: 'happy-outline', label: 'Smileys' },
  { key: 'people_body', icon: 'hand-left-outline', label: 'People' },
  { key: 'animals_nature', icon: 'leaf-outline', label: 'Nature' },
  { key: 'food_drink', icon: 'fast-food-outline', label: 'Food' },
  { key: 'travel_places', icon: 'airplane-outline', label: 'Travel' },
  { key: 'activities', icon: 'football-outline', label: 'Activities' },
  { key: 'objects', icon: 'bulb-outline', label: 'Objects' },
  { key: 'symbols', icon: 'heart-outline', label: 'Symbols' },
  { key: 'flags', icon: 'flag-outline', label: 'Flags' },
];

const NUM_COLUMNS = 8;
const ITEM_SIZE = Math.floor((Dimensions.get('window').width - 24) / NUM_COLUMNS);

const EmojiCell = React.memo(({ item, onSelect }) => (
  <TouchableOpacity
    style={styles.emojiCell}
    activeOpacity={0.6}
    onPress={() => onSelect({ emoji: item.emoji, name: item.name })}
  >
    <Text style={styles.emojiChar}>{item.emoji}</Text>
  </TouchableOpacity>
));

export function SafeEmojiKeyboard({ onEmojiSelected, hideSearch = false }) {
  const [activeCategory, setActiveCategory] = useState('smileys_emotion');
  const [search, setSearch] = useState('');

  const availableCategories = useMemo(() => {
    const titles = new Set((emojisByCategory || []).map(c => c.title));
    return CATEGORY_META.filter(m => titles.has(m.key));
  }, []);

  const displayedEmojis = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q) {
      const results = [];
      for (const cat of emojisByCategory || []) {
        for (const item of cat.data || []) {
          if (
            item.name?.toLowerCase().includes(q) ||
            item.keywords?.some(k => k.toLowerCase().includes(q))
          ) {
            results.push(item);
            if (results.length >= 120) return results;
          }
        }
      }
      return results;
    }
    const found = (emojisByCategory || []).find(c => c.title === activeCategory);
    return found?.data || [];
  }, [activeCategory, search]);

  const handleSelect = useCallback((emojiObj) => {
    onEmojiSelected?.(emojiObj);
  }, [onEmojiSelected]);

  const renderItem = useCallback(({ item }) => (
    <EmojiCell item={item} onSelect={handleSelect} />
  ), [handleSelect]);

  const keyExtractor = useCallback((item, index) => `${item.name || item.emoji}_${index}`, []);

  return (
    <View style={styles.container}>
      {!hideSearch && (
        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={16} color={Colors.dark.muted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search emojis..."
            placeholderTextColor={Colors.dark.muted}
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Ionicons name="close-circle" size={16} color={Colors.dark.muted} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {!search.trim() && (
        <View style={styles.categoryBar}>
          {availableCategories.map(cat => {
            const isActive = cat.key === activeCategory;
            return (
              <TouchableOpacity
                key={cat.key}
                style={[styles.categoryBtn, isActive && styles.categoryBtnActive]}
                onPress={() => setActiveCategory(cat.key)}
              >
                <Ionicons
                  name={cat.icon}
                  size={18}
                  color={isActive ? Colors.primary : Colors.dark.muted}
                />
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      <FlatList
        data={displayedEmojis}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        numColumns={NUM_COLUMNS}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={40}
        maxToRenderPerBatch={40}
        windowSize={5}
        contentContainerStyle={styles.gridContent}
        ListEmptyComponent={
          <Text style={styles.emptyText}>No emojis found</Text>
        }
      />
    </View>
  );
}

export function SafeEmojiModal({ open, onClose, onEmojiSelected }) {
  const insets = useSafeAreaInsets();
  if (!open) return null;
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.modalOverlay} onPress={onClose}>
        <Pressable style={[styles.modalSheet, { paddingBottom: insets.bottom || 8 }]} onPress={() => {}}>
          <View style={styles.sheetHandle} />
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Pick a Reaction</Text>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={22} color={Colors.dark.muted} />
            </TouchableOpacity>
          </View>
          <View style={{ flex: 1 }}>
            <SafeEmojiKeyboard
              onEmojiSelected={(emojiObj) => {
                onEmojiSelected?.(emojiObj);
              }}
            />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1A1A24' },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2A2A35',
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    gap: 6,
  },
  searchInput: { flex: 1, color: '#FFF', fontSize: 14, paddingVertical: 2 },
  categoryBar: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  categoryBtn: {
    padding: 6,
    borderRadius: 8,
  },
  categoryBtnActive: {
    backgroundColor: 'rgba(45, 212, 191, 0.16)',
  },
  gridContent: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  emojiCell: {
    width: ITEM_SIZE,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiChar: {
    fontSize: 25,
  },
  emptyText: {
    color: Colors.dark.muted,
    textAlign: 'center',
    marginTop: 24,
    fontSize: 13,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    height: '58%',
    backgroundColor: '#1A1A24',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingTop: 10,
    overflow: 'hidden',
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.dark.border,
    alignSelf: 'center',
    marginBottom: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  modalTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
  },
});

