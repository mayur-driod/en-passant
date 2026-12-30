import { describe, expect, it } from 'vitest';
import { buildLearningRecap } from './recap';
import type { Analysis, Finding, MoveReview, StoredGame } from '@/lib/types';

function gap(id: string): StoredGame {
  return {
    id,
    pgn: '1. e4 *',
    white: { name: 'Alice' },
    black: { name: 'Bob' },
    userColor: 'w',
    result: 'win',
    timeClass: 'blitz',
    timeControl: '300',
    endTime: 1000,
    userKey: 'alice',
    opening: 'Test',
    source: 'chesscom',
  };
}

function move(ply: number, partial: Partial<MoveReview> = {}): MoveReview {
  return {
    ply,
    color: ply % 2 === 1 ? 'w' : 'b',
    uci: 'e2e4',
    san: `m${ply}`,
    winBefore: 50,
    winAfter: 50,
    loss: 0,
    badge: 'good',
    findings: [],
    ...partial,
  };
}

function finding(motif: Finding['motif']): Finding {
  return { motif, side: 'leftBehind', squares: [], pieces: [], proof: [] };
}

function analysis(moves: MoveReview[], accuracy = { w: 80, b: 70 }, keyMoments: number[] = []): Analysis {
  return { gameId: 'g1', version: 1, status: 'complete', positions: [], moves, accuracy, keyMoments };
}

describe('learning recap', () => {
  it('summarizes attempted, correct, revealed and hints from coach attempts', () => {
    const recap = buildLearningRecap({
      game: gap('g1'),
      analysis: analysis([
        move(1, { badge: 'best', san: 'e4' }),
        move(2, { color: 'b', san: 'e5' }),
        move(3, { findings: [finding('hangingPiece')], san: 'Qh5' }),
      ]),
      attempts: [
        { ply: 1, outcome: 'correct', hintsUsed: 1 },
        { ply: 3, outcome: 'revealed', hintsUsed: 2 },
      ],
    });
    expect(recap.attempted).toBe(2);
    expect(recap.correct).toBe(1);
    expect(recap.revealed).toBe(1);
    expect(recap.hintsUsed).toBe(3);
    expect(recap.moments).toHaveLength(2);
    expect(recap.moments[1]).toMatchObject({ ply: 3, san: 'Qh5', outcome: 'revealed', motif: 'hangingPiece' });
    expect(recap.strength).toContain('e4');
    expect(recap.nextAction.label).toContain('Replay');
  });

  it('claims a recurring pattern only with at least two verified cases', () => {
    const one = buildLearningRecap({
      game: gap('g1'),
      analysis: analysis([move(1, { findings: [finding('fork')] })]),
      attempts: [],
    });
    expect(one.limitedEvidence).toBe(true);
    expect(one.pattern).toContain('not a trend');
    const two = buildLearningRecap({
      game: gap('g1'),
      analysis: analysis([
        move(1, { findings: [finding('fork')] }),
        move(3, { findings: [finding('fork')] }),
      ]),
      attempts: [],
    });
    expect(two.limitedEvidence).toBe(false);
    expect(two.pattern).toContain('Recurring pattern');
    expect(two.nextAction.href).toBe('/train');
  });

  it('ignores opponent findings and unknown motifs, and uses a neutral fallback', () => {
    const recap = buildLearningRecap({
      game: gap('g1'),
      analysis: analysis([
        move(2, { findings: [finding('fork')] }),
        move(3, { findings: [finding('unknown')] }),
      ], { w: 82, b: 60 }),
      attempts: [],
    });
    expect(recap.pattern).toContain('No verified recurring pattern');
    expect(recap.strength).toContain('82%');
    expect(recap.limitedEvidence).toBe(true);
  });

  it('handles a recap with no attempts', () => {
    const recap = buildLearningRecap({
      game: gap('g1'),
      analysis: analysis([], { w: 40, b: 40 }),
      attempts: [],
    });
    expect(recap.attempted).toBe(0);
    expect(recap.strength.length).toBeGreaterThan(0);
    expect(recap.nextAction.label).toBeTruthy();
  });
});
