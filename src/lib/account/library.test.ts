import { describe, expect, it } from 'vitest';
import {
  accountLibraryMutationSchema,
  accountLibrarySnapshotSchema,
  emptyAccountLibrary,
  isSameAccountLibrary,
  libraryFingerprint,
  mergeAccountLibraries,
  normalizeAccountLibrary,
  type AccountLibrarySnapshot,
} from './library';
import type {
  Analysis,
  LessonNote,
  ProfileRecord,
  Puzzle,
  ReplayAttempt,
  StoredGame,
  WeeklyGoalRecord,
} from '@/lib/types';

function game(id: string, endTime: number, userKey = 'alice'): StoredGame {
  return {
    id,
    pgn: `[Event "Test"]\n\n1. e4 e5 *`,
    white: { name: 'Alice', rating: 1200 },
    black: { name: 'Bob' },
    userColor: 'w',
    result: 'win',
    timeClass: 'blitz',
    timeControl: '300',
    endTime,
    userKey,
    opening: 'King’s Pawn',
    source: 'chesscom',
  };
}

function analysis(gameId: string, overrides: Partial<Analysis> = {}): Analysis {
  return {
    gameId,
    version: 1,
    status: 'complete',
    positions: [],
    moves: [],
    accuracy: { w: 80, b: 70 },
    keyMoments: [],
    ...overrides,
  };
}

function puzzle(id: string, updatedAt = 1, userKey = 'alice'): Puzzle {
  return {
    id,
    userKey,
    gameId: 'g1',
    ply: 2,
    fen: 'start',
    userColor: 'w',
    solutionUci: 'e2e4',
    solutionSan: 'e4',
    playedUci: 'd2d4',
    playedSan: 'd4',
    loss: 20,
    side: 'passedBy',
    motif: 'fork',
    proof: ['e2e4'],
    proofFen: 'start',
    squares: ['e4'],
    pieces: ['Qd1'],
    lesson: { what: 'what', why: 'why', fix: 'fix' },
    box: 1,
    dueAt: 10,
    createdAt: 1,
    updatedAt,
    attempts: 0,
    correctCount: 0,
  };
}

function note(id: string, updatedAt = 1): LessonNote {
  return {
    id,
    userKey: 'alice',
    gameId: 'g1',
    ply: 1,
    fen: 'start',
    text: 'remember',
    createdAt: 1,
    updatedAt,
  };
}

function profile(userKey: string, fetchedAt = 1): ProfileRecord {
  return {
    userKey,
    username: userKey,
    displayName: 'Alice',
    ratings: { blitz: 1200 },
    fetchedAt,
  };
}

function replay(id: string, updatedAt = 1): ReplayAttempt {
  return {
    id,
    userKey: 'alice',
    sourceGameId: 'g1',
    sourcePly: 2,
    initialFen: 'start',
    userColor: 'w',
    bestLine: ['e2e4'],
    status: 'in_progress',
    moves: [],
    elapsedMs: 0,
    analysisVersion: 1,
    startedAt: 1,
    updatedAt,
  };
}

function goal(id: string, updatedAt = 1): WeeklyGoalRecord {
  return {
    id,
    userKey: 'alice',
    motif: 'fork',
    title: 'Spot forks',
    evidenceWindow: { analysedGames: 1, cases: 1, affectedGames: 1 },
    targetGames: 3,
    completedGameIds: [],
    failedGameIds: [],
    weekStart: 1,
    weekEnd: 2,
    baselineCleanGames: 0,
    baselineWindowGames: 0,
    status: 'active',
    createdAt: 1,
    updatedAt,
    version: 1,
  };
}

function snapshot(patch: Partial<AccountLibrarySnapshot> = {}): AccountLibrarySnapshot {
  return { ...emptyAccountLibrary(), ...patch };
}

describe('account library schemas', () => {
  it('accepts a valid snapshot and rejects malformed rows', () => {
    expect(accountLibrarySnapshotSchema.parse(snapshot({ games: [game('g1', 100)] })).games).toHaveLength(1);

    const wrongVersion = accountLibrarySnapshotSchema.safeParse({ ...emptyAccountLibrary(), schemaVersion: 2 });
    expect(wrongVersion.success).toBe(false);

    const badGame = accountLibrarySnapshotSchema.safeParse(
      snapshot({ games: [{ ...game('g1', 100), result: 'winning' as never }] }),
    );
    expect(badGame.success).toBe(false);

    const badMutation = accountLibraryMutationSchema.safeParse({ library: { schemaVersion: 1 } });
    expect(badMutation.success).toBe(false);
  });

  it('treats emptyAccountLibrary as valid', () => {
    expect(accountLibrarySnapshotSchema.parse(emptyAccountLibrary())).toEqual(emptyAccountLibrary());
  });
});

