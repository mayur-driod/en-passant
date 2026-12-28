import { KEY_MOMENT_CONFIG } from '@/lib/config';
import type { Badge, Color, MoveReview } from '@/lib/types';

export function isProblemBadge(badge: Badge): boolean {
  return badge === 'inaccuracy' || badge === 'mistake' || badge === 'blunder' || badge === 'missedWin';
}

export function isCaughtItBadge(badge: Badge): boolean {
  return badge === 'brilliant' || badge === 'great' || badge === 'best';
}

const QUALITY: Partial<Record<Badge, number>> = {
  brilliant: 3,
  great: 2,
  best: 1,
};

export interface KeyMomentCandidate {
  ply: number;
  loss: number;
  quality: number;
  badge: Badge;
}

/**
 * Pick 3–6 key moments (build spec §6.5):
 * - Candidates: the user's moves with loss ≥ 10 or missedWin, plus great and brilliant.
 * - Sort problems by loss, keep up to 5, add 1 best Caught It, show in game order.
 * - If there are no problems, show up to 3 strong moments from a clean game.
 */
export function selectKeyMoments(moves: MoveReview[], userColor: Color): number[] {
  const userMoves = moves.filter((move) => move.color === userColor);

  const problems = userMoves
    .filter((move) => isProblemBadge(move.badge) || move.loss >= KEY_MOMENT_CONFIG.minLoss)
    .map<KeyMomentCandidate>((move) => ({ ply: move.ply, loss: move.loss, quality: 0, badge: move.badge }))
    .sort((a, b) => b.loss - a.loss || a.ply - b.ply)
    .slice(0, KEY_MOMENT_CONFIG.maxProblems);

  const caught = userMoves
    .filter((move) => isCaughtItBadge(move.badge))
    .map<KeyMomentCandidate>((move) => ({
      ply: move.ply,
      loss: move.loss,
      quality: QUALITY[move.badge] ?? 0,
      badge: move.badge,
    }))
    .sort((a, b) => b.quality - a.quality || a.ply - b.ply);

  if (problems.length === 0) {
    return caught
      .slice(0, KEY_MOMENT_CONFIG.cleanCaughtItLimit)
      .map((candidate) => candidate.ply)
      .sort((a, b) => a - b);
  }

  const chosen = new Set<number>(problems.map((problem) => problem.ply));
  const bestCaught = caught.find((candidate) => !chosen.has(candidate.ply));
  if (bestCaught) chosen.add(bestCaught.ply);
  return [...chosen].sort((a, b) => a - b);
}

export function isCleanGame(moves: MoveReview[], userColor: Color): boolean {
  return !moves.some((move) => move.color === userColor && (isProblemBadge(move.badge) || move.loss >= KEY_MOMENT_CONFIG.minLoss));
}

export type MomentKind = 'passedBy' | 'leftBehind' | 'caughtIt';

export function momentKind(move: MoveReview): MomentKind {
  if (isCaughtItBadge(move.badge)) return 'caughtIt';
  const hasPassedBy = move.findings.some((finding) => finding.side === 'passedBy');
  const hasLeftBehind = move.findings.some((finding) => finding.side === 'leftBehind');
  if (move.badge === 'missedWin' && hasPassedBy) return 'passedBy';
  if (hasLeftBehind) return 'leftBehind';
  if (hasPassedBy) return 'passedBy';
  return 'leftBehind';
}
