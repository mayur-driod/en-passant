import type { Score } from '@/lib/types';

export interface UciInfo {
  depth: number;
  seldepth?: number;
  multipv: number;
  score: Score;
  nodes: number;
  pv: string[];
  bound?: 'lower' | 'upper';
  timeMs?: number;
  nps?: number;
}

export interface UciBestMove {
  bestMove: string | null;
  ponder?: string;
}

export interface SearchResult {
  lines: { score: Score; pv: string[] }[];
  nodes: number;
  bestMove: string | null;
  depth: number;
}

function readNumber(tokens: string[], index: number): number | null {
  const raw = tokens[index];
  if (raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * Parse a Stockfish `info` line. Returns null for progress-only lines
 * (currmove, string, etc.) or malformed input.
 */
export function parseInfoLine(rawLine: string): UciInfo | null {
  const line = rawLine.trim();
  if (!line.startsWith('info ')) return null;
  const tokens = line.split(/\s+/);
  let depth = 0;
  let seldepth: number | undefined;
  let multipv = 1;
  let nodes = 0;
  let score: Score | null = null;
  let bound: 'lower' | 'upper' | undefined;
  let pv: string[] = [];
  let timeMs: number | undefined;
  let nps: number | undefined;

  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    switch (token) {
      case 'depth':
        depth = readNumber(tokens, i + 1) ?? depth;
        i += 1;
        break;
      case 'seldepth':
        seldepth = readNumber(tokens, i + 1) ?? seldepth;
        i += 1;
        break;
      case 'multipv':
        multipv = readNumber(tokens, i + 1) ?? 1;
        i += 1;
        break;
      case 'nodes':
        nodes = readNumber(tokens, i + 1) ?? nodes;
        i += 1;
        break;
      case 'time':
        timeMs = readNumber(tokens, i + 1) ?? undefined;
        i += 1;
        break;
      case 'nps':
        nps = readNumber(tokens, i + 1) ?? undefined;
        i += 1;
        break;
      case 'score': {
        const type = tokens[i + 1];
        const value = readNumber(tokens, i + 2);
        if ((type === 'cp' || type === 'mate') && value !== null) {
          score = { type, value };
          i += 2;
          const next = tokens[i + 1];
          if (next === 'lowerbound' || next === 'upperbound') {
            bound = next === 'lowerbound' ? 'lower' : 'upper';
            i += 1;
          }
        } else {
          i += 1;
        }
        break;
      }
      case 'pv':
        pv = tokens.slice(i + 1).filter((move) => /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(move));
        i = tokens.length;
        break;
      case 'string':
        // Free-form info line; nothing to collect.
        i = tokens.length;
        break;
      default:
        break;
    }
  }

  if (!score || pv.length === 0) return null;
  return { depth, seldepth, multipv, score, nodes, pv, bound, timeMs, nps };
}

/** Parse a `bestmove` line. `(none)` becomes null. */
export function parseBestMove(rawLine: string): UciBestMove | null {
  const line = rawLine.trim();
  if (!line.startsWith('bestmove')) return null;
  const tokens = line.split(/\s+/);
  const best = tokens[1];
  if (!best || best === '(none)') return { bestMove: null };
  const ponderIndex = tokens.indexOf('ponder');
  const ponder = ponderIndex >= 0 ? tokens[ponderIndex + 1] : undefined;
  return { bestMove: best, ponder };
}

export interface SearchCollector {
  feed(line: string): UciInfo | null;
  result(): SearchResult;
  isFinished(): boolean;
}

/**
 * Collects the latest exact MultiPV lines from a running search until
 * `bestmove` arrives. Lower/upper-bound lines are ignored so weak partial
 * scores never replace an exact line.
 */
export function createSearchCollector(): SearchCollector {
  const byMultiPv = new Map<number, { score: Score; pv: string[]; depth: number }>();
  let nodes = 0;
  let depth = 0;
  let bestMove: string | null = null;
  let finished = false;

  return {
    feed(rawLine: string): UciInfo | null {
      const line = rawLine.trim();
      const best = parseBestMove(line);
      if (best) {
        bestMove = best.bestMove;
        finished = true;
        return null;
      }
      const info = parseInfoLine(line);
      if (!info) return null;
      nodes = Math.max(nodes, info.nodes);
      depth = Math.max(depth, info.depth);
      if (info.bound) return info;
      byMultiPv.set(info.multipv, { score: info.score, pv: info.pv, depth: info.depth });
      return info;
    },
    result(): SearchResult {
      const lines = [...byMultiPv.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, value]) => ({ score: value.score, pv: value.pv }));
      return { lines, nodes, bestMove, depth };
    },
    isFinished(): boolean {
      return finished;
    },
  };
}
