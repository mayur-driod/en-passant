import type { Finding, Motif, Tone } from '@/lib/types';

export const PIECE_NAMES: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export const PIECE_LETTERS: Record<string, string> = {
  p: '',
  n: 'N',
  b: 'B',
  r: 'R',
  q: 'Q',
  k: 'K',
};

export function pieceName(piece: string | undefined | null): string {
  return PIECE_NAMES[(piece ?? '').toLowerCase()] ?? 'piece';
}

export function isSquare(value: string | undefined | null): value is string {
  return typeof value === 'string' && /^[a-h][1-8]$/.test(value);
}

export type SentenceSide = 'leftBehind' | 'passedBy' | 'caughtIt';

export interface SentenceContext {
  playedSan: string;
  bestSan: string;
}

function mateIn(finding: Finding): number {
  return Math.max(1, Math.ceil(finding.proof.length / 2));
}

function safePlayed(ctx: SentenceContext): string {
  return ctx.playedSan || 'Your move';
}

function safeBest(ctx: SentenceContext): string {
  return ctx.bestSan || 'the best move';
}

/**
 * The verified, motif-specific sentence from build spec §7.1.
 * Returns null when the evidence needed for a specific sentence is missing.
 */
export function motifSentence(
  finding: Finding | undefined | null,
  side: SentenceSide,
  ctx: SentenceContext,
): string | null {
  if (!finding) return null;
  const squares = finding.squares ?? [];
  const pieces = finding.pieces ?? [];

  switch (finding.motif) {
    case 'hangingPiece': {
      const square = squares[0];
      if (!isSquare(square)) return null;
      const captured = pieceName(pieces[0]);
      if (side === 'leftBehind') return `Your ${captured} on ${square} can be taken.`;
      if (side === 'passedBy') return `Their ${captured} on ${square} was free.`;
      return `You took the free ${captured} on ${square}.`;
    }
    case 'fork': {
      const attacker = pieceName(pieces[0]);
      const t1 = pieceName(pieces[1]);
      const t2 = pieceName(pieces[2]);
      if (pieces.length < 3) return null;
      if (side === 'leftBehind') return `${safePlayed(ctx)} lets their ${attacker} fork your ${t1} and ${t2}.`;
      if (side === 'passedBy') return `${safeBest(ctx)} would have forked their ${t1} and ${t2}.`;
      return `${safePlayed(ctx)} forks their ${t1} and ${t2}.`;
    }
    case 'mate': {
      const n = mateIn(finding);
      if (side === 'leftBehind') return `This allows mate in ${n}.`;
      if (side === 'passedBy') return `You had mate in ${n}.`;
      return `You found mate in ${n}.`;
    }
    case 'backRank': {
      if (side === 'leftBehind') return 'Your king has no way off the back rank.';
      if (side === 'passedBy') return 'Their king was stuck on the back rank.';
      return 'Their king had no way off the back rank.';
    }
    default:
      return null;
  }
}

/**
 * Fallback sentences. The app must never state something it cannot verify, so
 * these say only what the classification and engine already proved.
 */
export function fallbackSentence(side: SentenceSide): string {
  if (side === 'leftBehind') return 'This gives them a much better position. Watch.';
  if (side === 'passedBy') return 'There was a stronger move. Watch.';
  return 'That was the strongest move on the board.';
}

export function askMessage(tone: Tone): string {
  if (tone === 'gentle') return 'Pause here. Can you find your best move?';
  if (tone === 'direct') return 'Your move. Find the best continuation.';
  return 'Find the best move.';
}

export function correctMessage(tone: Tone, san: string): string {
  if (tone === 'gentle') return `Yes — ${san} works. You found it.`;
  if (tone === 'direct') return `Correct. ${san} is the move.`;
  return `${san} is best.`;
}

export function wrongMessage(tone: Tone, triesLeft: number): string {
  if (triesLeft <= 0) {
    if (tone === 'gentle') return "Not quite. Let's look at the idea together.";
    if (tone === 'direct') return "Not quite. Here's the move.";
    return 'Not quite.';
  }
  if (tone === 'gentle') return 'Not quite. Watch the reply, then try again.';
  if (tone === 'direct') return 'Not quite. Try again.';
  return 'Not quite.';
}

export function hintRequestMessage(tone: Tone, level: number): string {
  if (tone === 'quiet') return 'Hint.';
  if (level === 1) return tone === 'gentle' ? 'Here is a nudge. What is the idea?' : 'Idea:';
  if (level === 2) return tone === 'gentle' ? 'Look closely at this piece.' : 'Piece:';
  return tone === 'gentle' ? 'Now look at this square.' : 'Square:';
}

export const MOTIF_LESSONS: Record<Motif, string> = {
  mate: 'Look for checks that cover every escape square.',
  backRank: 'When the king is boxed in, look for checks on the back rank.',
  hangingPiece: 'Scan for free pieces before you calculate.',
  fork: 'Look for moves that attack two targets at once.',
  pin: 'Look for pieces lined up behind something more valuable.',
  skewer: 'Look for valuable pieces lined up in front of something else.',
  discovered: 'Moving one piece can unleash another.',
  removedDefender: 'Remove the defender and the target falls.',
  trappedPiece: 'Give your pieces room before they get boxed in.',
  unknown: 'Aim for moves that leave your opponent no strong reply.',
};

/** Split a bubble into sentences. Used in tests to enforce the two-sentence rule. */
export function countSentences(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/[.!?]+(?=\s|$)/).filter((part) => part.trim().length > 0).length;
}
