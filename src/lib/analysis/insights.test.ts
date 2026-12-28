import { describe, expect, it } from 'vitest';
import {
  computeAccuracyTrend,
  computeClockStats,
  computeHabitFingerprint,
  computeOpeningStats,
  computePhaseStats,
  computeWeeklyGoal,
  sortedAnalysedEntries,
  type AnalysedEntry,
} from './insights';
import { phaseForPosition } from './phase';
import type { Analysis, Finding, MoveReview, PositionEval, StoredGame } from '@/lib/types';

function game(index: number, overrides: Partial<StoredGame> = {}): StoredGame {
  return {
    id: `game-${index}`,
    pgn: '1. e4 *',
    white: { name: 'Alice' },
    black: { name: `Opponent ${index}` },
    userColor: 'w',
    result: index % 3 === 0 ? 'draw' : index % 2 === 0 ? 'loss' : 'win',
    timeClass: 'blitz',
    timeControl: '300',
    endTime: 1_000_000 - index * 1000,
    userKey: 'alice',
    opening: index % 2 === 0 ? 'Italian Game' : 'Sicilian Defence',
    source: 'chesscom',
    ...overrides,
  };
}

function finding(motif: Finding['motif'], side: Finding['side']): Finding {
  return { motif, side, squares: [], pieces: [], proof: [] };
}

function move(partial: Partial<MoveReview> & Pick<MoveReview, 'ply'>): MoveReview {
  return {
    color: 'w',
    uci: 'e2e4',
    san: 'e4',
    winBefore: 50,
    winAfter: 45,
    loss: 5,
    badge: 'inaccuracy',
    findings: [],
    ...partial,
  };
}

