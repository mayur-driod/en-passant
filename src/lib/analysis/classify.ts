import { Chess, type Square } from 'chess.js';
import { BADGE_CONFIG } from '@/lib/config';
import type { Badge, Color, Score } from '@/lib/types';
import { isSimpleRecapture, type ParsedMove } from './parseGame';
import { winPercent } from './winPercent';
import { isBookPosition } from './openings';
import { see } from '@/lib/motifs/see';

export interface LineLike {
  score: Score;
  pv: string[];
}

export interface ClassificationInput {
  move: ParsedMove;
  previousMove?: ParsedMove;
  linesBefore: LineLike[];
  winBefore: number;
  winAfter: number;
}

export interface ClassificationResult {
  loss: number;
  badge: Badge;
  bestUci: string | null;
  secondBestWin: number | null;
}

/** Compare UCI moves, ignoring case. */
export function sameUci(a: string | undefined | null, b: string | undefined | null): boolean {
  return (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
}

/** Return a copy of a FEN with `uci` played, or null if illegal. */
export function fenAfterUci(fen: string, uci: string): string | null {
  try {
    const chess = new Chess(fen);
    chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    return chess.fen();
  } catch {
    return null;
  }
}

/**
 * Can the opponent capture the piece that just moved, gaining at least 2
 * points by static exchange? This is the "real sacrifice" test for brilliant.
 */
export function canSacrificeForMaterial(
  fenAfter: string,
  movedToSquare: string,
  minGain: number = BADGE_CONFIG.brilliant.minSacrifice,
): boolean {
  try {
    const chess = new Chess(fenAfter);
    return see(chess, movedToSquare as Square) >= minGain;
  } catch {
    return false;
  }
}

/**
 * Classify one move. First matching rule wins, per build spec §6.3.
 * `linesBefore` scores must be White-view (as stored in PositionEval).
 */
export function classifyMove(input: ClassificationInput): ClassificationResult {
  const { move, previousMove, linesBefore, winBefore, winAfter } = input;
  const mover: Color = move.color;
  const bestLine = linesBefore[0];
  const bestUci = bestLine?.pv[0] ?? null;
  const isEngineFirstChoice = sameUci(move.uci, bestUci);
  const loss = isEngineFirstChoice ? 0 : Math.max(0, winBefore - winAfter);

  const secondLine = linesBefore[1];
  const secondBestWin = secondLine ? winPercent(secondLine.score, mover) : null;

  let badge: Badge;
  if (isBookPosition(move.fenAfter)) {
    badge = 'book';
  } else if (winBefore >= BADGE_CONFIG.missedWinBefore && winAfter < BADGE_CONFIG.missedWinAfter) {
    badge = 'missedWin';
  } else if (loss >= BADGE_CONFIG.blunder) {
    badge = 'blunder';
  } else if (loss >= BADGE_CONFIG.mistake) {
    badge = 'mistake';
  } else if (loss >= BADGE_CONFIG.inaccuracy) {
    badge = 'inaccuracy';
  } else if (
    loss < BADGE_CONFIG.brilliant.maxLoss &&
    winAfter >= BADGE_CONFIG.brilliant.minWinAfter &&
    secondBestWin !== null &&
    secondBestWin < BADGE_CONFIG.brilliant.secondBestBelow &&
    canSacrificeForMaterial(move.fenAfter, move.to, BADGE_CONFIG.brilliant.minSacrifice)
  ) {
    badge = 'brilliant';
  } else if (
    isEngineFirstChoice &&
    secondBestWin !== null &&
    winBefore - secondBestWin >= BADGE_CONFIG.great.minSecondLineGap &&
    !isSimpleRecapture(previousMove, move)
  ) {
    badge = 'great';
  } else if (isEngineFirstChoice) {
    badge = 'best';
  } else {
    badge = 'good';
  }

  return { loss, badge, bestUci, secondBestWin };
}
