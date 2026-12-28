import type { Color, Score } from '@/lib/types';

/** Negate a score so it can be viewed from the other colour's perspective. */
export function flipScore(score: Score): Score {
  return { type: score.type, value: score.value === 0 ? 0 : -score.value };
}

/** Scores arrive from the engine from the side-to-move's view. Store White's view. */
export function toWhiteScore(score: Score, sideToMove: Color): Score {
  return sideToMove === 'w' ? score : flipScore(score);
}

/** Convert a White-view score into a score from `perspective`'s point of view. */
export function fromWhiteScore(score: Score, perspective: Color): Score {
  return perspective === 'w' ? score : flipScore(score);
}

/**
 * Lichess win-percentage model.
 * win% = 50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1)
 * A forced mate for the perspective player is 100, against is 0.
 */
export function winPercent(score: Score, perspective: Color = 'w'): number {
  const viewed = fromWhiteScore(score, perspective);
  if (viewed.type === 'mate') {
    if (viewed.value > 0) return 100;
    if (viewed.value < 0) return 0;
    return 50;
  }
  const cp = Math.max(-100_000, Math.min(100_000, viewed.value));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Win percentage of a White-view score for White. */
export function whiteWinPercent(score: Score): number {
  return winPercent(score, 'w');
}

/** Centipawns / mate label for the evaluation bar and graph. */
export function formatScore(score: Score, perspective: Color = 'w'): string {
  const viewed = fromWhiteScore(score, perspective);
  if (viewed.type === 'mate') {
    if (viewed.value === 0) return '#';
    return `${viewed.value > 0 ? '+' : '-'}M${Math.abs(viewed.value)}`;
  }
  const pawns = viewed.value / 100;
  if (Math.abs(pawns) >= 10) return `${pawns > 0 ? '+' : ''}${pawns.toFixed(0)}`;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function formatPawns(score: Score, perspective: Color = 'w'): string {
  const label = formatScore(score, perspective);
  return label.includes('M') || label === '#' ? label : label.replace(/^([+-]?\d+(\.\d)?)$/, '$1');
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
