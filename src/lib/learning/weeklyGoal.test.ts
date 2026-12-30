import { describe, expect, it } from 'vitest';
import type { Analysis, Finding, MoveReview, StoredGame, WeeklyGoalRecord } from '@/lib/types';
import {
  dismissWeeklyGoal,
  generateWeeklyGoal,
  summarizeWeeklyGoal,
  updateWeeklyGoal,
  weekEndFor,
  weekStartFor,
} from './weeklyGoal';
import type { AnalysedEntry } from '@/lib/analysis/insights';

function game(id: string, endTime: number, userColor: 'w' | 'b' = 'w'): StoredGame {
  return {
    id,
    pgn: '1. e4 *',
    white: { name: 'Alice' },
    black: { name: 'Bob' },
    userColor,
    result: 'loss',
    timeClass: 'blitz',
    timeControl: '300',
    endTime,
    userKey: 'alice',
    opening: 'Test',
    source: 'chesscom',
  };
}

function move(ply: number, motif?: Finding['motif']): MoveReview {
  return {
    ply,
    color: 'w',
    uci: 'e2e4',
    san: 'e4',
    winBefore: 50,
    winAfter: 45,
    loss: 5,
    badge: 'good',
    findings: motif ? [{ motif, side: 'leftBehind', squares: [], pieces: [], proof: [] }] : [],
  };
}

function analysis(gameId: string, moves: MoveReview[], completedAt: number): Analysis {
  return {
    gameId,
    version: 1,
    status: 'complete',
    positions: [],
    moves,
    accuracy: { w: 80, b: 70 },
    keyMoments: [],
    completedAt,
  };
}

function entry(id: string, endTime: number, motif: Finding['motif'] | undefined, completedAt = endTime): AnalysedEntry {
  return {
    game: game(id, endTime),
    analysis: analysis(id, [move(1, motif), move(3), move(5)], completedAt),
  };
}

describe('weekly windows', () => {
  it('starts on local Monday 00:00 and lasts seven days', () => {
    const wednesday = new Date(2026, 11, 30, 15, 30).getTime();
    const start = weekStartFor(wednesday);
    expect(new Date(start).getDay()).toBe(1);
    expect(new Date(start).getHours()).toBe(0);
    expect(weekEndFor(wednesday) - start).toBe(7 * 24 * 60 * 60 * 1000);
  });
});

describe('weekly goal eligibility and generation', () => {
  it('returns null without enough analysed games or cases', () => {
    const now = new Date(2026, 11, 30, 12).getTime();
    expect(generateWeeklyGoal([entry('g1', now - 1000, 'hangingPiece')], [], { userKey: 'alice', now })).toBeNull();
    const sparse = Array.from({ length: 6 }, (_, i) => entry(`g${i}`, now - 1000 - i * 1000, i < 2 ? 'hangingPiece' : undefined));
    expect(generateWeeklyGoal(sparse, [], { userKey: 'alice', now })).toBeNull();
  });

  it('selects the top habit with sufficient evidence and records the baseline', () => {
    const now = new Date(2026, 11, 30, 12).getTime();
    const entries = Array.from({ length: 8 }, (_, i) =>
      entry(`g${i}`, now - 1000 - i * 1000, i < 3 ? 'hangingPiece' : undefined),
    );
    const goal = generateWeeklyGoal(entries, [], { userKey: 'alice', now });
    expect(goal).not.toBeNull();
    expect(goal?.motif).toBe('hangingPiece');
    expect(goal?.targetGames).toBe(5);
    expect(goal?.evidenceWindow).toEqual({ analysedGames: 8, cases: 3, affectedGames: 3 });
    expect(goal?.baselineCleanGames).toBe(5);
    expect(goal?.status).toBe('active');
    expect(goal?.title).toContain('5 games');
  });

  it('does not create another goal in the same week and preserves history', () => {
    const now = new Date(2026, 11, 30, 12).getTime();
    const entries = Array.from({ length: 8 }, (_, i) =>
      entry(`g${i}`, now - 1000 - i * 1000, i < 3 ? 'hangingPiece' : undefined),
    );
    const first = generateWeeklyGoal(entries, [], { userKey: 'alice', now });
    expect(first).not.toBeNull();
    if (!first) return;
    const second = generateWeeklyGoal(entries, [first], { userKey: 'alice', now: now + 1000 });
    expect(second?.id).toBe(first.id);
    const nextWeek = now + 7 * 24 * 60 * 60 * 1000;
    const third = generateWeeklyGoal(entries, [first], { userKey: 'alice', now: nextWeek });
    expect(third?.id).not.toBe(first.id);
    expect(third?.weekStart).toBeGreaterThan(first.weekStart);
  });
});

