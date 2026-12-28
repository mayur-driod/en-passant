import { Chess, type Color, type Move } from 'chess.js';
import { COACH_CONFIG } from '@/lib/config';

export interface LineStep {
  /** 0-based index in the (truncated) line. */
  index: number;
  uci: string;
  mover: Color;
  actor: boolean;
  before: string;
  after: string;
  move: Move;
}

/**
 * Walk up to the first 6 plies of a UCI line from `fen`. Stops at the first
 * illegal move or finished position, so detectors never touch invalid data.
 */
export function walkLine(
  fen: string,
  line: string[],
  actorColor: Color,
  maxPlies: number = COACH_CONFIG.proofPlies,
): LineStep[] {
  const steps: LineStep[] = [];
  const chess = new Chess(fen);
  for (let index = 0; index < Math.min(line.length, maxPlies); index += 1) {
    const uci = line[index];
    if (!uci || uci.length < 4) break;
    if (chess.isGameOver()) break;
    const before = chess.fen();
    let move: Move;
    try {
      move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
    } catch {
      break;
    }
    if (!move) break;
    steps.push({
      index,
      uci,
      mover: move.color,
      actor: move.color === actorColor,
      before,
      after: chess.fen(),
      move,
    });
  }
  return steps;
}

export function proofPrefix(line: string[], index: number): string[] {
  return line.slice(0, index + 1);
}

export function squareRank(square: string): number {
  return Number(square[1]);
}

export function squareFile(square: string): number {
  return square.charCodeAt(0) - 96;
}

export function squareName(file: number, rank: number): string {
  return `${String.fromCharCode(96 + file)}${rank}`;
}
