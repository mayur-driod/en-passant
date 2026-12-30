import { describe, expect, it } from 'vitest';
import { applyConfidenceReflection, rankPracticeQueue } from './adaptive';
import { duePuzzles, intervalDaysForBox } from '@/lib/analysis/passbook';
import type { Puzzle } from '@/lib/types';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 10 * DAY;

function puzzle(id: string, partial: Partial<Puzzle> = {}): Puzzle {
  return {
    id,
    userKey: 'alice',
    gameId: 'g1',
    ply: 1,
    fen: 'start',
    userColor: 'w',
    solutionUci: 'e2e4',
    solutionSan: 'e4',
    playedUci: 'd2d4',
    playedSan: 'd4',
    loss: 20,
    side: 'passedBy',
    motif: 'fork',
    proof: [],
    proofFen: 'start',
    squares: [],
    pieces: [],
    lesson: { what: '', why: '', fix: '' },
    box: 1,
    dueAt: NOW,
    createdAt: NOW - DAY,
    updatedAt: NOW - DAY,
    attempts: 0,
    correctCount: 0,
    ...partial,
  };
}

describe('adaptive practice ordering', () => {
  it('keeps due filtering and daily limit unchanged', () => {
    const due = Array.from({ length: 12 }, (_, i) => puzzle(`p${i}`));
    expect(duePuzzles(due, NOW)).toHaveLength(10);
    expect(rankPracticeQueue(due, { now: NOW })).toHaveLength(10);
    const future = puzzle('future', { dueAt: NOW + DAY });
    expect(rankPracticeQueue([future], { now: NOW })).toEqual([]);
  });

  it('prioritises overdue, recent failures, goal motif and lower boxes without touching intervals', () => {
    const items = [
      puzzle('plain', { dueAt: NOW - 1000 }),
      puzzle('overdue', { dueAt: NOW - 3 * DAY }),
      puzzle('failure', { dueAt: NOW - 5000, lastResult: 'wrong', lastAttemptAt: NOW - DAY }),
      puzzle('goal', { dueAt: NOW - 2000, motif: 'hangingPiece' }),
    ];
    const ranked = rankPracticeQueue(items, { now: NOW, goalMotif: 'hangingPiece' });
    expect(ranked[0].puzzle.id).toBe('overdue');
    expect(ranked[0].reasons).toContain('overdue');
    expect(ranked[1].puzzle.id).toBe('goal');
    expect(ranked[1].reasons).toContain('goal-motif');
    expect(ranked.find((item) => item.puzzle.id === 'failure')?.reasons).toContain('recent-failure');
    // V1 intervals are untouched.
    expect(intervalDaysForBox(1)).toBe(1);
    expect(intervalDaysForBox(5)).toBe(35);
    expect(items.map((item) => item.box)).toEqual([1, 1, 1, 1]);
  });

  it('does not boost stale failures and keeps ties in V1 order', () => {
    const stale = puzzle('stale', { lastResult: 'wrong', lastAttemptAt: NOW - 30 * DAY });
    const fresh = puzzle('fresh', { lastResult: 'wrong', lastAttemptAt: NOW - DAY });
    const tieA = puzzle('a', { dueAt: NOW - 1000 });
    const tieB = puzzle('b', { dueAt: NOW - 1000 });
    const ranked = rankPracticeQueue([stale, tieA, fresh, tieB], { now: NOW });
    expect(ranked[0].puzzle.id).toBe('fresh');
    expect(ranked.find((item) => item.puzzle.id === 'stale')?.reasons).not.toContain('recent-failure');
    expect(ranked.slice(1).map((item) => item.puzzle.id)).toEqual(['a', 'b', 'stale'].sort((x, y) => {
      const px = [stale, tieA, tieB].find((p) => p.id === x)!;
      const py = [stale, tieA, tieB].find((p) => p.id === y)!;
      return px.dueAt - py.dueAt || px.createdAt - py.createdAt || px.id.localeCompare(py.id);
    }));
  });
});

describe('confidence reflection', () => {
  it('stores confidence separately without changing box or due date', () => {
    const original = puzzle('p1', { box: 3, dueAt: NOW + 7 * DAY });
    const reflected = applyConfidenceReflection(original, 'guessed');
    expect(reflected.confidence).toBe('guessed');
    expect(reflected.box).toBe(original.box);
    expect(reflected.dueAt).toBe(original.dueAt);
    expect(reflected.lastResult).toBeUndefined();
  });
});