describe('mergeAccountLibraries', () => {
  it('unions libraries and keeps the newer immutable game record', () => {
    const first = snapshot({ games: [game('g1', 100), game('g2', 50)] });
    const second = snapshot({ games: [game('g1', 200, 'bob'), game('g3', 150)] });
    const merged = mergeAccountLibraries(first, second);
    expect(merged.games.map((entry) => entry.id)).toEqual(['g1', 'g3', 'g2']);
    expect(merged.games.find((entry) => entry.id === 'g1')?.endTime).toBe(200);
    expect(merged.games.find((entry) => entry.id === 'g1')?.userKey).toBe('bob');
  });

  it('never replaces a complete analysis with a newer partial one', () => {
    const complete = analysis('g1', { status: 'complete', version: 1, updatedAt: 50 });
    const partial = analysis('g1', { status: 'partial', version: 5, updatedAt: 999 });
    const merged = mergeAccountLibraries(snapshot({ analyses: [complete] }), snapshot({ analyses: [partial] }));
    expect(merged.analyses[0]?.status).toBe('complete');
    expect(merged.analyses[0]?.version).toBe(1);
  });

  it('prefers newer version and then newer timestamp for analyses', () => {
    const v1 = analysis('g1', { version: 1, updatedAt: 999 });
    const v2 = analysis('g1', { version: 2, updatedAt: 100 });
    expect(mergeAccountLibraries(snapshot({ analyses: [v1] }), snapshot({ analyses: [v2] })).analyses[0]?.version).toBe(2);

    const older = analysis('g1', { version: 2, updatedAt: 100 });
    const newer = analysis('g1', { version: 2, updatedAt: 200 });
    expect(
      mergeAccountLibraries(snapshot({ analyses: [older] }), snapshot({ analyses: [newer] })).analyses[0]?.updatedAt,
    ).toBe(200);
  });

  it('uses updatedAt/fetchedAt clocks for mutable rows', () => {
    const merged = mergeAccountLibraries(
      snapshot({
        puzzles: [puzzle('p1', 10)],
        notes: [note('n1', 10)],
        profiles: [profile('alice', 10)],
        replayAttempts: [replay('r1', 10)],
        weeklyGoals: [goal('w1', 10)],
      }),
      snapshot({
        puzzles: [puzzle('p1', 20)],
        notes: [note('n1', 5)],
        profiles: [profile('alice', 30)],
        replayAttempts: [replay('r1', 4)],
        weeklyGoals: [goal('w1', 25)],
      }),
    );
    expect(merged.puzzles[0]?.updatedAt).toBe(20);
    expect(merged.notes[0]?.updatedAt).toBe(10);
    expect(merged.profiles[0]?.fetchedAt).toBe(30);
    expect(merged.replayAttempts[0]?.updatedAt).toBe(10);
    expect(merged.weeklyGoals[0]?.updatedAt).toBe(25);
  });

  it('is deterministic, order-insensitive for distinct clocks, and fingerprintable', () => {
    const first = snapshot({
      games: [game('b', 10), game('a', 20)],
      notes: [note('n2', 1), note('n1', 2)],
    });
    const second = snapshot({ games: [game('c', 30)], puzzles: [puzzle('p1', 5)] });
    const forward = mergeAccountLibraries(first, second);
    const backward = mergeAccountLibraries(second, first);
    expect(forward).toEqual(backward);
    expect(isSameAccountLibrary(forward, backward)).toBe(true);
    expect(libraryFingerprint(forward)).toBe(libraryFingerprint(normalizeAccountLibrary(forward)));
    expect(libraryFingerprint(forward)).not.toBe(libraryFingerprint(first));

    const reordered = snapshot({ ...forward, games: [...forward.games].reverse() });
    expect(isSameAccountLibrary(forward, reordered)).toBe(true);
  });
});
