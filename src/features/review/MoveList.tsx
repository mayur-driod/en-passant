'use client';

import { useEffect, useRef } from 'react';
import { Cloud, Coins } from 'lucide-react';
import type { MoveReview } from '@/lib/types';
import { cn } from '@/components/ui/cn';
import { BADGE_META } from './format';

interface MoveListProps {
  moves: MoveReview[];
  currentPly: number;
  keyMoments?: number[];
  onSelect: (ply: number) => void;
  /** While the player is thinking, badges are not rendered at all. */
  hideBadges?: boolean;
  /** Only show moves with ply < limit (used while a moment is hidden). */
  visibleBeforePly?: number;
  clocks?: boolean;
  className?: string;
}

/**
 * Move list with badges. Badges always have a text label and a shape, not just
 * colour, so they work for colour-blind players and screen readers.
 */
export function MoveList({
  moves,
  currentPly,
  keyMoments = [],
  onSelect,
  hideBadges = false,
  visibleBeforePly,
  clocks = false,
  className,
}: MoveListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const visible = visibleBeforePly === undefined ? moves : moves.filter((move) => move.ply < visibleBeforePly);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const active = container.querySelector<HTMLElement>('[data-active="true"]');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }, [currentPly, visible.length]);

  if (visible.length === 0) {
    return (
      <p className={cn('px-1 py-3 text-sm text-muted', className)}>
        {visibleBeforePly !== undefined ? 'Moves appear here after you answer.' : 'No moves in this game.'}
      </p>
    );
  }

  const rows: { number: number; white?: MoveReview; black?: MoveReview }[] = [];
  for (const move of visible) {
    const number = Math.ceil(move.ply / 2);
    let row = rows.find((entry) => entry.number === number);
    if (!row) {
      row = { number };
      rows.push(row);
    }
    if (move.color === 'w') row.white = move;
    else row.black = move;
  }

  return (
    <div ref={scrollRef} className={cn('thin-scrollbar max-h-60 overflow-y-auto pr-1', className)} data-testid="move-list">
      <table className="w-full border-separate border-spacing-y-0.5 text-left">
        <caption className="visually-hidden">Move list</caption>
        <tbody>
          {rows.map((row) => (
            <tr key={row.number}>
              <td className="w-9 pr-1 align-top font-mono text-[11px] leading-7 text-muted">{row.number}.</td>
              {[row.white, row.black].map((move, index) => {
                if (!move) return <td key={index} className="w-[46%]" />;
                const active = move.ply === currentPly;
                const isMoment = keyMoments.includes(move.ply);
                const meta = BADGE_META[move.badge];
                return (
                  <td key={move.ply} className="w-[46%] align-top">
                    <button
                      type="button"
                      onClick={() => onSelect(move.ply)}
                      data-active={active ? 'true' : undefined}
                      data-testid={`move-${move.ply}`}
                      aria-current={active ? 'true' : undefined}
                      aria-label={`Move ${Math.ceil(move.ply / 2)}${move.color === 'w' ? '' : '...'} ${move.san}${hideBadges ? '' : `, ${meta.label}`}${isMoment ? ', key moment' : ''}`}
                      className={cn(
                        'flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left font-mono text-[13px] leading-5 transition-colors duration-150',
                        active ? 'bg-accent-soft text-text ring-1 ring-accent/40' : 'text-text/85 hover:bg-surface-2',
                      )}
                    >
                      <span className="truncate">{move.san}</span>
                      {isMoment && !hideBadges ? (
                        <span className="size-1.5 shrink-0 rounded-full bg-accent" title="Key moment" aria-hidden />
                      ) : null}
                      {!hideBadges ? (
                        <span
                          className={cn(
                            'ml-auto inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded px-1 font-pixel text-[11px] leading-none',
                            meta.tone === 'good' && 'bg-good-soft text-good',
                            meta.tone === 'danger' && 'bg-danger-soft text-danger',
                            meta.tone === 'warning' && 'bg-warning-soft text-warning',
                            meta.tone === 'idea' && 'bg-idea-soft text-idea',
                            meta.tone === 'accent' && 'bg-accent-soft text-accent',
                            meta.tone === 'neutral' && 'bg-surface-2 text-muted',
                            meta.tone === 'muted' && 'bg-surface-2 text-muted',
                          )}
                          title={meta.description}
                        >
                          {meta.glyph}
                        </span>
                      ) : null}
                      {clocks && move.spentSeconds !== undefined ? (
                        <span
                          className={cn(
                            'shrink-0 font-mono text-[10px]',
                            move.spentSeconds < 3 ? 'text-danger' : 'text-muted',
                          )}
                          title={`${move.spentSeconds}s spent, ${Math.round(move.clockSeconds ?? 0)}s left`}
                        >
                          {move.spentSeconds < 3 ? <Coins className="size-3" aria-hidden /> : `${Math.round(move.spentSeconds)}s`}
                        </span>
                      ) : null}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {hideBadges ? (
        <p className="mt-1 flex items-center gap-1.5 px-1 text-[11px] text-muted">
          <Cloud className="size-3" aria-hidden />
          Badges stay hidden until you answer.
        </p>
      ) : null}
    </div>
  );
}
