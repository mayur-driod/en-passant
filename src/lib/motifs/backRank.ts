import { Chess, type Square } from 'chess.js';
import type { FindingSide } from '@/lib/types';
import { proofPrefix, squareFile, squareName, squareRank, walkLine } from './line';
import type { DetectorOutput } from './types';

/**
 * backRank — mate or check by a rook or queen on the king's home rank, with
 * the king's forward squares filled by its own pawns.
 */
export function detectBackRank(
  fen: string,
  line: string[],
  actorColor: 'w' | 'b',
  side: FindingSide,
): DetectorOutput[] {
  const steps = walkLine(fen, line, actorColor);
  const results: DetectorOutput[] = [];

  for (const step of steps) {
    if (!step.actor) continue;
    const after = new Chess(step.after);
    if (!after.inCheck()) continue;

    const loser = step.mover === 'w' ? 'b' : 'w';
    const homeRank = loser === 'b' ? 8 : 1;
    const forwardRank = loser === 'b' ? 7 : 2;
    const kingSquare = after.findPiece({ type: 'k', color: loser })[0];
    if (!kingSquare) continue;
    if (squareRank(kingSquare) !== homeRank) continue;

    const attacker = after.get(step.move.to as Square);
    if (!attacker || attacker.color !== actorColor || !['r', 'q'].includes(attacker.type)) continue;
    if (squareRank(step.move.to) !== homeRank) continue;
    if (squareRank(kingSquare) !== squareRank(step.move.to)) continue;

    // The rook or queen must hit the king along the home rank with a clear path.
    const fromFile = squareFile(step.move.to);
    const toFile = squareFile(kingSquare);
    if (fromFile === toFile) continue;
    const low = Math.min(fromFile, toFile);
    const high = Math.max(fromFile, toFile);
    let clear = true;
    for (let file = low + 1; file < high; file += 1) {
      if (after.get(squareName(file, homeRank) as Square)) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;

    // Forward squares (king file and the adjacent files inside the board)
    // must all be filled by the king's own pawns.
    const kingFile = squareFile(kingSquare);
    const forwardSquares: string[] = [];
    let walledIn = true;
    for (let file = Math.max(1, kingFile - 1); file <= Math.min(8, kingFile + 1); file += 1) {
      const square = squareName(file, forwardRank) as Square;
      const piece = after.get(square);
      forwardSquares.push(square);
      if (!piece || piece.color !== loser || piece.type !== 'p') {
        walledIn = false;
        break;
      }
    }
    if (!walledIn) continue;

    results.push({
      motif: 'backRank',
      side,
      squares: [kingSquare, step.move.to, ...forwardSquares],
      pieces: ['k', step.move.promotion ?? step.move.piece, ...forwardSquares.map(() => 'p')],
      proof: proofPrefix(line, step.index),
    });
    break;
  }

  return results;
}
