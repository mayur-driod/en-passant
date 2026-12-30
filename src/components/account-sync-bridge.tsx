'use client';

import { useSession } from 'next-auth/react';
import { useEffect } from 'react';
import { isAccountSyncPaused, syncAccountLibrary } from '@/features/account/sync';
import { useAccountSyncStore } from '@/store/account-sync';

const SYNC_DEBOUNCE_MS = 700;

/**
 * Keeps the signed-in player's account library in sync with IndexedDB.
 * Runs once when a session appears, then whenever local library data changes.
 * Signed-out browsers never make account-library requests.
 */
export function AccountSyncBridge() {
  const { status, data: session } = useSession();
  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (status === 'unauthenticated') {
      useAccountSyncStore.getState().setUnauthenticated();
      return;
    }
    if (status !== 'authenticated' || !userId) return;

    let disposed = false;
    let timer: number | undefined;
    let running = false;
    let queued = false;

    const run = async () => {
      if (disposed || isAccountSyncPaused()) return;
      if (running) {
        queued = true;
        return;
      }
      running = true;
      await syncAccountLibrary();
      running = false;
      if (queued) {
        queued = false;
        schedule(200);
      }
    };

    const schedule = (delay: number) => {
      if (disposed) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        void run();
      }, delay);
    };

    const onLibraryChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: string }>).detail;
      if (detail?.source === 'remote') return;
      schedule(SYNC_DEBOUNCE_MS);
    };

    window.addEventListener('ep:library-changed', onLibraryChanged);
    void run();

    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('ep:library-changed', onLibraryChanged);
    };
  }, [status, userId]);

  return null;
}
