import { describe, expect, it, vi } from 'vitest';
import { evaluateGuess } from './guess';
import { exploreAlternative } from './explore';
import { applyUci } from './parseGame';
import type { AnalysisEngine } from './runner';
import type { SearchResult } from '@/lib/engine/uci';
import type { Score } from '@/lib/types';

const cp = (value: number): Score => ({ type: 'cp', value });

function fakeEngine(lines: { score: Score; pv: string[] }[]): AnalysisEngine & { calls: { fen: string; nodes: number; multipv: number }[] } {
  const calls: { fen: string; nodes: number; multipv: number }[] = [];
  return {
    calls,
    analyze: vi.fn(async (fen, options) => {
      calls.push({ fen, nodes: options.nodes, multipv: options.multipv });
      const result: SearchResult = { lines, nodes: options.nodes, bestMove: lines[0]?.pv[0] ?? null, depth: 12 };
      return result;
    }),
  };
}

describe('Think First guess scoring', () => {
  const FEN = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';
  const AFTER_NG5 = applyUci(FEN, 'f3g5')!.fen;

  it('accepts the best move immediately without calling the engine', async () => {
    const engine = fakeEngine([]);
    const result = await evaluateGuess({
      fenBefore: FEN,
      color: 'w',
      bestUci: 'f3d4',
      bestWin: 60,
      playedUci: 'f3d4',
      engine,
      nodes: 1_000_000,
    });
    expect(result).toMatchObject({ legal: true, correct: true, loss: 0, winAfter: 60 });
    expect(engine.calls).toHaveLength(0);
  });

  it('scores a wrong move on demand and returns the opponent reply', async () => {
    const engine = fakeEngine([{ score: cp(500), pv: ['f6g5', 'e1f2'] }]);
    const result = await evaluateGuess({
      fenBefore: FEN,
      color: 'w',
      bestUci: 'f3d4',
      bestWin: 60,
      playedUci: 'f3g5',
      engine,
      nodes: 1_000_000,
    });
    expect(engine.calls).toEqual([{ fen: AFTER_NG5, nodes: 1_000_000, multipv: 1 }]);
    expect(result.legal).toBe(true);
    expect(result.correct).toBe(false);
    expect(result.loss).toBeCloseTo(46.31, 1);
    expect(result.reply).toEqual(['f6g5', 'e1f2']);
    expect(result.linesAfter[0].score).toEqual(cp(-500));
  });

  it('accepts a move within 2 win% of the best move', async () => {
    // Black to move after Ng5 scores -100cp => White's win% is ~59.1, about 0.9 below 60.
    const engine = fakeEngine([{ score: cp(-100), pv: ['f6g5'] }]);
    const result = await evaluateGuess({
      fenBefore: FEN,
      color: 'w',
      bestUci: 'f3d4',
      bestWin: 60,
      playedUci: 'f3g5',
      engine,
      nodes: 500_000,
    });
    expect(result.loss).toBeCloseTo(0.9, 1);
    expect(result.correct).toBe(true);

    // 3 win% worse is not accepted.
    const engineWorse = fakeEngine([{ score: cp(-75), pv: ['f6g5'] }]);
    const worse = await evaluateGuess({
      fenBefore: FEN,
      color: 'w',
      bestUci: 'f3d4',
      bestWin: 60,
      playedUci: 'f3g5',
      engine: engineWorse,
      nodes: 500_000,
    });
    expect(worse.loss).toBeGreaterThan(2);
    expect(worse.correct).toBe(false);
  });

  it('handles Black guesses with the right perspective', async () => {
    const blackFen = '4k3/8/5n2/8/8/5P2/8/4K3 b - - 0 1';
    const engine = fakeEngine([{ score: cp(0), pv: ['e1f2'] }]);
    const result = await evaluateGuess({
      fenBefore: blackFen,
      color: 'b',
      bestUci: 'f6g4',
      bestWin: 60,
      playedUci: 'f6d7',
      engine,
      nodes: 100_000,
    });
    expect(result.correct).toBe(false);
    expect(result.winAfter).toBeCloseTo(50, 1);
    expect(result.loss).toBeCloseTo(10, 1);
  });

  it('rejects illegal guesses without calling the engine', async () => {
    const engine = fakeEngine([]);
    const result = await evaluateGuess({
      fenBefore: FEN,
      color: 'w',
      bestUci: 'f3d4',
      bestWin: 60,
      playedUci: 'f3f8',
      engine,
      nodes: 100_000,
    });
    expect(result).toMatchObject({ legal: false, correct: false, reply: [] });
    expect(engine.calls).toHaveLength(0);
  });
});

describe('Explore alternatives (Why not my move?)', () => {
  const FEN = 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1';
  const BEST_LINE = ['d5c7', 'e8d8', 'c7a8'];
  const LINES_BEFORE = [
    { score: cp(500), pv: BEST_LINE },
    { score: cp(-100), pv: ['d5b4'] },
  ];

  it('analyses an alternative, classifies it and builds a verified script', async () => {
    const engine = fakeEngine([
      { score: cp(0), pv: ['e8d8', 'b4c6', 'd8c8', 'c6b4', 'c8d8', 'b4c6'] },
      { score: cp(-80), pv: ['e8d7'] },
    ]);
    const result = await exploreAlternative({
      fenBefore: FEN,
      playedUci: 'd5b4',
      color: 'w',
      linesBefore: LINES_BEFORE,
      engine,
      nodes: 1_000_000,
      multipv: 3,
    });
    expect(result).not.toBeNull();
    expect(engine.calls).toEqual([{ fen: applyUci(FEN, 'd5b4')!.fen, nodes: 1_000_000, multipv: 3 }]);
    expect(result).toMatchObject({
      playedUci: 'd5b4',
      playedSan: 'Nb4',
      bestUci: 'd5c7',
      bestSan: 'Nc7+',
      badge: 'missedWin',
      loss: expect.any(Number),
    });
    expect(result!.loss).toBeGreaterThan(30);
    expect(result!.winBefore).toBeCloseTo(86.3, 1);
    expect(result!.winAfter).toBeCloseTo(50, 1);
    // Only the first four plies of the reply are animated.
    expect(result!.reply.map((step) => step.san)).toEqual(['Kd8', 'Nc6+', 'Kc8', 'Nb4']);
    expect(result!.reply.map((step) => step.uci)).toEqual(['e8d8', 'b4c6', 'd8c8', 'c6b4']);
    expect(result!.reply.at(-1)!.fen).toBe(applyUci(applyUci(applyUci(applyUci(applyUci(FEN, 'd5b4')!.fen, 'e8d8')!.fen, 'b4c6')!.fen, 'd8c8')!.fen, 'c6b4')!.fen);
    expect(result!.script.kind).toBe('passedBy');
    expect(result!.script.bestSan).toBe('Nc7+');
    expect(result!.script.steps.length).toBeLessThanOrEqual(3);
    expect(result!.script.steps[1].text).toContain('Nc7+ would have forked their king and rook.');
  });

  it('returns null for illegal moves or missing before-lines', async () => {
    const engine = fakeEngine([]);
    expect(
      await exploreAlternative({ fenBefore: FEN, playedUci: 'd5d8', color: 'w', linesBefore: LINES_BEFORE, engine, nodes: 1, multipv: 3 }),
    ).toBeNull();
    expect(
      await exploreAlternative({ fenBefore: FEN, playedUci: 'd5b4', color: 'w', linesBefore: [], engine, nodes: 1, multipv: 3 }),
    ).toBeNull();
    expect(engine.calls).toHaveLength(0);
  });
});
