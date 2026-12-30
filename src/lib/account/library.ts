import { z } from 'zod';
import type {
  Analysis,
  Finding,
  LessonNote,
  MoveReview,
  PositionEval,
  ProfileRecord,
  Puzzle,
  ReplayAttempt,
  Score,
  StoredGame,
  WeeklyGoalRecord,
} from '@/lib/types';

/**
 * Account library: the optional cloud copy of a signed-in player's games and
 * analysis data. Everything entering or leaving the browser is validated with
 * these schemas; settings stay device-local.
 */

export const ACCOUNT_LIBRARY_LIMITS = {
  games: 10_000,
  analyses: 10_000,
  puzzles: 50_000,
  profiles: 1_000,
  notes: 50_000,
  replayAttempts: 50_000,
  weeklyGoals: 5_000,
  pgnLength: 300_000,
  textLength: 10_000,
} as const;

const finiteNumber = z.number().finite();
const nonNegativeInt = z.number().int().min(0);
const shortText = z.string().max(ACCOUNT_LIBRARY_LIMITS.textLength);
const playerRefSchema = z.object({
  name: z.string().max(200),
  rating: finiteNumber.optional(),
});

export const scoreSchema: z.ZodType<Score> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('cp'), value: finiteNumber }),
  z.object({ type: z.literal('mate'), value: finiteNumber }),
]);

export const storedGameSchema: z.ZodType<StoredGame> = z.object({
  id: z.string().min(1).max(300),
  pgn: z.string().max(ACCOUNT_LIBRARY_LIMITS.pgnLength),
  white: playerRefSchema,
  black: playerRefSchema,
  userColor: z.enum(['w', 'b']),
  result: z.enum(['win', 'loss', 'draw']),
  timeClass: z.enum(['bullet', 'blitz', 'rapid', 'daily', 'unknown']),
  timeControl: z.string().max(64),
  endTime: finiteNumber,
  userKey: z.string().max(120),
  opening: z.string().max(300),
  source: z.enum(['chesscom', 'pgn', 'sample', 'online']),
  url: z.string().max(2048).optional(),
  rated: z.boolean().optional(),
});

export const findingSchema: z.ZodType<Finding> = z.object({
  motif: z.enum([
    'mate',
    'backRank',
    'hangingPiece',
    'fork',
    'pin',
    'skewer',
    'discovered',
    'removedDefender',
    'trappedPiece',
    'unknown',
  ]),
  side: z.enum(['passedBy', 'leftBehind', 'caughtIt']),
  squares: z.array(z.string().max(8)).max(64),
  pieces: z.array(z.string().max(16)).max(32),
  proof: z.array(z.string().max(16)).max(128),
});

export const moveReviewSchema: z.ZodType<MoveReview> = z.object({
  ply: nonNegativeInt,
  color: z.enum(['w', 'b']),
  uci: z.string().max(16),
  san: z.string().max(32),
  winBefore: finiteNumber,
  winAfter: finiteNumber,
  loss: finiteNumber,
  badge: z.enum([
    'book',
    'brilliant',
    'great',
    'best',
    'good',
    'inaccuracy',
    'mistake',
    'blunder',
    'missedWin',
  ]),
  findings: z.array(findingSchema).max(32),
  clockSeconds: finiteNumber.optional(),
  spentSeconds: finiteNumber.optional(),
});

const evalLineSchema = z.object({
  score: scoreSchema,
  pv: z.array(z.string().max(16)).max(128),
});

export const positionEvalSchema: z.ZodType<PositionEval> = z.object({
  ply: nonNegativeInt,
  fen: z.string().max(200),
  lines: z.array(evalLineSchema).max(8),
  nodes: nonNegativeInt,
  deep: z.boolean().optional(),
  legalMoves: nonNegativeInt.optional(),
});

