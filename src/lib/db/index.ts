import { db } from './db';
import { createRepositories } from './repos';

export { db, createDatabase, EnPassantDatabase } from './db';
export { createRepositories } from './repos';
export type { Repositories, SettingsSnapshot } from './repos';

/** Shared browser repositories backed by IndexedDB. */
export const repos = createRepositories(db);
