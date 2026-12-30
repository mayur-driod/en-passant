import { getDbPool } from '@/server/db/pool';
import { ensureSchema } from '@/server/db/schema';
import {
  accountLibraryMutationSchema,
  emptyAccountLibrary,
  mergeAccountLibraries,
  type AccountLibrarySnapshot,
} from '@/lib/account/library';

interface LibraryEntry {
  library: AccountLibrarySnapshot;
  syncedAt: number;
}

/** PostgreSQL-backed account-library store; same interface as JSON store. */
export class PostgresAccountLibraryStore {
  private readonly now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? (() => Date.now());
  }

  private async ready() {
    const pool = getDbPool();
    await ensureSchema(pool);
    return pool;
  }

  async get(userId: string): Promise<LibraryEntry> {
    const pool = await this.ready();
    const result = await pool.query(
      'SELECT data, synced_at FROM account_libraries WHERE user_id = $1 LIMIT 1',
      [userId],
    );
    if (!result.rows[0]) return { library: emptyAccountLibrary(), syncedAt: 0 };
    return {
      library: accountLibraryMutationSchema.parse({ library: result.rows[0].data }).library,
      syncedAt: Number(result.rows[0].synced_at),
    };
  }

  async merge(userId: string, raw: unknown): Promise<LibraryEntry> {
    const parsed = accountLibraryMutationSchema.parse(raw);
    const pool = await this.ready();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [userId]);
      const existing = await client.query(
        'SELECT data FROM account_libraries WHERE user_id = $1 LIMIT 1 FOR UPDATE',
        [userId],
      );
      const first = existing.rows[0]?.data
        ? accountLibraryMutationSchema.parse({ library: existing.rows[0].data }).library
        : emptyAccountLibrary();
      const merged = mergeAccountLibraries(first, parsed.library);
      const syncedAt = this.now();
      await client.query(
        `INSERT INTO account_libraries (user_id, data, synced_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE
         SET data = EXCLUDED.data, synced_at = EXCLUDED.synced_at, updated_at = now()`,
        [userId, JSON.stringify(merged), syncedAt],
      );
      await client.query('COMMIT');
      return { library: merged, syncedAt };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async delete(userId: string): Promise<boolean> {
    const pool = await this.ready();
    const result = await pool.query('DELETE FROM account_libraries WHERE user_id = $1', [userId]);
    return Boolean(result.rowCount);
  }

  async removeGame(userId: string, gameId: string): Promise<{ deleted: boolean; entry: LibraryEntry }> {
    const existing = await this.get(userId);
    const library = existing.library;
    const next: AccountLibrarySnapshot = {
      ...library,
      games: library.games.filter((game) => game.id !== gameId),
      analyses: library.analyses.filter((analysis) => analysis.gameId !== gameId),
      puzzles: library.puzzles.filter((puzzle) => puzzle.gameId !== gameId),
      notes: library.notes.filter((note) => note.gameId !== gameId),
      replayAttempts: library.replayAttempts.filter((attempt) => attempt.sourceGameId !== gameId),
      weeklyGoals: library.weeklyGoals.map((goal) => ({
        ...goal,
        completedGameIds: goal.completedGameIds.filter((id) => id !== gameId),
        failedGameIds: goal.failedGameIds.filter((id) => id !== gameId),
      })),
    };
    if (JSON.stringify(next) === JSON.stringify(library)) return { deleted: false, entry: existing };
    // Set the exact row (not union-merge) so the deleted game stays deleted.
    const pool = await this.ready();
    const syncedAt = this.now();
    await pool.query(
      'UPDATE account_libraries SET data = $1, synced_at = $2 WHERE user_id = $3',
      [JSON.stringify(next), syncedAt, userId],
    );
    return { deleted: true, entry: { library: next, syncedAt } };
  }

  async removeNote(userId: string, noteId: string): Promise<{ deleted: boolean; entry: LibraryEntry }> {
    const existing = await this.get(userId);
    const notes = existing.library.notes.filter((note) => note.id !== noteId);
    if (notes.length === existing.library.notes.length) return { deleted: false, entry: existing };
    const next = { ...existing.library, notes };
    const pool = await this.ready();
    const syncedAt = this.now();
    await pool.query('UPDATE account_libraries SET data = $1, synced_at = $2 WHERE user_id = $3', [JSON.stringify(next), syncedAt, userId]);
    return { deleted: true, entry: { library: next, syncedAt } };
  }

  async removeUserData(userId: string, userKey: string): Promise<{ deleted: boolean; entry: LibraryEntry }> {
    const existing = await this.get(userId);
    const library = existing.library;
    const gameIds = new Set(library.games.filter((game) => game.userKey === userKey).map((game) => game.id));
    const next: AccountLibrarySnapshot = {
      ...library,
      games: library.games.filter((game) => game.userKey !== userKey),
      analyses: library.analyses.filter((analysis) => !gameIds.has(analysis.gameId)),
      puzzles: library.puzzles.filter((puzzle) => puzzle.userKey !== userKey),
      profiles: library.profiles.filter((profile) => profile.userKey !== userKey),
      notes: library.notes.filter((note) => note.userKey !== userKey),
      replayAttempts: library.replayAttempts.filter((attempt) => attempt.userKey !== userKey),
      weeklyGoals: library.weeklyGoals.filter((goal) => goal.userKey !== userKey),
    };
    if (JSON.stringify(next) === JSON.stringify(library)) return { deleted: false, entry: existing };
    const pool = await this.ready();
    const syncedAt = this.now();
    await pool.query('UPDATE account_libraries SET data = $1, synced_at = $2 WHERE user_id = $3', [JSON.stringify(next), syncedAt, userId]);
    return { deleted: true, entry: { library: next, syncedAt } };
  }
}