export const analysisSchema: z.ZodType<Analysis> = z.object({
  gameId: z.string().min(1).max(300),
  version: nonNegativeInt,
  status: z.enum(['partial', 'complete']),
  positions: z.array(positionEvalSchema).max(2_000),
  moves: z.array(moveReviewSchema).max(2_000),
  accuracy: z.object({ w: finiteNumber, b: finiteNumber }),
  keyMoments: z.array(nonNegativeInt).max(1_000),
  pass: z.enum(['quick', 'deep']).optional(),
  deepPlies: z.array(nonNegativeInt).max(2_000).optional(),
  deepTargets: z.array(nonNegativeInt).max(2_000).optional(),
  createdAt: finiteNumber.optional(),
  updatedAt: finiteNumber.optional(),
  completedAt: finiteNumber.optional(),
});

export const puzzleSchema: z.ZodType<Puzzle> = z.object({
  id: z.string().min(1).max(300),
  userKey: z.string().max(120),
  gameId: z.string().max(300),
  ply: nonNegativeInt,
  fen: z.string().max(200),
  userColor: z.enum(['w', 'b']),
  solutionUci: z.string().max(16),
  solutionSan: z.string().max(32),
  playedUci: z.string().max(16),
  playedSan: z.string().max(32),
  loss: finiteNumber,
  side: z.enum(['passedBy', 'leftBehind']),
  motif: z.enum([
    'mate',
    'backRank',
    'hangingPiece',
    'fork',
    'pin',
    'skewer',
    'discovered',
    'removedDefender',
    'trappedPiece',
    'unknown',
  ]),
  proof: z.array(z.string().max(16)).max(128),
  proofFen: z.string().max(200),
  squares: z.array(z.string().max(8)).max(64),
  pieces: z.array(z.string().max(16)).max(32),
  lesson: z.object({
    what: z.string().max(2_000),
    why: z.string().max(2_000),
    fix: z.string().max(2_000),
  }),
  box: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  dueAt: finiteNumber,
  createdAt: finiteNumber,
  updatedAt: finiteNumber,
  attempts: nonNegativeInt,
  correctCount: nonNegativeInt,
  lastResult: z.enum(['correct', 'wrong', 'revealed']).optional(),
  lastAttemptAt: finiteNumber.optional(),
  confidence: z.enum(['knew', 'guessed', 'learned']).optional(),
});

export const profileSchema: z.ZodType<ProfileRecord> = z.object({
  userKey: z.string().min(1).max(120),
  username: z.string().max(120),
  displayName: z.string().max(200).optional(),
  avatar: z.string().max(2048).optional(),
  url: z.string().max(2048).optional(),
  ratings: z
    .object({
      bullet: finiteNumber.optional(),
      blitz: finiteNumber.optional(),
      rapid: finiteNumber.optional(),
      daily: finiteNumber.optional(),
    })
    .optional(),
  fetchedAt: finiteNumber,
});

export const lessonNoteSchema: z.ZodType<LessonNote> = z.object({
  id: z.string().min(1).max(300),
  userKey: z.string().max(120),
  gameId: z.string().max(300),
  ply: nonNegativeInt,
  fen: z.string().max(200),
  text: z.string().max(ACCOUNT_LIBRARY_LIMITS.textLength),
  createdAt: finiteNumber,
  updatedAt: finiteNumber,
});

export const replayAttemptSchema: z.ZodType<ReplayAttempt> = z.object({
  id: z.string().min(1).max(300),
  userKey: z.string().max(120),
  sourceGameId: z.string().max(300),
  sourcePly: nonNegativeInt,
  initialFen: z.string().max(200),
  userColor: z.enum(['w', 'b']),
  bestLine: z.array(z.string().max(16)).max(256),
  status: z.enum(['in_progress', 'won', 'lost', 'abandoned']),
  moves: z.array(z.string().max(16)).max(512),
  elapsedMs: nonNegativeInt,
  analysisVersion: nonNegativeInt,
  startedAt: finiteNumber,
  updatedAt: finiteNumber,
  completedAt: finiteNumber.optional(),
  takeaway: shortText.optional(),
});

