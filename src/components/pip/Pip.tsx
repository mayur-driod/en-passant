'use client';

import { cn } from '@/components/ui/cn';
import { usePrefersReducedMotion } from '@/components/use-prefers-reduced-motion';

export type PipState = 'idle' | 'thinking' | 'cheer' | 'wince' | 'point' | 'promote';

const LABELS: Record<PipState, string> = {
  idle: 'Pip is waiting',
  thinking: 'Pip is thinking',
  cheer: 'Pip is cheering',
  wince: 'Pip is wincing',
  point: 'Pip is pointing at the board',
  promote: 'Pip is celebrating a milestone',
};

/**
 * Pip the maternal bishop, drawn as a 48×48 pixel sprite (6 colours) and
 * shown at 3× (72px) or 4× (96px) with image-rendering: pixelated.
 */
export function Pip({
  state = 'idle',
  size = 3,
  className,
  label,
}: {
  state?: PipState;
  size?: 3 | 4;
  className?: string;
  label?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const px = 48 * size;
  return (
    <span
      role="img"
      aria-label={label ?? LABELS[state]}
      className={cn('pip-sprite inline-block', reduced ? `pip-static-${state}` : `pip-${state}`, className)}
      style={{ width: px, height: px }}
    />
  );
}