function position(ply: number, fen: string): PositionEval {
  return { ply, fen, lines: [{ score: { type: 'cp', value: 0 }, pv: [] }], nodes: 1 };
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ENDGAME = '8/8/4k3/8/8/4K3/4P3/8 w - - 0 1';

function entry(index: number, moves: MoveReview[], overrides: Partial<StoredGame> = {}, accuracy = 80): AnalysedEntry {
  const maxPly = moves.reduce((max, m) => Math.max(max, m.ply), 0);
  const positions = Array.from({ length: maxPly + 1 }, (_, ply) => position(ply, ply >= 25 ? ENDGAME : START));
  const analysis: Analysis = {
    gameId: `game-${index}`,
    version: 12,
    status: 'complete',
    positions,
    moves,
    accuracy: { w: accuracy, b: 70 },
    keyMoments: [],
  };
  return { game: game(index, overrides), analysis };
}

describe('Habit fingerprint', () => {
  it('stays locked below 5 analysed games and reports progress', () => {
    const entries = [1, 2, 3, 4].map((i) => entry(i, [move({ ply: 1, findings: [finding('hangingPiece', 'leftBehind')] })]));
    const fingerprint = computeHabitFingerprint(entries);
    expect(fingerprint.unlocked).toBe(false);
    expect(fingerprint.habits).toEqual([]);
    expect(fingerprint.analysedGames).toBe(4);
    expect(fingerprint.needed).toBe(5);
  });

  it('counts motifs across the last 20 analysed games, top 3, min 3 cases, ignoring unknown and caughtIt', () => {
    const entries: AnalysedEntry[] = [];
    // 5 games with a hanging piece each, 4 with fork, 3 with backRank, 2 with mate (not enough).
    for (let i = 1; i <= 5; i += 1) {
      entries.push(
        entry(i, [
          move({ ply: 1, findings: [finding('hangingPiece', 'leftBehind'), finding('unknown', 'leftBehind')] }),
          move({ ply: 3, findings: [finding('hangingPiece', 'caughtIt')] }), // caughtIt ignored
        ]),
      );
    }
    for (let i = 6; i <= 9; i += 1) {
      entries.push(entry(i, [move({ ply: 1, findings: [finding('fork', 'passedBy')] })]));
    }
    for (let i = 10; i <= 12; i += 1) {
      entries.push(entry(i, [move({ ply: 1, findings: [finding('backRank', 'leftBehind')] })]));
    }
    for (let i = 13; i <= 14; i += 1) {
      entries.push(entry(i, [move({ ply: 1, findings: [finding('mate', 'passedBy')] })]));
    }
    // An opponent's findings and an incomplete analysis must not count.
    entries.push({
      ...entry(15, [move({ ply: 2, color: 'b', findings: [finding('fork', 'leftBehind')] })]),
    });
    entries.push({
      game: game(16),
      analysis: { ...entry(16, []).analysis, status: 'partial' },
    });

    const fingerprint = computeHabitFingerprint(entries);
    expect(fingerprint.unlocked).toBe(true);
    expect(fingerprint.analysedGames).toBe(15);
    expect(fingerprint.habits.map((habit) => habit.motif)).toEqual(['hangingPiece', 'fork', 'backRank']);
    expect(fingerprint.habits[0]).toMatchObject({ label: 'Leaving pieces hanging', count: 5, games: 5 });
    expect(fingerprint.habits[0].examples[0]).toEqual({ gameId: 'game-1', ply: 1, side: 'leftBehind' });
    expect(fingerprint.habits[1]).toMatchObject({ motif: 'fork', count: 4, games: 4 });
    expect(fingerprint.habits[2]).toMatchObject({ motif: 'backRank', count: 3, games: 3 });
    expect(fingerprint.habits.some((habit) => habit.motif === 'mate')).toBe(false);
  });

  it('uses only the last 20 analysed games by end time', () => {
    const entries: AnalysedEntry[] = [];
    // 25 games: newest 20 have fork, oldest 5 have hangingPiece.
    for (let i = 1; i <= 25; i += 1) {
      const motif = i >= 21 ? 'hangingPiece' : 'fork';
      entries.push(entry(i, [move({ ply: 1, findings: [finding(motif, 'leftBehind')] })]));
    }
    const fingerprint = computeHabitFingerprint(entries);
    expect(fingerprint.consideredGames).toBe(20);
    expect(fingerprint.habits.map((habit) => habit.motif)).toEqual(['fork']);
    expect(fingerprint.habits[0].count).toBe(20);
  });
});

describe('Weekly goal and other insight modules', () => {
  it('turns the top habit into a 5-game weekly goal', () => {
    // Newest games are 1..7 (endTime decreases with the index).
    // Games 1-2 are clean; games 3-7 contain the top habit (5 cases).
    const entries: AnalysedEntry[] = [];
    for (let i = 1; i <= 7; i += 1) {
      const moves =
        i <= 2
          ? [move({ ply: 1, findings: [] })]
          : [move({ ply: 1, findings: [finding('hangingPiece', 'leftBehind')] })];
      entries.push(entry(i, moves));
    }
    const fingerprint = computeHabitFingerprint(entries);
    expect(fingerprint.habits[0]).toMatchObject({ motif: 'hangingPiece', count: 5 });
    const goal = computeWeeklyGoal(entries, fingerprint);
    expect(goal).toMatchObject({
      motif: 'hangingPiece',
      title: 'No hanging pieces in 5 games',
      targetGames: 5,
      completedGames: 2,
      windowGames: 5,
    });
    // Locked fingerprint → no goal.
    expect(computeWeeklyGoal(entries.slice(0, 3), computeHabitFingerprint(entries.slice(0, 3)))).toBeNull();
  });

  it('groups openings with win/draw/loss and average accuracy', () => {
    const entries = [
      entry(1, [], { opening: 'Italian Game' }, 80),
      entry(2, [], { opening: 'Italian Game' }, 60),
      entry(3, [], { opening: 'Sicilian Defence' }, 90),
    ];
    const stats = computeOpeningStats(entries);
    expect(stats[0]).toMatchObject({ opening: 'Italian Game', games: 2, wins: 1, draws: 0, losses: 1, scorePct: 50, avgAccuracy: 70 });
    expect(stats[1]).toMatchObject({ opening: 'Sicilian Defence', games: 1, wins: 0, draws: 1, losses: 0, scorePct: 50 });
  });

  it('splits phases using ply <= 16 and endgame material thresholds', () => {
    expect(phaseForPosition(1, START)).toBe('opening');
    expect(phaseForPosition(16, START)).toBe('opening');
    expect(phaseForPosition(17, START)).toBe('middlegame');
    expect(phaseForPosition(30, ENDGAME)).toBe('endgame');
    const stats = computePhaseStats([
      entry(
        1,
        [
          move({ ply: 1, loss: 0, badge: 'best' }),
          move({ ply: 18, loss: 20, badge: 'blunder' }),
          move({ ply: 30, loss: 10, badge: 'mistake' }),
        ],
      ),
    ]);
    expect(stats.map((stat) => stat.phase)).toEqual(['opening', 'middlegame', 'endgame']);
    expect(stats[0]).toMatchObject({ moves: 1, errors: 0, avgAccuracy: 100 });
    expect(stats[1].errors).toBe(1);
    expect(stats[1].avgAccuracy).toBeCloseTo(40.02, 1);
    expect(stats[2].errors).toBe(1);
  });

  it('aggregates clock stats for the user only, skipping daily games', () => {
    const moves = [
      move({ ply: 1, color: 'w', badge: 'blunder', clockSeconds: 500, spentSeconds: 1 }),
      move({ ply: 2, color: 'b', badge: 'blunder', clockSeconds: 30, spentSeconds: 1 }),
    ];
    const entries = [
      entry(1, moves),
      entry(2, [move({ ply: 1, color: 'w', badge: 'blunder', clockSeconds: 500, spentSeconds: 1 })], {
        timeClass: 'daily',
        timeControl: '1/86400',
      }),
    ];
    const stats = computeClockStats(entries);
    expect(stats.gamesWithClocks).toBe(1);
    expect(stats.rushed).toBe(1);
    expect(stats.timeTrouble).toBe(0);
    expect(stats.rushedExamples[0]).toMatchObject({ gameId: 'game-1', ply: 1 });
    expect(stats.avgSpentSeconds).toBe(1);
  });

  it('builds an accuracy trend oldest first, filtered to complete analyses', () => {
    const entries = [
      entry(1, [], {}, 50),
      entry(2, [], {}, 60),
      {
        game: game(3),
        analysis: { ...entry(3, []).analysis, status: 'partial' as const },
      },
    ];
    expect(sortedAnalysedEntries(entries).map((e) => e.game.id)).toEqual(['game-1', 'game-2']);
    const trend = computeAccuracyTrend(entries);
    expect(trend.map((point) => point.gameId)).toEqual(['game-2', 'game-1']);
    expect(trend.map((point) => point.accuracy)).toEqual([60, 50]);
  });
});
