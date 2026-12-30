import { join } from 'node:path';
import { postgresEnabled } from '@/server/db/pool';
import { PostgresAccountLibraryStore } from './postgres-store';
import { JsonAccountLibraryStore } from './store';

let storeSingleton: JsonAccountLibraryStore | PostgresAccountLibraryStore | null = null;

function dataDir(): string {
  return process.env.EP_DATA_DIR || join(process.cwd(), '.data');
}

export function resolveAccountLibraryDataFile(): string {
  return process.env.EP_LIBRARY_DATA_FILE || join(dataDir(), 'libraries.json');
}

export function getAccountLibraryStore(): JsonAccountLibraryStore | PostgresAccountLibraryStore {
  if (storeSingleton) return storeSingleton;
  if (postgresEnabled()) {
    storeSingleton = new PostgresAccountLibraryStore();
  } else {
    storeSingleton = new JsonAccountLibraryStore({ dataFile: resolveAccountLibraryDataFile() });
  }
  return storeSingleton;
}

/** Test helper: drop the singleton so a fresh data file/config is used. */
export function resetAccountLibraryStoreForTests(): void {
  storeSingleton = null;
}
