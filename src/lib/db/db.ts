import Dexie, { type Table } from 'dexie';
import type { Analysis, ArchiveRecord, ProfileRecord, Puzzle, StoredGame } from '@/lib/types';

export interface SettingRow {
  key: string;
  value: unknown;
}

export class EnPassantDatabase extends Dexie {
  games!: Table<StoredGame, string>;
  analyses!: Table<Analysis, string>;
  archives!: Table<ArchiveRecord, string>;
  settings!: Table<SettingRow, string>;
  puzzles!: Table<Puzzle, string>;
  profiles!: Table<ProfileRecord, string>;

  constructor(name = 'en-passant') {
    super(name);
    this.version(1).stores({
      games: 'id, userKey, endTime, timeClass, [userKey+endTime]',
      analyses: 'gameId',
      archives: 'url, fetchedAt',
      settings: 'key',
      puzzles: 'id, userKey, gameId, dueAt, box, [userKey+dueAt]',
      profiles: 'userKey',
    });
  }
}

export const db = new EnPassantDatabase();

export function createDatabase(name: string): EnPassantDatabase {
  return new EnPassantDatabase(name);
}
