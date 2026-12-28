import { Chess } from 'chess.js';

export type Phase = 'opening' | 'middlegame' | 'endgame';

export const PHASES: Phase[] = ['opening', 'middlegame', 'endgame'];

export const PHASE_LABELS: Record<Phase, string> = {
  opening: 'Opening',
  middlegame: 'Middlegame',
  endgame: 'Endgame',
};

const ENDGAME_NON_PAWN_MATERIAL = 12;
const ENDGAME_WITHOUT_QUEENS_MATERIAL = 20;

/**
 * Deterministic, explainable phase split:
 * - opening: first 16 plies (8 moves each);
 * - endgame: 12 or fewer points of non-pawn material left (or 20 with no queens);
 * - middlegame: everything else.
 */
export function phaseForPosition(ply: number, fen: string): Phase {
  if (ply <= 16) return 'opening';
  let nonPawnMaterial = 0;
  let queens = 0;
  try {
    const chess = new Chess(fen);
    for (const row of chess.board()) {
      for (const cell of row) {
        if (!cell || cell.type === 'p' || cell.type === 'k') continue;
        if (cell.type === 'n' || cell.type === 'b') nonPawnMaterial += 3;
        else if (cell.type === 'r') nonPawnMaterial += 5;
        else if (cell.type === 'q') {
          nonPawnMaterial += 9;
          queens += 1;
        }
      }
    }
  } catch {
    return 'middlegame';
  }
  if (nonPawnMaterial <= ENDGAME_NON_PAWN_MATERIAL) return 'endgame';
  if (queens === 0 && nonPawnMaterial <= ENDGAME_WITHOUT_QUEENS_MATERIAL) return 'endgame';
  return 'middlegame';
}
