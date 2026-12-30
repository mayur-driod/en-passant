import { join } from 'node:path';
import { JsonAccountLibraryStore } from './store';

let storeSingleton: JsonAccountLibraryStore | null = null;

function dataDir(): string {
  return process.env.EP_DATA_DIR || join(process.cwd(), '.data');
}

export function resolveAccountLibraryDataFile(): string {
  return process.env.EP_LIBRARY_DATA_FILE || join(dataDir(), 'libraries.json');
}

export function getAccountLibraryStore(): JsonAccountLibraryStore {
  if (storeSingleton) return storeSingleton;
  storeSingleton = new JsonAccountLibraryStore({ dataFile: resolveAccountLibraryDataFile() });
  return storeSingleton;
}

/** Test helper: drop the singleton so a fresh data file/config is used. */
export function resetAccountLibraryStoreForTests(): void {
  storeSingleton = null;
}
