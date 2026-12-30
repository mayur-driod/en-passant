import { describe, expect, it } from 'vitest';
import {
  buildEvalChartSeries,
  buildWeeklyProgressSeries,
  linePathForSegment,
  plyForClientX,
  rollingAccuracy,
  summarizeEvalSeries,
} from './transforms';
import type { MoveReview, PositionEval } from '@/lib/types';

function move(ply: number, color: 'w' | 'b'): MoveReview {
  return {
    ply,
    color,
    uci: 'e2e4',
    san: 'e4',
    winBefore: 50,
    winAfter: 50,
    loss: 0,
    badge: 'good',
    findings: [],
  };
}

function pos(ply: number, cp: number): PositionEval {
  return { ply, fen: 'fen', lines: [{ score: { type: 'cp', value: cp }, pv: ['e2e4'] }], nodes: 1 };
}

describe('evaluation chart transforms', () => {
  it('maps points right-side up on the box and supports declared perspective', () => {
    const positions = [pos(0, 0), pos(1, 500)];
    const moves = [move(1, 'w')];
    const white = buildEvalChartSeries({ positions, moves, keyMoments: [1], perspective: 'w' });
    expect(white.perspective).toBe('w');
    expect(white.points).toHaveLength(2);
    expect(white.points[0].x).toBe(0);
    expect(white.points[1].x).toBe(320);
    expect(white.points[0].y).toBe(48);
    expect(white.points[1].value).toBeGreaterThan(white.points[0].value ?? 0);
    expect(white.points[1].y).toBeLessThan(white.points[0].y);
    expect(white.keyPoints).toHaveLength(1);
    expect(white.keyPoints[0]).toMatchObject({ ply: 1, x: 320 });

    const black = buildEvalChartSeries({ positions, moves, keyMoments: [], perspective: 'b' });
    expect(black.points[1].value).toBeLessThan(black.points[0].value ?? 0);
    expect(black.points[0].value).toBeCloseTo(50);
  });

  it('represents unavailable analysis as gaps instead of interpolating', () => {
    const positions: PositionEval[] = [
      pos(0, 0),
      { ply: 1, fen: 'fen', lines: [], nodes: 0 },
      pos(2, 200),
      pos(3, 100),
    ];
    const moves = [move(1, 'w'), move(2, 'b'), move(3, 'w')];
    const series = buildEvalChartSeries({ positions, moves, keyMoments: [1, 2], perspective: 'w' });
    expect(series.points[1]).toMatchObject({ available: false, value: null });
    expect(series.segments).toHaveLength(2);
    expect(series.segments[0]).toHaveLength(1);
    expect(series.segments[1]).toHaveLength(2);
    expect(series.unavailablePlies).toEqual([1]);
    expect(series.keyPoints.map((point) => point.ply)).toEqual([2]);
    expect(series.points[1].y).toBe(96);
    expect(linePathForSegment(series.segments[1]).startsWith('M')).toBe(true);
    expect(summarizeEvalSeries(series, 3)).toContain('1 positions are unavailable');
  });

  it('treats a position with a missing move entry as unavailable', () => {
    const series = buildEvalChartSeries({
      positions: [pos(0, 0), pos(1, 100)],
      moves: [],
      keyMoments: [],
      perspective: 'w',
    });
    expect(series.points[1].available).toBe(false);
  });

  it('handles empty series and zero total safely', () => {
    const empty = buildEvalChartSeries({ positions: [], moves: [], keyMoments: [], perspective: 'w' });
    expect(empty.points).toEqual([]);
    expect(summarizeEvalSeries(empty, 0)).toContain('No evaluation data');
    const single = buildEvalChartSeries({ positions: [pos(0, 0)], moves: [], keyMoments: [], perspective: 'w' });
    expect(single.points[0].x).toBe(0);
    expect(plyForClientX(150, { left: 0, width: 300 }, 0)).toBe(0);
  });

  it('maps pointer x to nearest ply and clamps out-of-bounds input', () => {
    expect(plyForClientX(150, { left: 0, width: 300 }, 10)).toBe(5);
    expect(plyForClientX(-20, { left: 0, width: 300 }, 10)).toBe(0);
    expect(plyForClientX(999, { left: 0, width: 300 }, 10)).toBe(10);
    expect(plyForClientX(10, { left: 0, width: 0 }, 10)).toBe(0);
  });
});

describe('weekly progress and accuracy transforms', () => {
  it('buckets completed games by local weekday index and keeps empty days null', () => {
    const start = new Date(2026, 11, 28, 0, 0).getTime();
    const day = 24 * 60 * 60 * 1000;
    const series = buildWeeklyProgressSeries({
      weekStart: start,
      completed: [
        { gameId: 'a', completedAt: start + day + 1000 },
        { gameId: 'b', completedAt: start + day + 2000 },
        { gameId: 'c', completedAt: start + 3 * day },
        { gameId: 'outside', completedAt: start - day },
      ],
      targetGames: 4,
    });
    expect(series.map((p) => p.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(series[0].count).toBeNull();
    expect(series[1].count).toBe(2);
    expect(series[1].ratio).toBe(0.5);
    expect(series[1].gameIds).toEqual(['a', 'b']);
    expect(series[3].count).toBe(1);
    expect(series.reduce((sum, p) => sum + (p.count ?? 0), 0)).toBe(3);
  });

  it('computes rolling accuracy with sample counts', () => {
    const series = rollingAccuracy([{ accuracy: 60 }, { accuracy: 80 }, { accuracy: 100 }, { accuracy: 50 }], 3);
    expect(series[0]).toEqual({ value: 60, sampleCount: 1 });
    expect(series[1]).toEqual({ value: 70, sampleCount: 2 });
    expect(series[2]).toEqual({ value: 80, sampleCount: 3 });
    expect(series[3]).toEqual({ value: 76.7, sampleCount: 3 });
  });
});
