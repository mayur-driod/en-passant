import { describe, expect, it } from 'vitest';
import { buildClockReport, emptyClockReport, isClockErrorBadge } from './clock';
import type { MoveReview } from '@/lib/types';

function move(partial: Partial<MoveReview> & Pick<MoveReview, 'ply' | 'color'>): MoveReview {
  return {
    uci: 'e2e4',
    san: 'e4',
    winBefore: 50,
    winAfter: 40,
    loss: 10,
    badge: 'mistake',
    findings: [],
    clockSeconds: 300,
    spentSeconds: 10,
    ...partial,
  };
}

describe('Clock coach', () => {
  it('flags rushed mistakes and blunders with plenty of base time left', () => {
    const moves: MoveReview[] = [
      move({ ply: 1, color: 'w', clockSeconds: 595, spentSeconds: 5 }), // fine move
      move({ ply: 2, color: 'b', clockSeconds: 500, spentSeconds: 2, badge: 'blunder' }), // rushed (ratio 0.83)
      move({ ply: 3, color: 'w', clockSeconds: 480, spentSeconds: 2.9, badge: 'mistake' }), // rushed (ratio 0.8)
      move({ ply: 4, color: 'b', clockSeconds: 120, spentSeconds: 3, badge: 'blunder' }), // exactly 3s: not rushed
    ];
    const report = buildClockReport({ timeClass: 'rapid', timeControl: '600' }, moves);
    expect(report.available).toBe(true);
    expect(report.baseSeconds).toBe(600);
    expect(report.rushed.map((event) => event.ply)).toEqual([2, 3]);
    expect(report.rushed[0]).toMatchObject({ color: 'b', san: 'e4', badge: 'blunder', kind: 'rushed', clockSeconds: 500 });
    expect(report.timeTrouble).toEqual([]);
    expect(report.timedMoves).toBe(4);
    expect(report.avgSpentSeconds).toBeCloseTo((5 + 2 + 2.9 + 3) / 4, 1);
  });

  it('flags time trouble mistakes with under 10% of base time left', () => {
    const moves: MoveReview[] = [
      move({ ply: 1, color: 'w', clockSeconds: 59, spentSeconds: 10, badge: 'best' }), // 9.8% left but not an error
      move({ ply: 2, color: 'b', clockSeconds: 60, spentSeconds: 4, badge: 'mistake' }), // exactly 10%: not time trouble
      move({ ply: 3, color: 'w', clockSeconds: 30, spentSeconds: 8, badge: 'blunder' }), // 5% left, 8s spent
    ];
    const report = buildClockReport({ timeClass: 'rapid', timeControl: '600' }, moves);
    expect(report.timeTrouble.map((event) => event.ply)).toEqual([3]);
    expect(report.timeTrouble[0]).toMatchObject({ kind: 'timeTrouble', remainingRatio: 0.05, spentSeconds: 8 });
    expect(report.rushed).toEqual([]);
  });

  it('is unavailable for daily games, missing clocks, or no clock data', () => {
    const moves = [move({ ply: 1, color: 'w', clockSeconds: 400, spentSeconds: 1, badge: 'blunder' })];
    expect(buildClockReport({ timeClass: 'daily', timeControl: '1/86400' }, moves).available).toBe(false);
    expect(buildClockReport({ timeClass: 'rapid', timeControl: '1/86400' }, moves).available).toBe(false);
    expect(emptyClockReport({ timeControl: '1/600' }).available).toBe(false);
    const noClocks = buildClockReport({ timeClass: 'rapid', timeControl: '600' }, [
      move({ ply: 1, color: 'w', clockSeconds: undefined, spentSeconds: undefined }),
    ]);
    expect(noClocks.available).toBe(false);
    const missingOne = buildClockReport({ timeClass: 'rapid', timeControl: '600' }, [
      move({ ply: 1, color: 'w', clockSeconds: 400, spentSeconds: 1 }),
      move({ ply: 2, color: 'b', clockSeconds: undefined, spentSeconds: undefined }),
    ]);
    expect(missingOne.available).toBe(false);
    expect(buildClockReport({ timeClass: 'rapid', timeControl: '600' }, []).available).toBe(false);
  });

  it('treats increment time controls as base time and only mistakes/blunders as errors', () => {
    const moves: MoveReview[] = [
      move({ ply: 1, color: 'w', clockSeconds: 240, spentSeconds: 2, badge: 'inaccuracy' }),
      move({ ply: 2, color: 'b', clockSeconds: 240, spentSeconds: 2, badge: 'mistake' }),
      move({ ply: 3, color: 'w', clockSeconds: 240, spentSeconds: 2, badge: 'missedWin' }),
    ];
    const report = buildClockReport({ timeClass: 'rapid', timeControl: '180+2' }, moves);
    expect(report.baseSeconds).toBe(180);
    expect(report.incrementSeconds).toBe(2);
    expect(report.rushed.map((event) => event.ply)).toEqual([2]);
    expect(isClockErrorBadge('mistake')).toBe(true);
    expect(isClockErrorBadge('blunder')).toBe(true);
    expect(isClockErrorBadge('missedWin')).toBe(false);
  });
});
