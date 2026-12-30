import {
  accountLibraryDeleteResponseSchema,
  accountLibraryResponseSchema,
  isSameAccountLibrary,
  mergeAccountLibraries,
  normalizeAccountLibrary,
  type AccountLibrarySnapshot,
} from '@/lib/account/library';
import { repos } from '@/lib/db';
import { useAccountSyncStore } from '@/store/account-sync';

export type AccountSyncResult =
  | {
      status: 'synced';
      library: AccountLibrarySnapshot;
      syncedAt: number;
      pushed: boolean;
    }
  | { status: 'unauthenticated' }
  | { status: 'error'; message: string };

let inFlight: Promise<AccountSyncResult> | null = null;
let paused = false;

/** Pause automatic syncs during destructive local actions (e.g. delete everything). */
export function setAccountSyncPaused(value: boolean): void {
  paused = value;
}

export function isAccountSyncPaused(): boolean {
  return paused;
}

function errorMessageFromResponse(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const maybe = body as { error?: { message?: unknown } };
    if (typeof maybe.error?.message === 'string' && maybe.error.message.length > 0) return maybe.error.message;
  }
  return fallback;
}

async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function performSync(forcePush: boolean): Promise<AccountSyncResult> {
  const store = useAccountSyncStore.getState();
  store.setSyncing();
  try {
    const getResponse = await fetch('/api/account/library', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (getResponse.status === 401) {
      useAccountSyncStore.getState().setUnauthenticated();
      return { status: 'unauthenticated' };
    }
    if (!getResponse.ok) {
      const body = await readJsonSafe(getResponse);
      throw new Error(errorMessageFromResponse(body, 'Could not reach your saved library.'));
    }
    const remote = accountLibraryResponseSchema.parse(await getResponse.json());
    const local = normalizeAccountLibrary(await repos.exportLibrary());
    let merged = mergeAccountLibraries(local, remote.library);

    // Pull down anything saved by another device (or before this browser was cleared).
    // The repository itself merges with current local rows, so concurrent local saves win.
    if (!isSameAccountLibrary(merged, local)) {
      await repos.importLibrary(merged);
    }

    let syncedAt = remote.syncedAt;
    let pushed = false;
    if (forcePush || !isSameAccountLibrary(merged, remote.library)) {
      const postResponse = await fetch('/api/account/library', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ library: merged }),
      });
      if (postResponse.status === 401) {
        useAccountSyncStore.getState().setUnauthenticated();
        return { status: 'unauthenticated' };
      }
      if (!postResponse.ok) {
        const body = await readJsonSafe(postResponse);
        throw new Error(errorMessageFromResponse(body, 'Could not save your library to your account.'));
      }
      const saved = accountLibraryResponseSchema.parse(await postResponse.json());
      syncedAt = saved.syncedAt;
      pushed = true;
      const finalLibrary = mergeAccountLibraries(merged, saved.library);
      if (!isSameAccountLibrary(finalLibrary, merged)) {
        await repos.importLibrary(finalLibrary);
      }
      merged = finalLibrary;
    }

    useAccountSyncStore.getState().setSynced({
      syncedAt,
      counts: {
        games: merged.games.length,
        analyses: merged.analyses.length,
        puzzles: merged.puzzles.length,
      },
    });
    return { status: 'synced', library: merged, syncedAt, pushed };
  } catch (error) {
    const message =
      error instanceof Error && error.message
        ? error.message
        : 'Could not sync your library. Check your connection and try again.';
    useAccountSyncStore.getState().setError(message);
    return { status: 'error', message };
  }
}

/**
 * Two-way sync between this browser's IndexedDB library and the signed-in
 * account's server copy. Safe to call often: concurrent calls share one run,
 * and unchanged uploads are skipped via a deterministic fingerprint.
 */
export function syncAccountLibrary(options: { forcePush?: boolean } = {}): Promise<AccountSyncResult> {
  if (inFlight) return inFlight;
  inFlight = performSync(Boolean(options.forcePush)).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Wait for any in-flight sync to settle without starting a new one. */
export async function waitForAccountSyncIdle(): Promise<void> {
  if (!inFlight) return;
  await inFlight.catch(() => undefined);
}

async function deleteAccountLibraryResource(
  params: URLSearchParams,
  fallbackError: string,
): Promise<boolean> {
  await waitForAccountSyncIdle();
  const query = params.toString();
  const response = await fetch(`/api/account/library${query ? `?${query}` : ''}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  if (response.status === 401) {
    useAccountSyncStore.getState().setUnauthenticated();
    return false;
  }
  if (!response.ok) {
    const body = await readJsonSafe(response);
    throw new Error(errorMessageFromResponse(body, fallbackError));
  }
  const parsed = accountLibraryDeleteResponseSchema.parse(await response.json());
  useAccountSyncStore.getState().setSynced({
    syncedAt: parsed.syncedAt || Date.now(),
    counts: {
      games: parsed.library.games.length,
      analyses: parsed.library.analyses.length,
      puzzles: parsed.library.puzzles.length,
    },
  });
  return true;
}

/**
 * Delete the signed-in account's server-side library copy. Used by "Delete all
 * data" so a cleared browser is not repopulated from the account on next sync.
 */
export async function clearAccountLibrary(): Promise<boolean> {
  return deleteAccountLibraryResource(
    new URLSearchParams(),
    'Could not remove your saved library from your account.',
  );
}

/** Remove one player's data from the signed-in account's library copy. */
export async function clearAccountUserData(userKey: string): Promise<boolean> {
  return deleteAccountLibraryResource(
    new URLSearchParams({ userKey }),
    'Could not remove that player’s data from your account.',
  );
}

/** Remove one game and its derived rows from the signed-in account's library. */
export async function clearAccountGame(gameId: string): Promise<boolean> {
  return deleteAccountLibraryResource(
    new URLSearchParams({ gameId }),
    'Could not remove that game from your account.',
  );
}

/** Remove one lesson note from the signed-in account's library. */
export async function clearAccountNote(noteId: string): Promise<boolean> {
  return deleteAccountLibraryResource(
    new URLSearchParams({ noteId }),
    'Could not remove that note from your account.',
  );
}
