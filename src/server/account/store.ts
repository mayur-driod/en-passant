import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  accountLibraryMutationSchema,
  accountLibrarySnapshotSchema,
  emptyAccountLibrary,
  mergeAccountLibraries,
  type AccountLibrarySnapshot,
} from '@/lib/account/library';

interface LibraryEntry {
  library: AccountLibrarySnapshot;
  syncedAt: number;
}

interface LibraryState {
  schemaVersion: 1;
  libraries: Record<string, LibraryEntry>;
}

function emptyState(): LibraryState {
  return { schemaVersion: 1, libraries: {} };
}

function isValidLibraryEntry(value: unknown): value is LibraryEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as { library?: unknown; syncedAt?: unknown };
  return typeof entry.syncedAt === 'number' && accountLibrarySnapshotSchema.safeParse(entry.library).success;
}

/**
 * File-backed per-account library store. Uses the same atomic rename pattern
 * as the auth and room stores so a crash cannot leave a half-written JSON file.
 * Production multi-instance deployments need shared durable storage instead.
 */
export class JsonAccountLibraryStore {
  private readonly dataFile: string | null;
  private readonly now: () => number;
  private state: LibraryState;

  constructor(options: { dataFile?: string | null; now?: () => number } = {}) {
    this.dataFile = options.dataFile ?? null;
    this.now = options.now ?? (() => Date.now());
    this.state = this.load();
  }

  private load(): LibraryState {
    if (!this.dataFile || !existsSync(/*turbopackIgnore: true*/ this.dataFile)) return emptyState();
    try {
      const parsed = JSON.parse(readFileSync(this.dataFile, 'utf8')) as Partial<LibraryState>;
      const libraries: Record<string, LibraryEntry> = {};
      if (parsed.libraries && typeof parsed.libraries === 'object') {
        for (const [userId, entry] of Object.entries(parsed.libraries)) {
          if (isValidLibraryEntry(entry)) libraries[userId] = entry;
        }
      }
      return { schemaVersion: 1, libraries };
    } catch {
      return emptyState();
    }
  }

  private save(): void {
    if (!this.dataFile) return;
    const dir = dirname(this.dataFile);
    if (!existsSync(/*turbopackIgnore: true*/ dir)) {
      mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
    }
    const tmp = `${this.dataFile}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, this.dataFile);
  }

  get(userId: string): LibraryEntry {
    const entry = this.state.libraries[userId];
    if (!entry) return { library: emptyAccountLibrary(), syncedAt: 0 };
    return entry;
  }

  /** Merge a validated client snapshot into the stored account library. */
  merge(userId: string, raw: unknown): LibraryEntry {
    const parsed = accountLibraryMutationSchema.parse(raw);
    const existing = this.get(userId);
    const merged = mergeAccountLibraries(existing.library, parsed.library);
    const entry: LibraryEntry = { library: merged, syncedAt: this.now() };
    this.state.libraries[userId] = entry;
    this.save();
    return entry;
  }

  /** Remove the cloud copy for one account (used when deleting an account). */
  delete(userId: string): boolean {
    if (!(userId in this.state.libraries)) return false;
    delete this.state.libraries[userId];
    this.save();
    return true;
  }

  /**
   * Remove a single game and every row derived from it (analysis, puzzles,
   * notes and replay attempts). Returns whether anything changed.
   */
  removeGame(userId: string, gameId: string): { deleted: boolean; entry: LibraryEntry } {
    const existing = this.get(userId);
    if (!(userId in this.state.libraries)) return { deleted: false, entry: existing };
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
    const changed = JSON.stringify(next) !== JSON.stringify(library);
    if (!changed) return { deleted: false, entry: existing };
    const entry: LibraryEntry = { library: next, syncedAt: this.now() };
    this.state.libraries[userId] = entry;
    this.save();
    return { deleted: true, entry };
  }

  /** Remove one private lesson note. */
  removeNote(userId: string, noteId: string): { deleted: boolean; entry: LibraryEntry } {
    const existing = this.get(userId);
    if (!(userId in this.state.libraries)) return { deleted: false, entry: existing };
    const notes = existing.library.notes.filter((note) => note.id !== noteId);
    if (notes.length === existing.library.notes.length) return { deleted: false, entry: existing };
    const entry: LibraryEntry = {
      library: { ...existing.library, notes },
      syncedAt: this.now(),
    };
    this.state.libraries[userId] = entry;
    this.save();
    return { deleted: true, entry };
  }

  /** Remove every row belonging to one Chess.com/player profile key. */
  removeUserData(userId: string, userKey: string): { deleted: boolean; entry: LibraryEntry } {
    const existing = this.get(userId);
    if (!(userId in this.state.libraries)) return { deleted: false, entry: existing };
    const library = existing.library;
    const removedGameIds = new Set(library.games.filter((game) => game.userKey === userKey).map((game) => game.id));
    const next: AccountLibrarySnapshot = {
      ...library,
      games: library.games.filter((game) => game.userKey !== userKey),
      analyses: library.analyses.filter((analysis) => !removedGameIds.has(analysis.gameId)),
      puzzles: library.puzzles.filter((puzzle) => puzzle.userKey !== userKey),
      profiles: library.profiles.filter((profile) => profile.userKey !== userKey),
      notes: library.notes.filter((note) => note.userKey !== userKey),
      replayAttempts: library.replayAttempts.filter((attempt) => attempt.userKey !== userKey),
      weeklyGoals: library.weeklyGoals.filter((goal) => goal.userKey !== userKey),
    };
    const changed = JSON.stringify(next) !== JSON.stringify(library);
    if (!changed) return { deleted: false, entry: existing };
    const entry: LibraryEntry = { library: next, syncedAt: this.now() };
    this.state.libraries[userId] = entry;
    this.save();
    return { deleted: true, entry };
  }

  serializedSnapshot(): string {
    return JSON.stringify(this.state);
  }
}

export function createAccountLibraryStore(
  options: { dataFile?: string | null; now?: () => number } = {},
): JsonAccountLibraryStore {
  return new JsonAccountLibraryStore(options);
}
