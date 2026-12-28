import type { Badge, Score } from '@/lib/types';
import type { BadgeTone } from '@/components/ui/primitives';

export interface BadgeMeta {
  label: string;
  tone: BadgeTone;
  glyph: string;
  description: string;
}

export const BADGE_META: Record<Badge, BadgeMeta> = {
  book: { label: 'Book', tone: 'muted', glyph: 'B', description: 'Known opening move' },
  brilliant: { label: 'Brilliant', tone: 'idea', glyph: '!!', description: 'A sound sacrifice' },
  great: { label: 'Great', tone: 'good', glyph: '!', description: 'The only move that keeps the result' },
  best: { label: 'Best', tone: 'good', glyph: '★', description: 'The engine’s first choice' },
  good: { label: 'Good', tone: 'neutral', glyph: '✓', description: 'A sound move' },
  inaccuracy: { label: 'Inaccuracy', tone: 'warning', glyph: '?!', description: 'A small slip' },
  mistake: { label: 'Mistake', tone: 'warning', glyph: '?', description: 'A clear error' },
  blunder: { label: 'Blunder', tone: 'danger', glyph: '??', description: 'A serious error' },
  missedWin: { label: 'Missed win', tone: 'accent', glyph: '±', description: 'A winning position let go' },
};

/** Format a White-view score the way chess players read it: +1.2, 0.0, M3, -M2. */
export function formatScore(score: Score | null | undefined): string {
  if (!score) return '—';
  if (score.type === 'mate') {
    if (score.value === 0) return '#';
    return score.value > 0 ? `M${score.value}` : `-M${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return `${pawns > 0 ? '+' : '−'}${Math.abs(pawns).toFixed(1)}`;
}

/** Short spoken form for screen readers. */
export function describeScore(score: Score | null | undefined): string {
  if (!score) return 'no evaluation';
  if (score.type === 'mate') {
    if (score.value === 0) return 'checkmate';
    return score.value > 0 ? `White mates in ${score.value}` : `Black mates in ${Math.abs(score.value)}`;
  }
  const pawns = Math.abs(score.value / 100).toFixed(1);
  if (score.value === 0) return 'equal';
  return score.value > 0 ? `White ahead by ${pawns}` : `Black ahead by ${pawns}`;
}

export function moveNumber(ply: number): string {
  return `${Math.ceil(ply / 2)}${ply % 2 === 0 ? '...' : '.'}`;
}

export function sanToUciParts(uci: string): { from: string; to: string } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4) };
}
