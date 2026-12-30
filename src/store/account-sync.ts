import { create } from 'zustand';

export type AccountSyncStatus = 'idle' | 'syncing' | 'synced' | 'error' | 'unauthenticated';

export interface AccountSyncCounts {
  games: number;
  analyses: number;
  puzzles: number;
}

interface AccountSyncState {
  status: AccountSyncStatus;
  lastSyncedAt: number | null;
  error: string | null;
  counts: AccountSyncCounts | null;
  setSyncing: () => void;
  setSynced: (payload: { syncedAt: number; counts: AccountSyncCounts }) => void;
  setError: (message: string) => void;
  setUnauthenticated: () => void;
}

export const useAccountSyncStore = create<AccountSyncState>()((set) => ({
  status: 'idle',
  lastSyncedAt: null,
  error: null,
  counts: null,
  setSyncing: () => set({ status: 'syncing', error: null }),
  setSynced: ({ syncedAt, counts }) => set({ status: 'synced', lastSyncedAt: syncedAt, error: null, counts }),
  setError: (message) => set({ status: 'error', error: message }),
  setUnauthenticated: () => set({ status: 'unauthenticated', error: null }),
}));
