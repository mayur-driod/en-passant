import { create } from 'zustand';

export const USER_STORAGE_KEY = 'ep:user';

interface UserState {
  /** Lowercase Chess.com username, or "sample". */
  userKey: string;
  /** Display username as typed, or "" when only the sample is active. */
  username: string;
  hydrated: boolean;
  hydrate: () => void;
  setUser: (username: string) => void;
}

export const useUserStore = create<UserState>()((set, get) => ({
  userKey: 'sample',
  username: '',
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return;
    let stored: { username?: unknown } | null = null;
    try {
      const raw = window.localStorage.getItem(USER_STORAGE_KEY);
      if (raw) stored = JSON.parse(raw) as { username?: unknown };
    } catch {
      stored = null;
    }
    const username = typeof stored?.username === 'string' ? stored.username : '';
    set({ username, userKey: username ? username.toLowerCase() : 'sample', hydrated: true });
  },
  setUser: (username) => {
    const clean = username.trim();
    const userKey = clean ? clean.toLowerCase() : 'sample';
    set({ username: clean, userKey });
    try {
      window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ username: clean }));
    } catch {
      // Storage may be unavailable; the in-memory value still works.
    }
  },
}));

/** Where "Games" in the nav should point for the current user. */
export function libraryHref(username: string): string {
  return username ? `/u/${encodeURIComponent(username)}` : '/';
}

export function insightsHref(username: string): string {
  return username ? `/u/${encodeURIComponent(username)}/insights` : '/insights';
}
