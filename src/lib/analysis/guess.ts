import { COACH_CONFIG } from '@/lib/config';
import type { Color, Score } from '@/lib/types';
import { sameUci } from './classify';
import { parsedMoveFromUci } from './parseGame';
import { evaluatePosition, type AnalysisEngine } from './runner';
import { winPercent } from './winPercent';

export interface EvaluateGuessArgs {
  fenBefore: string;
  color: Color;
  /** Engine's first choice from the position before the move, if known. */
  bestUci: string | null;
  /** Mover's win% before the move (0–100). */
  bestWin: number;
  playedUci: string;
  engine: AnalysisEngine;
  nodes: number;
  multipv?: number;
  signal?: AbortSignal;
}

export interface GuessEvaluation {
  legal: boolean;
  correct: boolean;
  fenAfter?: string;
  /** Mover's win% after the guessed move. */
  winAfter?: number;
  /** Win% points given up compared with the best line. */
  loss?: number;
  /** Opponent's best reply, UCI, up to 4 plies from the position after the guess. */
  reply: string[];
  /** Stored-style lines for the position after the guess (White-view). */
  linesAfter: { score: Score; pv: string[] }[];
}

/**
 * Score a Think First guess on demand. A guess is correct when it is the best
 * move, or when the engine scores the resulting position within 2 win% of best.
 */
export async function evaluateGuess(args: EvaluateGuessArgs): Promise<GuessEvaluation> {
  const { fenBefore, color, bestUci, bestWin, playedUci, engine, nodes, signal } = args;
  const parsed = parsedMoveFromUci(fenBefore, playedUci, 1);
  if (!parsed) {
    return { legal: false, correct: false, reply: [], linesAfter: [] };
  }

  if (bestUci && sameUci(playedUci, bestUci)) {
    return {
      legal: true,
      correct: true,
      fenAfter: parsed.fenAfter,
      winAfter: bestWin,
      loss: 0,
      reply: [],
      linesAfter: [],
    };
  }

  const after = await evaluatePosition({
    engine,
    fen: parsed.fenAfter,
    ply: 1,
    multipv: args.multipv ?? 1,
    nodes,
    deep: true,
    signal,
  });
  const top = after.lines[0];
  const winAfter = winPercent(top.score, color);
  const loss = Math.max(0, bestWin - winAfter);
  return {
    legal: true,
    correct: loss <= COACH_CONFIG.guessTolerance,
    fenAfter: parsed.fenAfter,
    winAfter,
    loss,
    reply: top.pv.slice(0, 4),
    linesAfter: after.lines,
  };
}
