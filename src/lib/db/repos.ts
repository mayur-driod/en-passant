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
import type { EnPassantDatabase } from './db';

export interface SettingsSnapshot {
  /** Version 2 adds notes, replay attempts and weekly goals. */
  version: number;
  exportedAt: number;
  settings: { key: string; value: unknown }[];
  games: StoredGame[];
  analyses: Analysis[];
  puzzles: Puzzle[];
  profiles: ProfileRecord[];
  notes: LessonNote[];
  replayAttempts: ReplayAttempt[];
  weeklyGoals: WeeklyGoalRecord[];
}

export function createRepositories(database: EnPassantDatabase) {
  return {
    db: database,

    // ── Settings ────────────────────────────────────────────────────────────
    async getSetting<T>(key: string): Promise<T | null> {
      const row = await database.settings.get(key);
      return row ? (row.value as T) : null;
    },
    async setSetting(key: string, value: unknown): Promise<void> {
      await database.settings.put({ key, value });
    },

    // ── Games ───────────────────────────────────────────────────────────────
    async putGames(games: StoredGame[]): Promise<void> {
      if (games.length === 0) return;
      await database.games.bulkPut(games);
    },
    async getGame(id: string): Promise<StoredGame | null> {
      return (await database.games.get(id)) ?? null;
    },
    async getUserGames(userKey: string): Promise<StoredGame[]> {
      const games = await database.games.where('userKey').equals(userKey).toArray();
      return games.sort((a, b) => b.endTime - a.endTime || a.id.localeCompare(b.id));
    },
    async deleteGame(id: string): Promise<void> {
      await database.transaction(
        'rw',
        [database.games, database.analyses, database.puzzles, database.notes, database.replayAttempts],
        async () => {
          await database.games.delete(id);
          await database.analyses.delete(id);
          await database.puzzles.where('gameId').equals(id).delete();
          await database.notes.where('gameId').equals(id).delete();
          await database.replayAttempts.where('sourceGameId').equals(id).delete();
        },
      );
    },

    // ── Analyses ────────────────────────────────────────────────────────────
    async getAnalysis(gameId: string): Promise<Analysis | null> {
      return (await database.analyses.get(gameId)) ?? null;
    },
    async saveAnalysis(analysis: Analysis): Promise<void> {
      await database.analyses.put(analysis);
    },
    async getAnalysesForGames(gameIds: string[]): Promise<Map<string, Analysis>> {
      const map = new Map<string, Analysis>();
      if (gameIds.length === 0) return map;
      const analyses = await database.analyses.bulkGet(gameIds);
      for (const analysis of analyses) {
        if (analysis) map.set(analysis.gameId, analysis);
      }
      return map;
    },

    // ── Archives (ETag cache) ───────────────────────────────────────────────
    async getArchive(url: string): Promise<ArchiveRecord | null> {
      return (await database.archives.get(url)) ?? null;
    },
    async putArchive(record: ArchiveRecord): Promise<void> {
      await database.archives.put(record);
    },

    // ── Profiles ────────────────────────────────────────────────────────────
    async getProfile(userKey: string): Promise<ProfileRecord | null> {
      return (await database.profiles.get(userKey)) ?? null;
    },
    async putProfile(profile: ProfileRecord): Promise<void> {
      await database.profiles.put(profile);
    },

    // ── Puzzles (Passbook) ──────────────────────────────────────────────────
    async getPuzzles(userKey?: string): Promise<Puzzle[]> {
      const puzzles = userKey
        ? await database.puzzles.where('userKey').equals(userKey).toArray()
        : await database.puzzles.toArray();
      return puzzles.sort((a, b) => a.dueAt - b.dueAt || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    },
    async getPuzzle(id: string): Promise<Puzzle | null> {
      return (await database.puzzles.get(id)) ?? null;
    },
    async savePuzzle(puzzle: Puzzle): Promise<void> {
      await database.puzzles.put(puzzle);
    },
    async savePuzzles(puzzles: Puzzle[]): Promise<void> {
      if (puzzles.length === 0) return;
      await database.puzzles.bulkPut(puzzles);
    },
    async puzzlesForGame(gameId: string): Promise<Puzzle[]> {
      return database.puzzles.where('gameId').equals(gameId).toArray();
    },

    // ── Lesson notes (V2) ───────────────────────────────────────────────────
    async getNotesForGame(gameId: string, userKey?: string): Promise<LessonNote[]> {
      const notes = userKey
        ? await database.notes.where('gameId').equals(gameId).filter((note) => note.userKey === userKey).toArray()
        : await database.notes.where('gameId').equals(gameId).toArray();
      return notes.sort((a, b) => a.ply - b.ply || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    },
    async saveNote(note: LessonNote): Promise<void> {
      await database.notes.put(note);
    },
    async deleteNote(id: string): Promise<void> {
      await database.notes.delete(id);
    },

    // ── Replay It Out attempts (V2) ─────────────────────────────────────────
    async getReplayAttempt(id: string): Promise<ReplayAttempt | null> {
      return (await database.replayAttempts.get(id)) ?? null;
    },
    async saveReplayAttempt(attempt: ReplayAttempt): Promise<void> {
      await database.replayAttempts.put(attempt);
    },
    async getReplayAttemptsForGame(gameId: string): Promise<ReplayAttempt[]> {
      const attempts = await database.replayAttempts.where('sourceGameId').equals(gameId).toArray();
      return attempts.sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id));
    },
    async getReplayAttempts(userKey?: string): Promise<ReplayAttempt[]> {
      const attempts = userKey
        ? await database.replayAttempts.where('userKey').equals(userKey).toArray()
        : await database.replayAttempts.toArray();
      return attempts.sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id));
    },

    // ── One Thing This Week (V2) ────────────────────────────────────────────
    async getWeeklyGoals(userKey: string): Promise<WeeklyGoalRecord[]> {
      const goals = await database.weeklyGoals.where('userKey').equals(userKey).toArray();
      return goals.sort((a, b) => b.weekStart - a.weekStart || b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    },
    async getWeeklyGoal(id: string): Promise<WeeklyGoalRecord | null> {
      return (await database.weeklyGoals.get(id)) ?? null;
    },
    async saveWeeklyGoal(goal: WeeklyGoalRecord): Promise<void> {
      await database.weeklyGoals.put(goal);
    },

    // ── Export / delete everything ──────────────────────────────────────────
    async exportAll(): Promise<SettingsSnapshot> {
      const [settings, games, analyses, puzzles, profiles, notes, replayAttempts, weeklyGoals] = await Promise.all([
        database.settings.toArray(),
        database.games.toArray(),
        database.analyses.toArray(),
        database.puzzles.toArray(),
        database.profiles.toArray(),
        database.notes.toArray(),
        database.replayAttempts.toArray(),
        database.weeklyGoals.toArray(),
      ]);
      return {
        version: 2,
        exportedAt: Date.now(),
        settings,
        games,
        analyses,
        puzzles,
        profiles,
        notes,
        replayAttempts,
        weeklyGoals,
      };
    },
    async deleteAll(): Promise<void> {
      await database.transaction(
        'rw',
        [
          database.games,
          database.analyses,
          database.archives,
          database.settings,
          database.puzzles,
          database.profiles,
          database.notes,
          database.replayAttempts,
          database.weeklyGoals,
        ],
        async () => {
          await Promise.all([
            database.games.clear(),
            database.analyses.clear(),
            database.archives.clear(),
            database.settings.clear(),
            database.puzzles.clear(),
            database.profiles.clear(),
            database.notes.clear(),
            database.replayAttempts.clear(),
            database.weeklyGoals.clear(),
          ]);
        },
      );
    },
    async deleteUserData(userKey: string): Promise<void> {
      const games = await database.games.where('userKey').equals(userKey).toArray();
      await database.transaction(
        'rw',
        [
          database.games,
          database.analyses,
          database.puzzles,
          database.profiles,
          database.notes,
          database.replayAttempts,
          database.weeklyGoals,
        ],
        async () => {
          await database.games.where('userKey').equals(userKey).delete();
          await database.analyses.bulkDelete(games.map((game) => game.id));
          await database.puzzles.where('userKey').equals(userKey).delete();
          await database.profiles.delete(userKey);
          await database.notes.where('userKey').equals(userKey).delete();
          await database.replayAttempts.where('userKey').equals(userKey).delete();
          await database.weeklyGoals.where('userKey').equals(userKey).delete();
        },
      );
    },
  };
}

export type Repositories = ReturnType<typeof createRepositories>;
