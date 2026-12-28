import { CLOCK_CONFIG } from '@/lib/config';
import type { Badge, Color, Game, MoveReview } from '@/lib/types';
import { parseTimeControl } from './parseGame';

export interface ClockEvent {
  ply: number;
  color: Color;
  san: string;
  badge: Badge;
  kind: 'rushed' | 'timeTrouble';
  spentSeconds: number;
  clockSeconds: number;
  remainingRatio: number;
}

export interface ClockReport {
  /** False for daily games or games with missing clock data. */
  available: boolean;
  baseSeconds: number | null;
  incrementSeconds: number;
  timedMoves: number;
  avgSpentSeconds: number | null;
  rushed: ClockEvent[];
  timeTrouble: ClockEvent[];
}

export function emptyClockReport(game?: Pick<Game, 'timeControl'>): ClockReport {
  const tc = parseTimeControl(game?.timeControl);
  return {
    available: false,
    baseSeconds: tc.baseSeconds,
    incrementSeconds: tc.incrementSeconds,
    timedMoves: 0,
    avgSpentSeconds: null,
    rushed: [],
    timeTrouble: [],
  };
}

/**
 * Clock coach (F10):
 * - Rushed: mistake or blunder, spent < 3 s, with over 20% of base time left.
 * - Time trouble: mistake or blunder with under 10% of base time left.
 * Hidden for daily games or games with missing clocks.
 */
export function buildClockReport(game: Pick<Game, 'timeClass' | 'timeControl'>, moves: MoveReview[]): ClockReport {
  const tc = parseTimeControl(game.timeControl);
  const empty = emptyClockReport(game);
  if (game.timeClass === 'daily' || tc.isDaily || tc.baseSeconds === null) return empty;
  if (moves.length === 0) return empty;
  const hasAllClocks = moves.every(
    (move) => move.clockSeconds !== undefined && move.spentSeconds !== undefined,
  );
  if (!hasAllClocks) return empty;

  const base = tc.baseSeconds;
  const rushed: ClockEvent[] = [];
  const timeTrouble: ClockEvent[] = [];
  let totalSpent = 0;

  for (const move of moves) {
    const clockSeconds = move.clockSeconds as number;
    const spentSeconds = move.spentSeconds as number;
    totalSpent += spentSeconds;
    const isError = move.badge === 'mistake' || move.badge === 'blunder';
    if (!isError) continue;
    const remainingRatio = clockSeconds / base;
    const baseEvent = {
      ply: move.ply,
      color: move.color,
      san: move.san,
      badge: move.badge,
      spentSeconds,
      clockSeconds,
      remainingRatio,
    };
    if (spentSeconds < CLOCK_CONFIG.rushedSeconds && remainingRatio > CLOCK_CONFIG.rushedRemainingRatio) {
      rushed.push({ ...baseEvent, kind: 'rushed' });
    }
    if (remainingRatio < CLOCK_CONFIG.timeTroubleRatio) {
      timeTrouble.push({ ...baseEvent, kind: 'timeTrouble' });
    }
  }

  return {
    available: true,
    baseSeconds: base,
    incrementSeconds: tc.incrementSeconds,
    timedMoves: moves.length,
    avgSpentSeconds: Math.round((totalSpent / moves.length) * 10) / 10,
    rushed,
    timeTrouble,
  };
}

/** Anything that counts as a decision error for the clock coach. */
export function isClockErrorBadge(badge: Badge): boolean {
  return badge === 'mistake' || badge === 'blunder';
}