export const weeklyGoalSchema: z.ZodType<WeeklyGoalRecord> = z.object({
  id: z.string().min(1).max(300),
  userKey: z.string().max(120),
  motif: z.string().max(64),
  title: z.string().max(300),
  evidenceWindow: z.object({
    analysedGames: nonNegativeInt,
    cases: nonNegativeInt,
    affectedGames: nonNegativeInt,
  }),
  targetGames: nonNegativeInt,
  completedGameIds: z.array(z.string().max(300)).max(1_000),
  failedGameIds: z.array(z.string().max(300)).max(1_000),
  weekStart: finiteNumber,
  weekEnd: finiteNumber,
  baselineCleanGames: nonNegativeInt,
  baselineWindowGames: nonNegativeInt,
  status: z.enum(['active', 'completed', 'dismissed', 'expired']),
  createdAt: finiteNumber,
  updatedAt: finiteNumber,
  version: nonNegativeInt,
});

export const accountLibrarySnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  games: z.array(storedGameSchema).max(ACCOUNT_LIBRARY_LIMITS.games),
  analyses: z.array(analysisSchema).max(ACCOUNT_LIBRARY_LIMITS.analyses),
  puzzles: z.array(puzzleSchema).max(ACCOUNT_LIBRARY_LIMITS.puzzles),
  profiles: z.array(profileSchema).max(ACCOUNT_LIBRARY_LIMITS.profiles),
  notes: z.array(lessonNoteSchema).max(ACCOUNT_LIBRARY_LIMITS.notes),
  replayAttempts: z.array(replayAttemptSchema).max(ACCOUNT_LIBRARY_LIMITS.replayAttempts),
  weeklyGoals: z.array(weeklyGoalSchema).max(ACCOUNT_LIBRARY_LIMITS.weeklyGoals),
});

export type AccountLibrarySnapshot = z.infer<typeof accountLibrarySnapshotSchema>;

export function emptyAccountLibrary(): AccountLibrarySnapshot {
  return {
    schemaVersion: 1,
    games: [],
    analyses: [],
    puzzles: [],
    profiles: [],
    notes: [],
    replayAttempts: [],
    weeklyGoals: [],
  };
}

function byStringKey<T>(items: T[], keyOf: (item: T) => string): T[] {
  return [...items].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
}

function mergeByKey<T>(
  first: T[],
  second: T[],
  keyOf: (item: T) => string,
  prefer: (existing: T, incoming: T) => T,
): T[] {
  const map = new Map<string, T>();
  for (const item of first) map.set(keyOf(item), item);
  for (const item of second) {
    const key = keyOf(item);
    const existing = map.get(key);
    map.set(key, existing ? prefer(existing, item) : item);
  }
  return byStringKey([...map.values()], keyOf);
}

function analysisTimestamp(analysis: Analysis): number {
  return analysis.updatedAt ?? analysis.completedAt ?? analysis.createdAt ?? 0;
}

function preferAnalysis(existing: Analysis, incoming: Analysis): Analysis {
  // Never replace a complete analysis with a partial one just because it is newer.
  if (existing.status !== incoming.status) {
    return incoming.status === 'complete' ? incoming : existing;
  }
  if (existing.version !== incoming.version) {
    return incoming.version > existing.version ? incoming : existing;
  }
  if (analysisTimestamp(incoming) !== analysisTimestamp(existing)) {
    return analysisTimestamp(incoming) > analysisTimestamp(existing) ? incoming : existing;
  }
  return incoming;
}

