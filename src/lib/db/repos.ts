import type { Analysis, ArchiveRecord, ProfileRecord, Puzzle, StoredGame } from '@/lib/types';
import type { EnPassantDatabase } from './db';

export interface SettingsSnapshot {
  version: number;
  exportedAt: number;
  settings: { key: string; value: unknown }[];
  games: StoredGame[];
  analyses: Analysis[];
  puzzles: Puzzle[];
  profiles: ProfileRecord[];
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
      await database.transaction('rw', database.games, database.analyses, database.puzzles, async () => {
        await database.games.delete(id);
        await database.analyses.delete(id);
        await database.puzzles.where('gameId').equals(id).delete();
      });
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

    // ── Export / delete everything ──────────────────────────────────────────
    async exportAll(): Promise<SettingsSnapshot> {
      const [settings, games, analyses, puzzles, profiles] = await Promise.all([
        database.settings.toArray(),
        database.games.toArray(),
        database.analyses.toArray(),
        database.puzzles.toArray(),
        database.profiles.toArray(),
      ]);
      return { version: 1, exportedAt: Date.now(), settings, games, analyses, puzzles, profiles };
    },
    async deleteAll(): Promise<void> {
      await database.transaction(
        'rw',
        [database.games, database.analyses, database.archives, database.settings, database.puzzles, database.profiles],
        async () => {
          await Promise.all([
            database.games.clear(),
            database.analyses.clear(),
            database.archives.clear(),
            database.settings.clear(),
            database.puzzles.clear(),
            database.profiles.clear(),
          ]);
        },
      );
    },
    async deleteUserData(userKey: string): Promise<void> {
      const games = await database.games.where('userKey').equals(userKey).toArray();
      await database.transaction('rw', database.games, database.analyses, database.puzzles, database.profiles, async () => {
        await database.games.where('userKey').equals(userKey).delete();
        await database.analyses.bulkDelete(games.map((game) => game.id));
        await database.puzzles.where('userKey').equals(userKey).delete();
        await database.profiles.delete(userKey);
      });
    },
  };
}

export type Repositories = ReturnType<typeof createRepositories>;
