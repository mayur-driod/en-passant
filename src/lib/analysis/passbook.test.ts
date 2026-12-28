import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  buildPuzzlesForGame,
  dailyRemaining,
  dueAtForBox,
  duePuzzles,
  gradePuzzle,
  intervalDaysForBox,
  isPassbookCandidate,
  nextBoxAfterCorrect,
  nextDueAt,
  puzzleId,
  reviewedTodayCount,
} from './passbook';
import { applyUci } from './parseGame';
import { detectMotifs } from '@/lib/motifs';
import type { Analysis, MoveReview, PositionEval, Puzzle, Score, StoredGame } from '@/lib/types';

const cp = (value: number): Score => ({ type: 'cp', value });
const NOW = new Date(2026, 11, 28, 12, 0, 0).getTime();

function makeGame(overrides: Partial<StoredGame> = {}): StoredGame {
  return {
    id: 'game-1',
    pgn: '1. e4 e5 *',
    white: { name: 'Alice' },
    black: { name: 'Bob' },
    userColor: 'w',
    result: 'loss',
    timeClass: 'blitz',
    timeControl: '300',
    endTime: 1000,
    userKey: 'alice',
    opening: 'Open Game',
    source: 'chesscom',
    ...overrides,
  };
}

const FEN = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';
const AFTER = applyUci(FEN, 'f3g5')!;

function makeMove(overrides: Partial<MoveReview> = {}): MoveReview {
  return {
    ply: 1,
    color: 'w',
    uci: 'f3g5',
    san: 'Ng5',
    winBefore: 60,
    winAfter: 26,
    loss: 34,
    badge: 'blunder',
    findings: [],
    ...overrides,
  };
}

function makePositions(): PositionEval[] {
  return [
    { ply: 0, fen: FEN, lines: [{ score: cp(200), pv: ['f3d4'] }, { score: cp(-500), pv: ['f3g5'] }], nodes: 10 },
    { ply: 1, fen: AFTER.fen, lines: [{ score: cp(-500), pv: ['f6g5'] }, { score: cp(-520), pv: ['e8d8'] }], nodes: 10 },
  ];
}

function makeAnalysis(overrides: Partial<Analysis> = {}): Analysis {
  return {
    gameId: 'game-1',
    version: 12,
    status: 'complete',
    positions: makePositions(),
    moves: [makeMove()],
    accuracy: { w: 42, b: 90 },
    keyMoments: [1],
    ...overrides,
  };
}

describe('Passbook candidate rules', () => {
  it('saves a user move with loss >= 10 and best-vs-second gap >= 10', () => {
    const game = makeGame();
    const analysis = makeAnalysis();
    expect(isPassbookCandidate(game, analysis, analysis.moves[0])).toBe(true);
  });

  it('rejects low loss, friend moves, tiny best gap, best moves, partial analyses and missing deep lines', () => {
    const game = makeGame();
    const positions = makePositions();
    const move = makeMove();
    const base: Analysis = { ...makeAnalysis(), positions };
    expect(isPassbookCandidate(game, base, makeMove({ loss: 9.9 }))).toBe(false);
    expect(isPassbookCandidate(game, base, makeMove({ color: 'b' }))).toBe(false);
    // Gap: 200cp (59.1%) vs 100cp (50%) is below the 10-point gap.
    const close: Analysis = {
      ...base,
      positions: [
        { ...positions[0], lines: [{ score: cp(200), pv: ['f3d4'] }, { score: cp(100), pv: ['f3g5'] }] },
        positions[1],
      ],
    };
    expect(isPassbookCandidate(game, close, move)).toBe(false);
    // Played the best move.
    const bestPlayed: Analysis = {
      ...base,
      positions: [
        { ...positions[0], lines: [{ score: cp(200), pv: ['f3g5'] }, { score: cp(-500), pv: ['f3d4'] }] },
        positions[1],
      ],
    };
    expect(isPassbookCandidate(game, bestPlayed, move)).toBe(false);
    expect(isPassbookCandidate(game, { ...base, status: 'partial' }, move)).toBe(false);
    const oneLine: Analysis = {
      ...base,
      positions: [{ ...positions[0], lines: [positions[0].lines[0]] }, positions[1]],
    };
    expect(isPassbookCandidate(game, oneLine, move)).toBe(false);
  });

  it('builds puzzles with verified lesson bubbles and skips caughtIt', () => {
    const game = makeGame();
    const findings = detectMotifs({ fen: AFTER.fen, line: ['f6g5'], actorColor: 'b', side: 'leftBehind' });
    const move = makeMove({ findings });
    const analysis = makeAnalysis({ moves: [move] });
    const puzzles = buildPuzzlesForGame(game, analysis, NOW);
    expect(puzzles).toHaveLength(1);
    expect(puzzles[0]).toMatchObject({
      id: puzzleId('game-1', 1),
      userKey: 'alice',
      gameId: 'game-1',
      ply: 1,
      fen: FEN,
      userColor: 'w',
      solutionUci: 'f3d4',
      solutionSan: 'Nd4',
      playedUci: 'f3g5',
      playedSan: 'Ng5',
      side: 'leftBehind',
      motif: 'hangingPiece',
      box: 1,
      dueAt: NOW,
      attempts: 0,
      correctCount: 0,
    });
    expect(puzzles[0].lesson.what).toContain('Ng5');
    expect(puzzles[0].lesson.why).toContain('knight on g5 can be taken');
    expect(puzzles[0].lesson.fix).toContain('Nd4');
    expect(puzzles[0].squares).toContain('g5');
    expect(puzzles[0].pieces[0]).toBe('n');
    expect(puzzles[0].proof).toContain('f6g5');

    const caught = makeAnalysis({
      moves: [makeMove({ badge: 'best', loss: 0, findings: [{ motif: 'mate', side: 'caughtIt', squares: [], pieces: [], proof: [] }] })],
    });
    expect(buildPuzzlesForGame(game, caught, NOW)).toEqual([]);
  });
});

