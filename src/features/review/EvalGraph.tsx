'use client';

import { useId, useMemo, useState } from 'react';
import type { Color, MoveReview, PositionEval } from '@/lib/types';
import { buildEvalChartSeries, linePathForSegment, plyForClientX, summarizeEvalSeries } from '@/lib/charts/transforms';
import { formatScore } from '@/lib/analysis/winPercent';
import { cn } from '@/components/ui/cn';

const W = 320;
const H = 100;

/**
 * Refined custom SVG evaluation graph. Declares perspective, shows missing
 * analysis as gaps instead of interpolating, supports pointer/touch/keyboard
 * selection and exposes a text summary plus data table. Hidden while the
 * learner is thinking (ASKING) so nothing leaks.
 */
export function EvalGraph({
  positions,
  moves,
  keyMoments,
  currentPly,
  onSelectPly,
  perspective = 'w',
  className,
}: {
  positions: PositionEval[];
  moves: MoveReview[];
  keyMoments: number[];
  currentPly: number;
  onSelectPly?: (ply: number) => void;
  /** Which side's win% is displayed. Defaults to White. */
  perspective?: Color;
  className?: string;
}) {
  const gradientId = useId().replace(/:/g, '');
  const [hoverPly, setHoverPly] = useState<number | null>(null);
  const total = Math.max(0, positions.length - 1);
  const series = useMemo(
    () => buildEvalChartSeries({ positions, moves, keyMoments, perspective, box: { width: W, height: H } }),
    [positions, moves, keyMoments, perspective],
  );
  const clampedPly = Math.max(0, Math.min(total, currentPly));
  const currentPoint = series.points[clampedPly];
  const activePly = hoverPly !== null && series.points[hoverPly]?.available ? hoverPly : clampedPly;
  const activePoint = series.points[activePly];
  const activeMove = activePly > 0 ? moves[activePly - 1] : undefined;
  const perspectiveLabel = perspective === 'w' ? 'White' : 'Black';

  function selectFromClientX(clientX: number, rect: DOMRect) {
    if (!onSelectPly) return;
    onSelectPly(plyForClientX(clientX, rect, total));
  }

  function handlePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    if (total <= 0) return;
    const ply = plyForClientX(event.clientX, event.currentTarget.getBoundingClientRect(), total);
    if (series.points[ply]?.available) setHoverPly(ply);
  }

  function handleKeyDown(event: React.KeyboardEvent<SVGSVGElement>) {
    if (!onSelectPly) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onSelectPly(Math.max(0, clampedPly - 1));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onSelectPly(Math.min(total, clampedPly + 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      onSelectPly(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      onSelectPly(total);
    }
  }

  const summary = summarizeEvalSeries(series, total);
  const scoredPositions = series.points.filter((point) => point.available);

  return (
    <div className={cn('relative', className)} data-testid="eval-graph">
      <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-muted">
        <span>Win% · {perspectiveLabel}&apos;s perspective</span>
        <span>{series.unavailablePlies.length > 0 ? `${series.unavailablePlies.length} unavailable` : 'All positions analysed'}</span>
      </div>
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          tabIndex={onSelectPly ? 0 : undefined}
          className={cn('h-24 w-full touch-pan-y', onSelectPly && 'cursor-pointer')}
          role="img"
          aria-label={`${summary} Current position: move ${Math.ceil(clampedPly / 2) || 0}. Use left and right arrows to step through positions.`}
          onClick={(event) => selectFromClientX(event.clientX, event.currentTarget.getBoundingClientRect())}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoverPly(null)}
          onPointerDown={(event) => selectFromClientX(event.clientX, event.currentTarget.getBoundingClientRect())}
          onKeyDown={handleKeyDown}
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
              strokeDasharray={ratio === 0.5 ? '3 3' : '6 4'}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <text x="3" y="9" fontSize="6" className="fill-[var(--muted)]">
            {perspectiveLabel} winning
          </text>
          <text x="3" y={H - 3} fontSize="6" className="fill-[var(--muted)]">
            {perspectiveLabel === 'White' ? 'Black' : 'White'} winning
          </text>
          {series.segments.map((segment, index) => {
            const first = segment[0];
            const last = segment[segment.length - 1];
            const path = linePathForSegment(segment);
            return (
              <g key={`seg-${index}-${first.ply}`}>
                <path
                  d={`${path} L${last.x},${H} L${first.x},${H} Z`}
                  fill={`url(#${gradientId})`}
                />
                <path
                  d={path}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="1.8"
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}
          {series.unavailablePlies.map((ply) => {
            const point = series.points[ply];
            return (
              <line
                key={`gap-${ply}`}
                x1={point.x}
                x2={point.x}
                y1="0"
                y2={H}
                stroke="var(--border-strong)"
                strokeWidth="1"
                strokeDasharray="2 3"
                vectorEffect="non-scaling-stroke"
                data-unavailable-ply={ply}
              />
            );
          })}
          {series.keyPoints.map((point) => (
            <circle
              key={`km-${point.ply}`}
              cx={point.x}
              cy={point.y}
              r="3.4"
              fill="var(--surface)"
              stroke="var(--accent)"
              strokeWidth="1.8"
              vectorEffect="non-scaling-stroke"
              data-key-moment={point.ply}
            />
          ))}
          <line
            x1={currentPoint?.x ?? 0}
            x2={currentPoint?.x ?? 0}
            y1="0"
            y2={H}
            stroke="var(--text)"
            strokeOpacity="0.55"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
          {currentPoint?.available ? (
            <circle
              cx={currentPoint.x}
              cy={currentPoint.y}
              r="3.6"
              fill="var(--text)"
              stroke="var(--surface)"
              strokeWidth="1.4"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>
        {activePoint && total > 0 ? (
          <div
            className="pointer-events-none absolute -top-1 rounded-md border border-border-strong bg-surface px-2 py-1 text-[10px] whitespace-nowrap text-text shadow-sm"
            style={{
              left: `${Math.max(0, Math.min(72, (activePoint.x / W) * 100))}%`,
            }}
            role="status"
          >
            {activePoint.available && activePoint.value !== null
              ? `Move ${Math.ceil(activePly / 2)}${activePly % 2 === 0 ? '…' : '.'} ${activeMove?.san ?? ''} · ${perspectiveLabel} ${activePoint.value.toFixed(0)}%${
                  activeMove && positions[activePly]?.lines[0]
                    ? ` (${formatScore(positions[activePly].lines[0].score, perspective)})`
                    : ''
                }`
              : `Move ${Math.ceil(activePly / 2)} · Evaluation unavailable`}
          </div>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] text-muted">
        <span>1</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-1.5 rounded-full border border-accent bg-surface" aria-hidden />
          Key moment
          <span className="ml-2">Move {clampedPly > 0 ? Math.ceil(clampedPly / 2) : 0} of {Math.ceil(total / 2)}</span>
        </span>
        <span>{Math.ceil(total / 2)}</span>
      </div>
      {onSelectPly && keyMoments.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <span className="sr-only">Jump to key moment</span>
          {series.keyPoints.map((point) => (
            <button
              key={`jump-${point.ply}`}
              type="button"
              onClick={() => onSelectPly(point.ply)}
              className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:text-text"
              aria-label={`Jump to key moment at move ${Math.ceil(point.ply / 2)}`}
            >
              M{Math.ceil(point.ply / 2)}
            </button>
          ))}
        </div>
      ) : null}
      <p className="sr-only">{summary}</p>
      <details className="mt-1 text-[11px] text-muted">
        <summary className="cursor-pointer select-none">Graph data ({scoredPositions.length} of {series.points.length} positions)</summary>
        <div className="thin-scrollbar mt-1 max-h-40 overflow-auto">
          <table className="w-full border-collapse text-left font-mono text-[10px]">
            <thead>
              <tr className="border-b border-border">
                <th className="py-1 pr-2 font-medium">Move</th>
                <th className="py-1 pr-2 font-medium">Played</th>
                <th className="py-1 text-right font-medium">{perspectiveLabel} win%</th>
              </tr>
            </thead>
            <tbody>
              {series.points.map((point) => (
                <tr key={point.ply} className="border-b border-border/50 last:border-0">
                  <td className="py-0.5 pr-2">{Math.ceil(point.ply / 2)}</td>
                  <td className="py-0.5 pr-2">{point.ply > 0 ? moves[point.ply - 1]?.san ?? '—' : 'Start'}</td>
                  <td className="py-0.5 text-right">
                    {point.available && point.value !== null ? `${point.value.toFixed(1)}%` : 'Unavailable'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
