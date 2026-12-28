import { Chess } from 'chess.js';
import type { FindingSide } from '@/lib/types';
import { proofPrefix, walkLine } from './line';
import type { DetectorOutput } from './types';

/**
 * mate — the line ends in checkmate.
 * Only checkmates delivered by the actor (the side the line belongs to) count.
 */
export function detectMate(
  fen: string,
  line: string[],
  actorColor: 'w' | 'b',
  side: FindingSide,
): DetectorOutput[] {
  const steps = walkLine(fen, line, actorColor);
  const results: DetectorOutput[] = [];
  for (const step of steps) {
    if (!step.actor) continue;
    const after = new Chess(step.after);
    if (!after.isCheckmate()) continue;
    const loser = step.mover === 'w' ? 'b' : 'w';
    const kingSquare = after.findPiece({ type: 'k', color: loser })[0] ?? '';
    results.push({
      motif: 'mate',
      side,
      squares: [kingSquare, step.move.to].filter(Boolean),
      pieces: ['k', step.move.promotion ?? step.move.piece],
      proof: proofPrefix(line, step.index),
    });
    break;
  }
  return results;
}