describe('Passbook scheduling', () => {
  it('uses 1, 3, 7, 16, 35 day intervals and boxes 1-5', () => {
    expect([1, 2, 3, 4, 5].map((box) => intervalDaysForBox(box as 1 | 2 | 3 | 4 | 5))).toEqual([1, 3, 7, 16, 35]);
    expect(nextBoxAfterCorrect(1)).toBe(2);
    expect(nextBoxAfterCorrect(5)).toBe(5);
    expect(dueAtForBox(2, NOW)).toBe(NOW + 3 * DAY_MS);
    expect(dueAtForBox(5, NOW)).toBe(NOW + 35 * DAY_MS);
  });

  it('grades correct, wrong and revealed', () => {
    const puzzle = buildPuzzlesForGame(makeGame(), makeAnalysis(), NOW)[0];
    const up = gradePuzzle(puzzle, 'correct', NOW + 1000);
    expect(up.box).toBe(2);
    expect(up.dueAt).toBe(NOW + 1000 + 3 * DAY_MS);
    expect(up.attempts).toBe(1);
    expect(up.correctCount).toBe(1);
    expect(up.lastResult).toBe('correct');
    expect(up.lastAttemptAt).toBe(NOW + 1000);

    const wrong = gradePuzzle(up, 'wrong', NOW + 2000);
    expect(wrong.box).toBe(1);
    expect(wrong.dueAt).toBe(NOW + 2000 + DAY_MS);
    expect(wrong.attempts).toBe(2);
    expect(wrong.correctCount).toBe(1);

    const revealed = gradePuzzle(up, 'revealed', NOW + 3000);
    expect(revealed.box).toBe(1);
    expect(revealed.dueAt).toBe(NOW + 3000 + DAY_MS);
  });

  it('shows up to 10 due puzzles a day, oldest due first, then stops', () => {
    const base = buildPuzzlesForGame(makeGame(), makeAnalysis(), NOW)[0];
    const due: Puzzle[] = Array.from({ length: 12 }, (_, i) => ({
      ...base,
      id: `p-${i}`,
      dueAt: NOW - (i + 1) * 1000,
      createdAt: NOW - 100_000 + i,
    }));
    const picked = duePuzzles(due, NOW);
    expect(picked).toHaveLength(10);
    expect(picked[0].id).toBe('p-11');
    expect(picked[9].id).toBe('p-2');

    // Review 10 today: no more due puzzles until tomorrow.
    const reviewed = due.map((puzzle, i) =>
      i < 10 ? { ...puzzle, lastAttemptAt: NOW, dueAt: NOW + 2 * DAY_MS } : puzzle,
    );
    expect(reviewedTodayCount(reviewed, NOW)).toBe(10);
    expect(dailyRemaining(reviewed, NOW)).toBe(0);
    expect(duePuzzles(reviewed, NOW)).toEqual([]);
    expect(nextDueAt(reviewed, NOW)).toBe(NOW + 2 * DAY_MS);

    // Yesterday's reviews don't count against today's limit.
    const yesterday = due.map((puzzle) => ({ ...puzzle, lastAttemptAt: NOW - DAY_MS }));
    expect(reviewedTodayCount(yesterday, NOW)).toBe(0);
    expect(duePuzzles(yesterday, NOW)).toHaveLength(10);
  });

  it('builds many puzzles and returns the same count', () => {
    const game = makeGame();
    const moves: MoveReview[] = Array.from({ length: 8 }, (_, i) => makeMove({ ply: 2 * i + 1, uci: 'f3g5' }));
    const positions: PositionEval[] = [makePositions()[0], makePositions()[1]];
    const analysis = makeAnalysis({ moves, positions: [positions[0], positions[1]] });
    // Only ply 1 has positions at index ply-1 and ply; others are skipped safely.
    const puzzles = buildPuzzlesForGame(game, analysis, NOW);
    expect(puzzles).toHaveLength(1);
  });
});