function normalizeLibrary(snapshot: AccountLibrarySnapshot): AccountLibrarySnapshot {
  return {
    schemaVersion: 1,
    games: [...snapshot.games].sort(
      (a, b) => b.endTime - a.endTime || a.id.localeCompare(b.id),
    ),
    analyses: byStringKey(snapshot.analyses, (item) => item.gameId),
    puzzles: byStringKey(snapshot.puzzles, (item) => item.id),
    profiles: byStringKey(snapshot.profiles, (item) => item.userKey),
    notes: byStringKey(snapshot.notes, (item) => item.id),
    replayAttempts: byStringKey(snapshot.replayAttempts, (item) => item.id),
    weeklyGoals: byStringKey(snapshot.weeklyGoals, (item) => item.id),
  };
}

/**
 * Deterministic union of two account libraries. Games are immutable once
 * synced; analyses prefer complete results and then the newest timestamp;
 * mutable records use their `updatedAt`/`fetchedAt` clock.
 */
export function mergeAccountLibraries(
  first: AccountLibrarySnapshot,
  second: AccountLibrarySnapshot,
): AccountLibrarySnapshot {
  return normalizeLibrary({
    schemaVersion: 1,
    games: mergeByKey(first.games, second.games, (game) => game.id, (existing, incoming) =>
      incoming.endTime >= existing.endTime ? incoming : existing,
    ),
    analyses: mergeByKey(first.analyses, second.analyses, (analysis) => analysis.gameId, preferAnalysis),
    puzzles: mergeByKey(first.puzzles, second.puzzles, (puzzle) => puzzle.id, (existing, incoming) =>
      incoming.updatedAt >= existing.updatedAt ? incoming : existing,
    ),
    profiles: mergeByKey(first.profiles, second.profiles, (profile) => profile.userKey, (existing, incoming) =>
      incoming.fetchedAt >= existing.fetchedAt ? incoming : existing,
    ),
    notes: mergeByKey(first.notes, second.notes, (note) => note.id, (existing, incoming) =>
      incoming.updatedAt >= existing.updatedAt ? incoming : existing,
    ),
    replayAttempts: mergeByKey(
      first.replayAttempts,
      second.replayAttempts,
      (attempt) => attempt.id,
      (existing, incoming) => (incoming.updatedAt >= existing.updatedAt ? incoming : existing),
    ),
    weeklyGoals: mergeByKey(first.weeklyGoals, second.weeklyGoals, (goal) => goal.id, (existing, incoming) =>
      incoming.updatedAt >= existing.updatedAt ? incoming : existing,
    ),
  });
}

/** Sort and normalise a validated snapshot for deterministic comparison. */
export function normalizeAccountLibrary(snapshot: AccountLibrarySnapshot): AccountLibrarySnapshot {
  return normalizeLibrary(snapshot);
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) result[key] = canonicalize(entry);
    }
    return result;
  }
  return value;
}

/** Stable fingerprint used to skip unchanged uploads and detect remote changes. */
export function libraryFingerprint(snapshot: AccountLibrarySnapshot): string {
  return JSON.stringify(canonicalize(normalizeLibrary(snapshot)));
}

export function isSameAccountLibrary(
  first: AccountLibrarySnapshot,
  second: AccountLibrarySnapshot,
): boolean {
  return libraryFingerprint(first) === libraryFingerprint(second);
}

export const accountLibraryResponseSchema = z.object({
  library: accountLibrarySnapshotSchema,
  syncedAt: finiteNumber,
});

export type AccountLibraryResponse = z.infer<typeof accountLibraryResponseSchema>;

export const accountLibraryMutationSchema = z.object({
  library: accountLibrarySnapshotSchema,
});

export type AccountLibraryMutation = z.infer<typeof accountLibraryMutationSchema>;

export const accountLibraryDeleteResponseSchema = z.object({
  ok: z.literal(true),
  deleted: z.boolean(),
  library: accountLibrarySnapshotSchema,
  syncedAt: finiteNumber,
});

export type AccountLibraryDeleteResponse = z.infer<typeof accountLibraryDeleteResponseSchema>;
