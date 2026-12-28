'use client';

import type { Score } from '@/lib/types';
import { winPercent } from '@/lib/analysis/winPercent';
import { describeScore, formatScore } from './format';

/**
 * Vertical evaluation bar next to the board. Filled from the bottom for White.
 * Only rendered when answers are allowed to be visible.
 */
export function EvalBar({ score, className }: { score: Score | null | undefined; className?: string }) {
  const white = Math.max(2, Math.min(98, score ? winPercent(score, 'w') : 50));
  const label = describeScore(score);
  return (
    <div
      className={`flex shrink-0 flex-col items-center gap-1.5 ${className ?? ''}`}
      data-testid="eval-bar"
      role="img"
      aria-label={`Evaluation bar: ${label}. ${formatScore(score)} for White.`}
    >
      <span className="font-mono text-[10px] leading-none font-semibold text-text">{formatScore(score)}</span>
      <div className="relative w-2.5 flex-1 overflow-hidden rounded-full border border-border-strong bg-[#1c1e26]">
        <div
          className="absolute inset-x-0 bottom-0 bg-[#ECEAE3] transition-[height] duration-200"
          style={{ height: `${white}%` }}
        />
        <div className="absolute inset-x-0 top-1/2 h-px bg-danger/70" aria-hidden />
      </div>
    </div>
  );
}

/** Slim horizontal variant for small screens. */
export function EvalBarHorizontal({ score }: { score: Score | null | undefined }) {
  const white = Math.max(3, Math.min(97, score ? winPercent(score, 'w') : 50));
  return (
    <div
      className="relative h-1.5 w-full overflow-hidden rounded-full border border-border bg-[#1c1e26]"
      data-testid="eval-bar-horizontal"
      role="img"
      aria-label={`Evaluation: ${describeScore(score)}`}
    >
      <div className="h-full bg-[#ECEAE3] transition-[width] duration-200" style={{ width: `${white}%` }} />
    </div>
  );
}
