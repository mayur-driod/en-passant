'use client';

import { useId, useMemo } from 'react';
import { winPercent } from '@/lib/analysis/winPercent';
import type { MoveReview, PositionEval } from '@/lib/types';
import { cn } from '@/components/ui/cn';

const W = 320;
const H = 96;

/**
 * Custom SVG evaluation graph: White's win% over the game, with key moments
 * marked. Hidden entirely while the player is thinking (ASKING) so nothing leaks.
 */
export function EvalGraph({
  positions,
  moves,
  keyMoments,
  currentPly,
  onSelectPly,
  className,
}: {
  positions: PositionEval[];
  moves: MoveReview[];
  keyMoments: number[];
  currentPly: number;
  onSelectPly?: (ply: number) => void;
  className?: string;
}) {
  const gradientId = useId().replace(/:/g, '');
  const total = positions.length - 1;

  const points = useMemo(() => {
    return positions.map((position, index) => {
      const top = position.lines[0];
      const white = top ? Math.max(3, Math.min(97, winPercent(top.score, 'w'))) : 50;
      const x = total > 0 ? (index / total) * W : 0;
      const y = (1 - white / 100) * H;
      return { x, y, ply: index };
    });
  }, [positions, total]);

  const linePath = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ');
  const areaPath = `${linePath} L${W},${H} L0,${H} Z`;
  const clampedPly = Math.max(0, Math.min(total, currentPly));
  const currentX = total > 0 ? (clampedPly / total) * W : 0;
  const currentPoint = points[clampedPly];

  function handleClick(event: React.MouseEvent<SVGSVGElement>) {
    if (!onSelectPly || total <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    onSelectPly(Math.round(ratio * total));
  }

  return (
    <div className={cn('relative', className)} data-testid="eval-graph">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className={cn('h-24 w-full', onSelectPly && 'cursor-pointer')}
        role="img"
        aria-label={`Evaluation graph across ${total + 1} positions. Current position: move ${Math.ceil(clampedPly / 2) || 0}.`}
        onClick={handleClick}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width={W} height={H} fill="var(--surface-2)" />
        {[0.25, 0.5, 0.75].map((ratio) => (
          <line
            key={ratio}
            x1="0"
            x2={W}
            y1={H * ratio}
            y2={H * ratio}
            stroke="var(--border)"
            strokeWidth={ratio === 0.5 ? 1 : 0.6}
            strokeDasharray={ratio === 0.5 ? '3 3' : undefined}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path d={linePath} fill="none" stroke="var(--accent)" strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        {keyMoments.map((ply) => {
          const point = points[ply - 1] ?? points[ply];
          if (!point) return null;
          return (
            <circle
              key={`km-${ply}`}
              cx={point.x}
              cy={point.y}
              r="3.4"
              fill="var(--surface)"
              stroke="var(--accent)"
              strokeWidth="1.8"
              vectorEffect="non-scaling-stroke"
              data-key-moment={ply}
            />
          );
        })}
        <line
          x1={currentX}
          x2={currentX}
          y1="0"
          y2={H}
          stroke="var(--text)"
          strokeOpacity="0.55"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {currentPoint ? (
          <circle cx={currentPoint.x} cy={currentPoint.y} r="3.6" fill="var(--text)" stroke="var(--surface)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
        ) : null}
      </svg>
      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-muted">
        <span>1</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-1.5 rounded-full border border-accent bg-surface" aria-hidden />
          Key moment
          <span className="ml-2">Move {clampedPly > 0 ? Math.ceil(clampedPly / 2) : 0} of {Math.ceil(total / 2)}</span>
        </span>
        <span>{Math.ceil(total / 2)}</span>
      </div>
      {moves.length === 0 ? <span className="visually-hidden">No moves</span> : null}
    </div>
  );
}
