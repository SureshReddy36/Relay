import { create } from 'zustand';
import api from '../services/api';

const isStoryActive = (story) => {
  if (!story) return false;
  if (!story.expiresAt) return true;
  return new Date(story.expiresAt).getTime() > Date.now();
};

export const isStoryViewedByUser = (story, viewerId) => {
  if (!story || !viewerId) return false;
  const vIdStr = viewerId.toString();
  return (story.viewers || []).some((v) => {
    if (!v) return false;
    if (typeof v === 'string') return v === vIdStr;
    const uId = v.user?._id || v.user || v._id;
    return uId ? uId.toString() === vIdStr : false;
  });
};

const sortChronological = (stories) =>
  [...stories].sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));

const useStoryStore = create((set, get) => ({
  storiesByUser: {}, // { [userId]: { user, stories: Story[] } }
  isLoading: false,
  lastFetchedAt: 0,

  reset: () => set({ storiesByUser: {}, isLoading: false, lastFetchedAt: 0 }),

  fetchStories: async (silent = false) => {
    if (!silent && Object.keys(get().storiesByUser).length === 0) {
      set({ isLoading: true });
    }
    try {
      const { data } = await api.get('/stories');
      const nextMap = {};
      (data.stories || []).forEach((group) => {
        const uid = (group.user?._id || group.user)?.toString();
        if (!uid) return;
        const active = sortChronological((group.stories || []).filter(isStoryActive));
        if (active.length > 0) {
          nextMap[uid] = { user: group.user, stories: active };
        }
      });
      set({ storiesByUser: nextMap, isLoading: false, lastFetchedAt: Date.now() });
    } catch (_) {
      set({ isLoading: false });
    }
  },

  handleNewStory: (story) => {
    if (!story || !isStoryActive(story)) return;
    const authorId = (story.user?._id || story.user)?.toString();
    if (!authorId) return;

    const current = get().storiesByUser;
    const existingGroup = current[authorId];

    if (existingGroup) {
      if (existingGroup.stories.some((s) => s._id === story._id)) return;
      const updatedStories = sortChronological([
        ...existingGroup.stories.filter(isStoryActive),
        story,
      ]);
      set({
        storiesByUser: {
          ...current,
          [authorId]: {
            user: typeof story.user === 'object' ? { ...existingGroup.user, ...story.user } : existingGroup.user,
            stories: updatedStories,
          },
        },
      });
    } else if (typeof story.user === 'object' && story.user._id) {
      set({
        storiesByUser: {
          ...current,
          [authorId]: {
            user: story.user,
            stories: [story],
          },
        },
      });
    } else {
      get().fetchStories(true);
    }
  },

  markStoryViewed: (storyId, authorId, viewerId) => {
    const aId = authorId?.toString();
    const sId = storyId?.toString();
    const vId = viewerId?.toString();
    if (!aId || !sId || !vId) return;

    const current = get().storiesByUser;
    const group = current[aId];
    if (!group) return;

    let changed = false;
    const updatedStories = group.stories.map((s) => {
      if (s._id?.toString() !== sId) return s;
      if (isStoryViewedByUser(s, vId)) return s;
      changed = true;
      return {
        ...s,
        viewers: [...(s.viewers || []), { user: vId, viewedAt: new Date().toISOString() }],
      };
    });

    if (!changed) return;
    set({
      storiesByUser: {
        ...current,
        [aId]: { ...group, stories: updatedStories },
      },
    });
  },

  removeStory: (storyId, userId) => {
    const sId = storyId?.toString();
    if (!sId) return;
    const current = get().storiesByUser;
    const targetUserIds = userId ? [userId.toString()] : Object.keys(current);

    let changed = false;
    const nextMap = { ...current };

    for (const uid of targetUserIds) {
      const group = nextMap[uid];
      if (!group) continue;
      const filtered = group.stories.filter((s) => s._id?.toString() !== sId && isStoryActive(s));
      if (filtered.length !== group.stories.length) {
        changed = true;
        if (filtered.length === 0) {
          delete nextMap[uid];
        } else {
          nextMap[uid] = { ...group, stories: filtered };
        }
      }
    }

    if (changed) {
      set({ storiesByUser: nextMap });
    }
  },

  pruneExpired: () => {
    const current = get().storiesByUser;
    let changed = false;
    const nextMap = {};

    for (const [uid, group] of Object.entries(current)) {
      const active = group.stories.filter(isStoryActive);
      if (active.length !== group.stories.length) changed = true;
      if (active.length > 0) {
        nextMap[uid] = { ...group, stories: active };
      }
    }

    if (changed) {
      set({ storiesByUser: nextMap });
    }
  },
}));

export default useStoryStore;

