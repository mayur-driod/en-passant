import Dexie, { type Table } from 'dexie';
import type {
  Analysis,
  ArchiveRecord,
  LessonNote,
  ProfileRecord,
  Puzzle,
  ReplayAttempt,
  StoredGame,
  WeeklyGoalRecord,
} from '@/lib/types';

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
  notes!: Table<LessonNote, string>;
  replayAttempts!: Table<ReplayAttempt, string>;
  weeklyGoals!: Table<WeeklyGoalRecord, string>;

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
    // V2 additive stores. Existing games, analyses, puzzles and settings are kept as-is.
    this.version(2)
      .stores({
        games: 'id, userKey, endTime, timeClass, [userKey+endTime]',
        analyses: 'gameId',
        archives: 'url, fetchedAt',
        settings: 'key',
        puzzles: 'id, userKey, gameId, dueAt, box, [userKey+dueAt]',
        profiles: 'userKey',
        notes: 'id, gameId, userKey, ply, [userKey+gameId]',
        replayAttempts: 'id, userKey, sourceGameId, sourcePly, status, [sourceGameId+sourcePly]',
        weeklyGoals: 'id, userKey, status, weekStart',
      })
      .upgrade(async () => {
        // New stores start empty; existing V1 rows are preserved by Dexie.
      });
  }
}

export const db = new EnPassantDatabase();

export function createDatabase(name: string): EnPassantDatabase {
  return new EnPassantDatabase(name);
}