describe('weekly goal progress', () => {
  const now = new Date(2026, 11, 30, 12).getTime();
  const seed = Array.from({ length: 8 }, (_, i) =>
    entry(`seed-${i}`, now - 30_000 - i * 1000, i < 3 ? 'hangingPiece' : undefined),
  );
  const base = generateWeeklyGoal(seed, [], { userKey: 'alice', now }) as WeeklyGoalRecord;

  it('counts newly analysed qualifying games only, split clean and habit', () => {
    const entries = [
      ...seed,
      entry('new-1', now + 1000, undefined, now + 1000),
      entry('new-2', now + 2000, 'hangingPiece', now + 2000),
      // Not enough relevant moves: does not count.
      { game: game('short', now + 3000), analysis: analysis('short', [move(1)], now + 3000) },
      // Analysis finished after goal creation but game already analysed before: still counts via completedAt.
      entry('new-3', now + 4000, undefined, now + 4000),
      // Duplicate id ignored.
      entry('new-1', now + 5000, undefined, now + 5000),
    ];
    const updated = updateWeeklyGoal(base, entries, now + 6000);
    expect(updated.completedGameIds.sort()).toEqual(['new-1', 'new-3']);
    expect(updated.failedGameIds).toEqual(['new-2']);
    const progress = summarizeWeeklyGoal(base, entries, now + 6000);
    expect(progress.eligibleGames).toBe(3);
    expect(progress.completedGames).toBe(2);
    expect(progress.failedGames).toBe(1);
    expect(progress.remaining).toBe(3);
    expect(progress.evidence.map((e) => e.outcome)).toEqual(['clean', 'habit', 'clean']);
    expect(progress.evidence.map((e) => e.gameId)).toEqual(['new-3', 'new-2', 'new-1']);
  });

  it('ignores incomplete analyses, other users and games outside the week window', () => {
    const incomplete: AnalysedEntry = {
      game: game('inc', now + 1000),
      analysis: { ...analysis('inc', [move(1), move(3), move(5)], now + 1000), status: 'partial' },
    };
    const otherUser: AnalysedEntry = {
      game: { ...game('other', now + 2000), userKey: 'bob' },
      analysis: analysis('other', [move(1), move(3), move(5)], now + 2000),
    };
    const outside: AnalysedEntry = entry('outside', now + 8 * 24 * 60 * 60 * 1000, undefined, now + 8 * 24 * 60 * 60 * 1000);
    const updated = updateWeeklyGoal(base, [incomplete, otherUser, outside], now + 3000);
    expect(updated.completedGameIds).toEqual([]);
    expect(updated.failedGameIds).toEqual([]);
  });

  it('completes once the target count is reached and never double counts on reload', () => {
    const entries = [
      ...seed,
      ...Array.from({ length: 5 }, (_, i) => entry(`clean-${i}`, now + 1000 + i, undefined, now + 1000 + i)),
    ];
    const done = updateWeeklyGoal(base, entries, now + 2000);
    expect(done.status).toBe('completed');
    const again = updateWeeklyGoal(done, entries, now + 3000);
    expect(again.completedGameIds).toHaveLength(5);
    expect(again.status).toBe('completed');
  });

  it('expires after the week without erasing progress, and dismissal preserves history', () => {
    const entries = [...seed, entry('clean', now + 1000, undefined, now + 1000)];
    const afterWeek = now + 8 * 24 * 60 * 60 * 1000;
    const expired = updateWeeklyGoal(base, entries, afterWeek);
    expect(expired.status).toBe('expired');
    expect(expired.completedGameIds).toEqual(['clean']);
    const dismissed = dismissWeeklyGoal(base, now + 1000);
    expect(dismissed.status).toBe('dismissed');
    expect(updateWeeklyGoal(dismissed, entries, now + 2000).status).toBe('dismissed');
    expect(dismissWeeklyGoal(dismissed, now + 3000)).toBe(dismissed);
  });
});
