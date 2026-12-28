import { describe, expect, it } from 'vitest';
import { createSearchCollector, parseBestMove, parseInfoLine } from './uci';

const INFO_1 = 'info depth 14 seldepth 17 multipv 1 score cp -10 nodes 200049 nps 1500000 time 133 pv d5c7 e8d8';
const INFO_2 = 'info depth 12 seldepth 14 multipv 2 score cp -16 nodes 200049 nps 1500000 time 133 pv d5e3';
const INFO_BOUND = 'info depth 12 seldepth 14 multipv 2 score cp -16 lowerbound nodes 200049 pv d5e3';
const INFO_MATE = 'info depth 9 multipv 1 score mate 3 nodes 50000 pv d1d8 g8d8';

describe('UCI parser', () => {
  it('parses a normal info line from the given example', () => {
    const info = parseInfoLine(INFO_1);
    expect(info).toMatchObject({
      depth: 14,
      seldepth: 17,
      multipv: 1,
      score: { type: 'cp', value: -10 },
      nodes: 200049,
      pv: ['d5c7', 'e8d8'],
      nps: 1500000,
      timeMs: 133,
    });
    expect(info?.bound).toBeUndefined();
  });

  it('parses mate scores and flags bounds', () => {
    expect(parseInfoLine(INFO_MATE)).toMatchObject({ score: { type: 'mate', value: 3 } });
    expect(parseInfoLine(INFO_BOUND)).toMatchObject({ bound: 'lower' });
    expect(parseInfoLine('info string NNUE evaluation using nn-abc.nnue')).toBeNull();
    expect(parseInfoLine('info depth 1 currmove e2e4 currmovenumber 1')).toBeNull();
    expect(parseInfoLine('bestmove d5c7 ponder e8d8')).toBeNull();
  });

  it('parses bestmove including (none)', () => {
    expect(parseBestMove('bestmove d5c7 ponder e8d8')).toEqual({ bestMove: 'd5c7', ponder: 'e8d8' });
    expect(parseBestMove('bestmove (none)')).toEqual({ bestMove: null });
    expect(parseBestMove('info depth 2')).toBeNull();
  });

  it('collects MultiPV lines and ignores lower/upper bound updates', () => {
    const collector = createSearchCollector();
    collector.feed(INFO_1);
    collector.feed(INFO_2);
    collector.feed(INFO_BOUND);
    collector.feed('info depth 15 multipv 1 score cp -8 nodes 250000 pv d5c7 e8d8');
    expect(collector.isFinished()).toBe(false);
    collector.feed('bestmove d5c7 ponder e8d8');
    expect(collector.isFinished()).toBe(true);
    const result = collector.result();
    expect(result.bestMove).toBe('d5c7');
    expect(result.nodes).toBe(250000);
    expect(result.lines).toEqual([
      { score: { type: 'cp', value: -8 }, pv: ['d5c7', 'e8d8'] },
      { score: { type: 'cp', value: -16 }, pv: ['d5e3'] },
    ]);
  });

  it('returns lines sorted by MultiPV even when they arrive out of order', () => {
    const collector = createSearchCollector();
    collector.feed('info depth 5 multipv 3 score cp 5 nodes 100 pv a2a3');
    collector.feed('info depth 5 multipv 1 score cp 40 nodes 100 pv e2e4');
    collector.feed('info depth 5 multipv 2 score cp 20 nodes 100 pv d2d4');
    collector.feed('bestmove e2e4');
    expect(collector.result().lines.map((line) => line.pv[0])).toEqual(['e2e4', 'd2d4', 'a2a3']);
  });
});
