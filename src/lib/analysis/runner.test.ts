import { describe, expect, it, vi } from 'vitest';
import { ANALYSIS_CONFIG, analysisVersionFor } from '@/lib/config';
import { parsePgn } from './parseGame';
import { runAnalysis, terminalPosition, type AnalysisEngine } from './runner';
import type { SearchResult } from '@/lib/engine/uci';
import type { Score, StoredGame } from '@/lib/types';

const FEN = '3r2k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
const PGN = `[Event "Back rank"]\n[SetUp "1"]\n[FEN "${FEN}"]\n[White "Alice"]\n[Black "Bob"]\n[Result "0-1"]\n[TimeControl "300"]\n\n1. Ra7 Rd1# 0-1`;

const cp = (value: number): Score => ({ type: 'cp', value });

function game(overrides: Partial<StoredGame> = {}): StoredGame {
  return {
    id: 'g1',
    pgn: PGN,
    white: { name: 'Alice' },
    black: { name: 'Bob' },
    userColor: 'w',
    result: 'loss',
    timeClass: 'blitz',
    timeControl: '300',
    endTime: 1_700_000_000,
    userKey: 'alice',
    opening: 'Endgame',
    source: 'pgn',
    ...overrides,
  };
}

interface FakeEngine extends AnalysisEngine {
  calls: { fen: string; multipv: number; nodes: number }[];
}

function makeEngine(responses: Record<string, { score: Score; pv: string[] }[]>, onCall?: (callIndex: number, signal?: AbortSignal) => void): FakeEngine {
  const calls: FakeEngine['calls'] = [];
  return {
    calls,
    analyze: vi.fn(async (fen, options) => {
      calls.push({ fen, multipv: options.multipv, nodes: options.nodes });
      const result: SearchResult = {
        lines: responses[fen] ?? [{ score: cp(0), pv: [firstLegal(fen)] }],
        nodes: options.nodes,
        bestMove: (responses[fen] ?? [{ pv: [firstLegal(fen)] }])[0].pv[0] ?? null,
        depth: 10,
      };
      onCall?.(calls.length, options.signal);
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      return result;
    }) as AnalysisEngine['analyze'],
  };
}

function firstLegal(fen: string): string {
  // Small helper so the fake engine always returns a legal-looking UCI.
  return Math.abs([...fen].reduce((sum, char) => sum + char.charCodeAt(0), 0)) % 2 === 0 ? 'a2a3' : 'h2h3';
}

const parsed = parsePgn(PGN, { timeControl: '300' });

function defaultResponses() {
  return {
    [parsed.fens[0]]: [
      { score: cp(200), pv: ['a1a2', 'd8d1'] }, // White winning +2
      { score: cp(0), pv: ['g1f1', 'd8d1'] },
    ],
    [parsed.fens[1]]: [
      { score: cp(900), pv: ['d8d1'] }, // Black to move, winning: White-view is -900
      { score: cp(300), pv: ['d8d7'] },
    ],
  };
}

