import { winPercent } from '@/lib/analysis/winPercent';
import type { Color, MoveReview, PositionEval } from '@/lib/types';

export interface ChartBox {
  width: number;
  height: number;
}

export interface EvalChartPoint {
  ply: number;
  /** Win% for the declared perspective, or null when analysis is unavailable. */
  value: number | null;
  x: number;
  y: number;
  available: boolean;
}

export interface EvalChartSeries {
  perspective: Color;
  points: EvalChartPoint[];
  /** Segments of consecutive available points; gaps are never interpolated. */
  segments: EvalChartPoint[][];
  keyPoints: { ply: number; value: number; x: number; y: number }[];
  min: number;
  max: number;
  unavailablePlies: number[];
}

/**
 * Transform analysed positions into chart coordinates. Missing moves or a
 * position without an engine line are `value: null` / `available: false` and
 * break the line rather than silently being interpolated as real results.
 */
export function buildEvalChartSeries(args: {
  positions: PositionEval[];
  moves: MoveReview[];
  keyMoments: number[];
  perspective: Color;
  box?: ChartBox;
}): EvalChartSeries {
  const box = args.box ?? { width: 320, height: 96 };
  const count = args.positions.length;
  const total = Math.max(0, count - 1);
  const points: EvalChartPoint[] = args.positions.map((position, index) => {
    const top = position.lines[0];
    const move = index > 0 ? args.moves[index - 1] : undefined;
    // A position without a top line, or with a move entry missing, is unavailable.
    const missingMove = index > 0 && !move;
    const value = top && !missingMove ? winPercent(top.score, args.perspective) : null;
    return {
      ply: index,
      value,
      available: value !== null,
      x: total > 0 ? (index / total) * box.width : 0,
      y: value !== null ? (1 - Math.max(0, Math.min(100, value)) / 100) * box.height : box.height,
    };
  });

  const segments: EvalChartPoint[][] = [];
  let current: EvalChartPoint[] = [];
  for (const point of points) {
    if (point.available) {
      current.push(point);
    } else if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length > 0) segments.push(current);

  // A key moment maps to its resulting position (ply) when available.
  const keyPoints: EvalChartSeries['keyPoints'] = [];
  for (const ply of args.keyMoments) {
    const point = points[ply] ?? points[ply - 1];
    if (point && point.available && point.value !== null) {
      keyPoints.push({ ply, value: point.value, x: point.x, y: point.y });
    }
  }

  const values = points.map((point) => point.value).filter((value): value is number => value !== null);
  return {
    perspective: args.perspective,
    points,
    segments,
    keyPoints,
    min: values.length > 0 ? Math.min(...values) : 0,
    max: values.length > 0 ? Math.max(...values) : 100,
    unavailablePlies: points.filter((point) => !point.available).map((point) => point.ply),
  };
}

export function linePathForSegment(points: EvalChartPoint[]): string {
  return points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
    .join(' ');
}

/** Map a client X coordinate within an SVG to the nearest ply. */
export function plyForClientX(clientX: number, rect: { left: number; width: number }, total: number): number {
  if (total <= 0 || rect.width <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  return Math.round(ratio * total);
}

export interface WeeklyDayPoint {
  label: string;
  /** Number of qualifying clean games completed that day, or null when none. */
  count: number | null;
  /** Goal contribution, 0–1 for bar height. */
  ratio: number;
  gameIds: string[];
}

export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Transform goal evidence into seven weekday buckets without streak guilt. */
export function buildWeeklyProgressSeries(args: {
  weekStart: number;
  completed: { gameId: string; completedAt: number }[];
  targetGames: number;
}): WeeklyDayPoint[] {
  const dayMs = 24 * 60 * 60 * 1000;
  const buckets: string[][] = [[], [], [], [], [], [], []];
  for (const item of args.completed) {
    const index = Math.floor((item.completedAt - args.weekStart) / dayMs);
    if (index >= 0 && index < 7) buckets[index].push(item.gameId);
  }
  return WEEKDAY_LABELS.map((label, index) => ({
    label,
    count: buckets[index].length > 0 ? buckets[index].length : null,
    ratio: Math.max(0, Math.min(1, buckets[index].length / Math.max(1, args.targetGames))),
    gameIds: buckets[index],
  }));
}

/**
 * Rolling average for the accuracy trend. Each point includes the sample count
 * used so the UI can avoid implying certainty from small samples.
 */
export function rollingAccuracy(
  points: { accuracy: number }[],
  window: number = 3,
): { value: number; sampleCount: number }[] {
  const size = Math.max(1, Math.floor(window));
  return points.map((_, index) => {
    const slice = points.slice(Math.max(0, index - size + 1), index + 1);
    const value = slice.reduce((sum, point) => sum + point.accuracy, 0) / slice.length;
    return { value: Math.round(value * 10) / 10, sampleCount: slice.length };
  });
}

/** Text summary for the evaluation graph, used as an accessible description. */
export function summarizeEvalSeries(series: EvalChartSeries, totalMoves: number): string {
  if (series.points.length === 0) return 'No evaluation data is available yet.';
  const available = series.points.filter((point) => point.available);
  if (available.length === 0) return 'Engine evaluation is unavailable for these positions.';
  const perspective = series.perspective === 'w' ? 'White' : 'Black';
  const last = available[available.length - 1];
  const gaps = series.unavailablePlies.length;
  const gapText = gaps > 0 ? ` ${gaps} positions are unavailable and shown as gaps.` : '';
  return `Win percentage for ${perspective} across ${totalMoves} moves. Latest available value ${last.value?.toFixed(0)}%. Peak ${series.max.toFixed(0)}%, low ${series.min.toFixed(0)}%.${gapText}`;
}
