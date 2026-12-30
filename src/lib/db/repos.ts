import { mergeAccountLibraries, type AccountLibrarySnapshot } from '@/lib/account/library';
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

/** Broadcast library changes so UIs refresh and optional account sync can run soon. */
function notifyLibraryChanged(source: 'local' | 'remote' = 'local'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('ep:library-changed', { detail: { source } }));
}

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
      notifyLibraryChanged();
    },
    async getGame(id: string): Promise<StoredGame | null> {
      return (await database.games.get(id)) ?? null;
    },
    async getAllGames(): Promise<StoredGame[]> {
      const games = await database.games.toArray();
      return games.sort((a, b) => b.endTime - a.endTime || a.id.localeCompare(b.id));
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
      notifyLibraryChanged();
    },

    // ── Analyses ────────────────────────────────────────────────────────────
    async getAnalysis(gameId: string): Promise<Analysis | null> {
      return (await database.analyses.get(gameId)) ?? null;
    },
    async saveAnalysis(analysis: Analysis): Promise<void> {
      await database.analyses.put(analysis);
      notifyLibraryChanged();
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
      notifyLibraryChanged();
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
      notifyLibraryChanged();
    },
    async savePuzzles(puzzles: Puzzle[]): Promise<void> {
      if (puzzles.length === 0) return;
      await database.puzzles.bulkPut(puzzles);
      notifyLibraryChanged();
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
      notifyLibraryChanged();
    },
    async deleteNote(id: string): Promise<void> {
      await database.notes.delete(id);
      notifyLibraryChanged();
    },

    // ── Replay It Out attempts (V2) ─────────────────────────────────────────
    async getReplayAttempt(id: string): Promise<ReplayAttempt | null> {
      return (await database.replayAttempts.get(id)) ?? null;
    },
    async saveReplayAttempt(attempt: ReplayAttempt): Promise<void> {
      await database.replayAttempts.put(attempt);
      notifyLibraryChanged();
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
      notifyLibraryChanged();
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
    async exportLibrary(): Promise<AccountLibrarySnapshot> {
      const [games, analyses, puzzles, profiles, notes, replayAttempts, weeklyGoals] = await Promise.all([
        database.games.toArray(),
        database.analyses.toArray(),
        database.puzzles.toArray(),
        database.profiles.toArray(),
        database.notes.toArray(),
        database.replayAttempts.toArray(),
        database.weeklyGoals.toArray(),
      ]);
      return {
        schemaVersion: 1,
        games,
        analyses,
        puzzles,
        profiles,
        notes,
        replayAttempts,
        weeklyGoals,
      };
    },
    async importLibrary(snapshot: AccountLibrarySnapshot, options: { notify?: boolean } = {}): Promise<void> {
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
          // Union with what is already local using the same deterministic rules as
          // account sync, so a background pull can never overwrite a newer local
          // analysis or note that was saved while the request was in flight.
          const existing: AccountLibrarySnapshot = {
            schemaVersion: 1,
            games: await database.games.toArray(),
            analyses: await database.analyses.toArray(),
            puzzles: await database.puzzles.toArray(),
            profiles: await database.profiles.toArray(),
            notes: await database.notes.toArray(),
            replayAttempts: await database.replayAttempts.toArray(),
            weeklyGoals: await database.weeklyGoals.toArray(),
          };
          const merged = mergeAccountLibraries(existing, snapshot);
          if (merged.games.length > 0) await database.games.bulkPut(merged.games);
          if (merged.analyses.length > 0) await database.analyses.bulkPut(merged.analyses);
          if (merged.puzzles.length > 0) await database.puzzles.bulkPut(merged.puzzles);
          if (merged.profiles.length > 0) await database.profiles.bulkPut(merged.profiles);
          if (merged.notes.length > 0) await database.notes.bulkPut(merged.notes);
          if (merged.replayAttempts.length > 0) await database.replayAttempts.bulkPut(merged.replayAttempts);
          if (merged.weeklyGoals.length > 0) await database.weeklyGoals.bulkPut(merged.weeklyGoals);
        },
      );
      if (options.notify !== false) notifyLibraryChanged('remote');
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
      notifyLibraryChanged();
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
      notifyLibraryChanged();
    },
  };
}

export type Repositories = ReturnType<typeof createRepositories>;
