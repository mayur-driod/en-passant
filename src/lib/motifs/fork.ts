import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import type { FindingSide } from '@/lib/types';
import { proofPrefix, walkLine, type LineStep } from './line';
import { pieceValue, see } from './see';
import type { DetectorOutput } from './types';

interface ForkTarget {
  square: Square;
  type: PieceSymbol;
  isKing: boolean;
  value: number;
}

function other(color: Color): Color {
  return color === 'w' ? 'b' : 'w';
}

/** Opponent pieces currently attacked by `attackerSquare`, with fork qualifiers. */
function findForkTargets(after: Chess, attackerSquare: Square, attackerType: PieceSymbol, actorColor: Color): ForkTarget[] {
  const opponent = other(actorColor);
  const attackerValue = pieceValue(attackerType);
  const targets: ForkTarget[] = [];

  for (const row of after.board()) {
    for (const cell of row) {
      if (!cell || cell.color !== opponent) continue;
      const attackers = after.attackers(cell.square, actorColor);
      if (!attackers.includes(attackerSquare)) continue;

      const isKing = cell.type === 'k';
      const defenders = after.attackers(cell.square, opponent);
      const isUndefended = defenders.length === 0 && !isKing;
      const isMoreValuable = !isKing && pieceValue(cell.type) > attackerValue;
      if (isKing || isUndefended || isMoreValuable) {
        targets.push({
          square: cell.square,
          type: cell.type,
          isKing,
          value: pieceValue(cell.type),
        });
      }
    }
  }

  targets.sort((a, b) => {
    if (a.isKing !== b.isKing) return a.isKing ? -1 : 1;
    return b.value - a.value;
  });
  return targets;
}

function appliesLaterInLine(steps: LineStep[], afterIndex: number, targetSquares: Square[]): boolean {
  for (const step of steps.slice(afterIndex + 1)) {
    if (!step.actor || !step.move.captured) continue;
    if (!targetSquares.includes(step.move.to as Square)) continue;
    const before = new Chess(step.before);
    if (see(before, step.move.to as Square) > 0) return true;
  }
  return false;
}

/**
 * If the fork gives check and the supplied line stops there, check every legal
 * reply: if the actor can profitably take a forked target after every reply,
 * the fork forces material gain.
 */
function forcedCheckWinsTarget(after: Chess, actorColor: Color, targets: ForkTarget[]): boolean {
  if (!after.inCheck()) return false;
  const nonKingTargets = targets.filter((target) => !target.isKing);
  if (nonKingTargets.length === 0) return false;

  const replies = after.moves({ verbose: true });
  if (replies.length === 0) return false;

  for (const reply of replies) {
    const next = new Chess(after.fen());
    next.move({ from: reply.from, to: reply.to, promotion: reply.promotion });
    let winsOne = false;
    for (const target of nonKingTargets) {
      const piece = next.get(target.square);
      if (!piece || piece.color !== other(actorColor)) continue;
      if (see(next, target.square) > 0) {
        winsOne = true;
        break;
      }
    }
    if (!winsOne) return false;
  }
  return true;
}

/**
 * fork — after a move, that piece attacks two or more targets (king, or a
 * piece worth more than it, or undefended), and material is won later in the
 * line.
 */
export function detectFork(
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
    const attackerSquare = step.move.to as Square;
    const attacker = after.get(attackerSquare);
    if (!attacker || attacker.color !== actorColor) continue;

    const targets = findForkTargets(after, attackerSquare, attacker.type, actorColor);
    if (targets.length < 2) continue;

    const targetSquares = targets.map((target) => target.square);
    const provenByLine = appliesLaterInLine(steps, step.index, targetSquares);
    const provenByCheck = step.index === steps.length - 1 && forcedCheckWinsTarget(after, actorColor, targets);
    if (!provenByLine && !provenByCheck) continue;

    results.push({
      motif: 'fork',
      side,
      squares: [attackerSquare, ...targetSquares],
      pieces: [step.move.promotion ?? attacker.type, ...targets.map((target) => target.type)],
      proof: proofPrefix(line, step.index),
    });
    break;
  }

  return results;
}
