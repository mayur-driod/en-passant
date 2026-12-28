import { ACCURACY_CONFIG } from '@/lib/config';
import type { Accuracy, Color, MoveReview } from '@/lib/types';

/** Clamp a number into [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Move accuracy = 103.1668 * exp(-0.04354 * loss) - 3.1669, clamped to 0–100.
 */
export function moveAccuracy(loss: number): number {
  const raw =
    ACCURACY_CONFIG.factor * Math.exp(ACCURACY_CONFIG.exponent * Math.max(0, loss)) - ACCURACY_CONFIG.offset;
  return clamp(raw, ACCURACY_CONFIG.min, ACCURACY_CONFIG.max);
}

export function arithmeticMean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Harmonic mean using at least 1 for every value. */
export function harmonicMean(values: number[]): number {
  if (values.length === 0) return 0;
  const denominator = values.reduce((sum, value) => sum + 1 / Math.max(1, value), 0);
  return values.length / denominator;
}

/**
 * Game accuracy = average of the arithmetic and harmonic means of one side's
 * move accuracies. Returns 0 when the side made no moves.
 */
export function sideAccuracy(moveAccuracies: number[]): number {
  if (moveAccuracies.length === 0) return 0;
  return (arithmeticMean(moveAccuracies) + harmonicMean(moveAccuracies)) / 2;
}

export function accuracyForMoves(moves: MoveReview[]): Accuracy {
  const byColor: Record<Color, number[]> = { w: [], b: [] };
  for (const move of moves) {
    byColor[move.color].push(moveAccuracy(move.loss));
  }
  return {
    w: Math.round(sideAccuracy(byColor.w) * 100) / 100,
    b: Math.round(sideAccuracy(byColor.b) * 100) / 100,
  };
}