describe('Analysis runner', () => {
  it('never sends a finished position to the engine', () => {
    const fenAfterMate = parsed.fens[2];
    expect(terminalPosition(fenAfterMate, 3)).toMatchObject({
      lines: [{ score: { type: 'mate', value: -1 }, pv: [] }],
      legalMoves: 0,
    });
    expect(terminalPosition(parsed.fens[0], 0)).toBeNull();
    const stalemate = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
    expect(terminalPosition(stalemate, 1)).toMatchObject({ lines: [{ score: { type: 'cp', value: 0 } }] });
  });

  it('runs quick and deep passes, classifies moves, finds motifs and key moments', async () => {
    const engine = makeEngine(defaultResponses());
    const progress: string[] = [];
    const analysis = await runAnalysis({
      game: game(),
      depth: 'standard',
      engine,
      onProgress: (p) => progress.push(`${p.stage}:${p.positionsDone}/${p.totalPositions}`),
    });

    expect(analysis.status).toBe('complete');
    expect(analysis.version).toBe(analysisVersionFor('standard'));
    expect(analysis.positions).toHaveLength(3);
    expect(analysis.moves).toHaveLength(2);
    // Terminal position 2 never goes to the engine: 2 quick engine calls + deep calls on targets 0 and 1.
    expect(engine.calls.filter((call) => call.multipv === 2)).toHaveLength(2);
    expect(engine.calls.filter((call) => call.multipv === 3).map((call) => parsed.fens.indexOf(call.fen))).toEqual([0, 1]);
    expect(engine.calls[0]).toMatchObject({ multipv: 2, nodes: ANALYSIS_CONFIG.profiles.standard.quick.nodes });
    expect(engine.calls.filter((call) => call.multipv === 3)[0]).toMatchObject({
      multipv: 3,
      nodes: ANALYSIS_CONFIG.profiles.standard.deep.nodes,
    });

    const [whiteMove, blackMove] = analysis.moves;
    expect(whiteMove).toMatchObject({ ply: 1, color: 'w', uci: 'a1a7', san: 'Ra7', badge: 'blunder' });
    expect(whiteMove.loss).toBeGreaterThan(30);
    expect(whiteMove.findings.some((finding) => finding.motif === 'mate' && finding.side === 'leftBehind')).toBe(true);
    expect(whiteMove.findings.some((finding) => finding.motif === 'backRank' && finding.side === 'leftBehind')).toBe(true);
    expect(blackMove).toMatchObject({ ply: 2, color: 'b', uci: 'd8d1', san: 'Rd1#', loss: 0 });
    expect(['best', 'great', 'brilliant']).toContain(blackMove.badge);

    expect(analysis.keyMoments).toEqual([1]);
    expect(analysis.accuracy.w).toBeLessThan(30);
    expect(analysis.accuracy.b).toBeGreaterThan(90);
    expect(analysis.positions[1].lines[0].score).toEqual({ type: 'cp', value: -900 });
    expect(analysis.positions[2].lines[0].score).toEqual({ type: 'mate', value: -1 });
    expect(progress[0]).toBe('preparing:0/3');
    expect(progress.at(-1)).toBe('done:3/3');
    expect(progress.some((entry) => entry.startsWith('quick:'))).toBe(true);
    expect(progress.some((entry) => entry.startsWith('deep:'))).toBe(true);
    expect(progress.at(-2)?.startsWith('coaching:')).toBe(true);
  });

  it('cancels mid-quick-pass, saves a resumable partial, and resumes without redoing positions', async () => {
    const controller = new AbortController();
    const firstEngine = makeEngine(defaultResponses());
    const partials: number[] = [];
    const partial = await runAnalysis({
      game: game(),
      depth: 'quick',
      engine: firstEngine,
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress.stage === 'quick' && progress.positionsDone === 1) controller.abort();
      },
      onPartial: (p) => partials.push(p.positions.length),
    });
    expect(partial.status).toBe('partial');
    expect(partial.pass).toBe('quick');
    expect(partial.positions).toHaveLength(1);
    expect(partial.moves).toEqual([]);
    expect(partials.at(-1)).toBe(1);
    expect(firstEngine.calls).toHaveLength(2); // second call was aborted before returning

    const resumeEngine = makeEngine(defaultResponses());
    const resumed = await runAnalysis({
      game: game(),
      depth: 'quick',
      engine: resumeEngine,
      previous: partial,
    });
    expect(resumed.status).toBe('complete');
    // Position 0 comes from the partial; only position 1 needs a quick call and position 2 is terminal.
    expect(resumeEngine.calls.filter((call) => call.multipv === 2)).toHaveLength(1);
    expect(resumeEngine.calls.filter((call) => call.multipv === 2)[0].fen).toBe(parsed.fens[1]);
    expect(resumeEngine.calls.filter((call) => call.multipv === 3).length).toBe(2);
    expect(resumed.moves[0].badge).toBe('blunder');
    expect(resumed.accuracy.w).toBeLessThan(30);
    expect(resumed.positions).toHaveLength(3);
  });

  it('resumes during the deep pass without repeating finished deep positions', async () => {
    const firstController = new AbortController();
    let deepCalls = 0;
    const firstEngine = makeEngine(defaultResponses(), (index) => {
      // Quick calls are 1 and 2; deep calls start at 3.
      if (index >= 3) {
        deepCalls += 1;
        if (deepCalls === 2) firstController.abort();
      }
    });
    const partial = await runAnalysis({
      game: game(),
      depth: 'quick',
      engine: firstEngine,
      signal: firstController.signal,
    });
    expect(partial.status).toBe('partial');
    expect(partial.pass).toBe('deep');
    expect(partial.deepPlies).toEqual([0]);
    expect(partial.deepTargets).toEqual([0, 1]);
    expect(partial.positions).toHaveLength(3);

    const resumeEngine = makeEngine(defaultResponses());
    const resumed = await runAnalysis({
      game: game(),
      depth: 'quick',
      engine: resumeEngine,
      previous: partial,
    });
    expect(resumed.status).toBe('complete');
    expect(resumeEngine.calls.filter((call) => call.multipv === 2)).toHaveLength(0);
    expect(resumeEngine.calls.filter((call) => call.multipv === 3)).toHaveLength(1);
    expect(resumeEngine.calls[0].fen).toBe(parsed.fens[1]);
  });

  it('restarts when the depth setting (and therefore version) changes', async () => {
    const firstEngine = makeEngine(defaultResponses());
    const standard = await runAnalysis({ game: game(), depth: 'standard', engine: firstEngine });
    const quickEngine = makeEngine(defaultResponses());
    const quick = await runAnalysis({ game: game(), depth: 'quick', engine: quickEngine, previous: standard });
    expect(quick.status).toBe('complete');
    expect(quickEngine.calls.filter((call) => call.multipv === 2)).toHaveLength(2);
    expect(quick.version).toBe(analysisVersionFor('quick'));
    expect(quick.version).not.toBe(standard.version);
  });

  it('rethrows engine failures after saving a partial', async () => {
    const failing: AnalysisEngine = {
      analyze: vi.fn(async () => {
        throw new Error('engine crashed');
      }),
    };
    const partials: number[] = [];
    await expect(
      runAnalysis({ game: game(), depth: 'quick', engine: failing, onPartial: (p) => partials.push(p.positions.length) }),
    ).rejects.toThrow('engine crashed');
    expect(partials.at(-1)).toBe(0);
  });
});
