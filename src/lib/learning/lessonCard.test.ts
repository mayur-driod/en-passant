import { describe, expect, it } from 'vitest';
import { buildLessonCardData, renderLessonCardSvg } from './lessonCard';
import type { Analysis, MoveReview, StoredGame } from '@/lib/types';

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const game: StoredGame = {
  id: 'g1',
  pgn: '1. e4 *',
  white: { name: 'SecretWhiteName', rating: 1800 },
  black: { name: 'SecretBlackName', rating: 1700 },
  userColor: 'w',
  result: 'win',
  timeClass: 'blitz',
  timeControl: '300',
  endTime: 1000,
  userKey: 'secret-user',
  opening: 'Test',
  source: 'chesscom',
  url: 'https://example.com/private',
};

const move: MoveReview = {
  ply: 1,
  color: 'w',
  uci: 'e2e4',
  san: 'e4',
  winBefore: 50,
  winAfter: 52,
  loss: 0,
  badge: 'best',
  findings: [],
};

const analysis: Analysis = {
  gameId: 'g1',
  version: 1,
  status: 'complete',
  positions: [{ ply: 0, fen: FEN, lines: [{ score: { type: 'cp', value: 10 }, pv: ['e2e4'] }], nodes: 1 }],
  moves: [move],
  accuracy: { w: 90, b: 80 },
  keyMoments: [1],
};

describe('lesson card export', () => {
  it('builds sanitized card data without names, usernames or urls', () => {
    const data = buildLessonCardData({
      game,
      analysis,
      ply: 1,
      note: 'Remember to develop before attacking.',
      orientation: 'black',
      theme: 'light',
    });
    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain('SecretWhiteName');
    expect(serialized).not.toContain('SecretBlackName');
    expect(serialized).not.toContain('secret-user');
    expect(serialized).not.toContain('example.com');
    expect(data).toMatchObject({
      version: 1,
      fen: FEN,
      orientation: 'black',
      theme: 'light',
      moveNumber: 1,
      sideToMove: 'white',
      playedSan: 'e4',
      note: 'Remember to develop before attacking.',
    });
    expect(data.insight.length).toBeGreaterThan(0);
  });

  it('renders a self-contained SVG with orientation applied and escaped text', () => {
    const svg = renderLessonCardSvg({
      game,
      analysis,
      ply: 1,
      note: '<script>alert(1)</script>',
      orientation: 'black',
      theme: 'dark',
    });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('En Passant — Move 1');
    expect(svg).not.toContain('<script>alert(1)</script>');
    expect(svg).not.toContain('SecretWhiteName');
    expect(svg).toContain('#12141C');
  });

  it('rejects a missing moment rather than inventing content', () => {
    expect(() =>
      buildLessonCardData({ game, analysis, ply: 9, orientation: 'white', theme: 'dark' }),
    ).toThrow();
  });
});
