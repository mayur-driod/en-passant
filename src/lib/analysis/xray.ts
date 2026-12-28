import { Chess, type Square } from 'chess.js';
import type { Color } from '@/lib/types';
import { pieceValue, see } from '@/lib/motifs/see';

export type XrayKind = 'danger' | 'good' | 'contested';

export interface XrayPiece {
  square: string;
  piece: string;
  color: Color;
  kind: XrayKind;
}

function seeFor(chess: Chess, square: Square, color: Color): number {
  const parts = chess.fen().split(' ');
  parts[1] = color;
  parts[3] = '-';
  try {
    const copy = new Chess(parts.join(' '));
    // A side can only capture with its own pieces; flip the turn if needed.
    if (copy.turn() !== color) return 0;
    return see(copy, square);
  } catch {
    return 0;
  }
}

/**
 * Threat x-ray (F11), from `userColor`'s point of view:
 * - danger (red): one of your pieces where the opponent's SEE is > 0;
 * - good (green): one of theirs where your SEE is > 0;
 * - contested (amber): a piece attacked and defended equally often.
 */
export function computeXray(fen: string, userColor: Color): XrayPiece[] {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return [];
  }
  const opponent: Color = userColor === 'w' ? 'b' : 'w';
  const board = chess.board();
  const result: XrayPiece[] = [];

  for (const row of board) {
    for (const cell of row) {
      if (!cell) continue;
      const square = cell.square as Square;
      const attackers = chess.attackers(square, opponent);
      const defenders = chess.attackers(square, userColor);
      const attackerSide: Color = cell.color === userColor ? opponent : userColor;
      const attackerSee = seeFor(chess, square, attackerSide);

      if (cell.color === userColor) {
        if (attackerSee > 0) {
          result.push({ square, piece: cell.type, color: cell.color, kind: 'danger' });
        } else if (attackers.length > 0 && attackers.length === defenders.length) {
          result.push({ square, piece: cell.type, color: cell.color, kind: 'contested' });
        }
      } else {
        if (attackerSee > 0) {
          result.push({ square, piece: cell.type, color: cell.color, kind: 'good' });
        } else if (attackers.length > 0 && attackers.length === defenders.length) {
          result.push({ square, piece: cell.type, color: cell.color, kind: 'contested' });
        }
      }
    }
  }

  const order: Record<XrayKind, number> = { danger: 0, contested: 1, good: 2 };
  return result.sort(
    (a, b) =>
      order[a.kind] - order[b.kind] ||
      pieceValue(b.piece) - pieceValue(a.piece) ||
      a.square.localeCompare(b.square),
  );
}
