import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js';
import { PIECE_VALUES } from '@/lib/config';

export function pieceValue(piece: PieceSymbol | string | undefined | null): number {
  if (!piece) return 0;
  return (PIECE_VALUES as Record<string, number>)[piece] ?? 0;
}

/**
 * Static exchange evaluation (SEE).
 *
 * Returns the material result, in pawns, for the side to move if both sides
 * capture on `square`, cheapest legal attacker first, and each side is free
 * to stop. Positive means the side to move wins material.
 */
export function see(chess: Chess, square: Square): number {
  return seeInternal(chess, square, 0);
}

const MAX_SEE_DEPTH = 24;

function seeInternal(chess: Chess, square: Square, depth: number): number {
  if (depth >= MAX_SEE_DEPTH) return 0;

  const captures = chess
    .moves({ verbose: true })
    .filter((move) => move.to === square && move.captured !== undefined)
    .sort((a, b) => pieceValue(a.piece) - pieceValue(b.piece));

  if (captures.length === 0) return 0;

  let best = 0; // Each side is free to stop.
  for (const capture of captures) {
    const gained = pieceValue(capture.captured);
    const next = applyMove(chess, capture);
    const reply = seeInternal(next, square, depth + 1);
    const result = gained - reply;
    if (result > best) best = result;
    // The cheapest attacker is tried first. If even the cheapest attacker
    // cannot win material, a more expensive attacker will not do better.
    if (best > 0) break;
  }
  return best;
}

function applyMove(chess: Chess, move: Move): Chess {
  const next = new Chess(chess.fen());
  next.move({ from: move.from, to: move.to, promotion: move.promotion });
  return next;
}

/** Piece on a square after a move, or null. */
export function pieceAt(fen: string, square: string): { type: PieceSymbol; color: 'w' | 'b' } | null {
  const chess = new Chess(fen);
  return chess.get(square as Square) ?? null;
}

export function squareIsAttackedBy(chess: Chess, square: Square, color: 'w' | 'b'): boolean {
  return chess.isAttacked(square, color);
}

export function otherColor(color: 'w' | 'b'): 'w' | 'b' {
  return color === 'w' ? 'b' : 'w';
}
