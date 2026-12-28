import { Chess, type Square } from 'chess.js';
import type { FindingSide } from '@/lib/types';
import { proofPrefix, walkLine } from './line';
import { see } from './see';
import type { DetectorOutput } from './types';

/**
 * hangingPiece — SEE of a capture is +2 or more and the line plays it.
 * Only captures by the actor are considered.
 */
export function detectHangingPiece(
  fen: string,
  line: string[],
  actorColor: 'w' | 'b',
  side: FindingSide,
): DetectorOutput[] {
  const steps = walkLine(fen, line, actorColor);
  const results: DetectorOutput[] = [];

  for (const step of steps) {
    if (!step.actor) continue;
    if (!step.move.captured) continue;
    const before = new Chess(step.before);
    let gain = 0;
    try {
      gain = see(before, step.move.to as Square);
    } catch {
      gain = 0;
    }
    if (gain < 2) continue;
    results.push({
      motif: 'hangingPiece',
      side,
      squares: [step.move.to],
      pieces: [step.move.captured, step.move.promotion ?? step.move.piece],
      proof: proofPrefix(line, step.index),
    });
    break;
  }

  return results;
}
