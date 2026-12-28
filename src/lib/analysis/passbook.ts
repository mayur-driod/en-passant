import { PASSBOOK_CONFIG } from '@/lib/config';
import { buildCoachScript, buildPuzzleLesson, pickFinding } from '@/lib/coach/script';
import { sameUci } from './classify';
import { uciToSan } from './parseGame';
import { winPercent } from './winPercent';
import type { Analysis, Box, Color, Motif, MoveReview, Puzzle, PuzzleResult, StoredGame } from '@/lib/types';

export const DAY_MS = 24 * 60 * 60 * 1000;

export function puzzleId(gameId: string, ply: number): string {
  return `${gameId}:${ply}`;
}

/**
 * Save a position when loss ≥ 10, the best move is at least 10 win% points
 * better than the second line, the user made the move, and it is not already saved.
 */
export function isPassbookCandidate(game: StoredGame, analysis: Analysis, move: MoveReview): boolean {
  if (analysis.status !== 'complete') return false;
  if (move.color !== game.userColor) return false;
  if (move.loss < PASSBOOK_CONFIG.minLoss) return false;
  const before = analysis.positions[move.ply - 1];
  if (!before || before.lines.length < 2) return false;
  const bestUci = before.lines[0]?.pv[0];
  if (!bestUci) return false;
  if (sameUci(bestUci, move.uci)) return false;
  const bestWin = winPercent(before.lines[0].score, move.color);
  const secondWin = winPercent(before.lines[1].score, move.color);
  return bestWin - secondWin >= PASSBOOK_CONFIG.minBestGap;
}

/** Build fresh (box 1, due now) puzzles from a completed analysis. */
export function buildPuzzlesForGame(game: StoredGame, analysis: Analysis, now: number = Date.now()): Puzzle[] {
  if (analysis.status !== 'complete') return [];
  const puzzles: Puzzle[] = [];

  for (const move of analysis.moves) {
    if (!isPassbookCandidate(game, analysis, move)) continue;
    const before = analysis.positions[move.ply - 1];
    const after = analysis.positions[move.ply];
    if (!before || !after) continue;
    const bestUci = before.lines[0]?.pv[0];
    if (!bestUci) continue;

    const script = buildCoachScript({ move, positions: analysis.positions, tone: 'gentle' });
    if (script.kind === 'caughtIt') continue;
    const side = script.kind;
    const finding = pickFinding(move.findings.filter((item) => item.side === side));
    const motif: Motif = finding?.motif ?? 'unknown';
    const bestSan = uciToSan(before.fen, bestUci) ?? bestUci;
    const lesson = buildPuzzleLesson(script);

    puzzles.push({
      id: puzzleId(game.id, move.ply),
      userKey: game.userKey,
      gameId: game.id,
      ply: move.ply,
      fen: before.fen,
      userColor: game.userColor as Color,
      solutionUci: bestUci,
      solutionSan: bestSan,
      playedUci: move.uci,
      playedSan: move.san,
      loss: move.loss,
      side,
      motif,
      proof: finding?.proof ?? [],
      proofFen: side === 'passedBy' ? before.fen : after.fen,
      squares: finding?.squares ?? [],
      pieces: finding?.pieces ?? [],
      lesson,
      box: 1,
      dueAt: now,
      createdAt: now,
      updatedAt: now,
      attempts: 0,
      correctCount: 0,
    });
  }

  return puzzles;
}

/** Intervals: 1, 3, 7, 16, 35 days for boxes 1–5. */
export function intervalDaysForBox(box: Box): number {
  return PASSBOOK_CONFIG.intervalsDays[Math.max(0, Math.min(4, box - 1))];
}

export function dueAtForBox(box: Box, now: number): number {
  return now + intervalDaysForBox(box) * DAY_MS;
}

export function nextBoxAfterCorrect(box: Box): Box {
  return Math.min(5, box + 1) as Box;
}

/**
 * Correct moves up a box; wrong or revealed returns to box 1.
 * The next due date follows the new box's interval.
 */
export function gradePuzzle(puzzle: Puzzle, result: PuzzleResult, now: number = Date.now()): Puzzle {
  const correct = result === 'correct';
  const nextBox: Box = correct ? nextBoxAfterCorrect(puzzle.box) : 1;
  return {
    ...puzzle,
    box: nextBox,
    dueAt: dueAtForBox(nextBox, now),
    attempts: puzzle.attempts + 1,
    correctCount: puzzle.correctCount + (correct ? 1 : 0),
    lastResult: result,
    lastAttemptAt: now,
    updatedAt: now,
  };
}

export function startOfLocalDay(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function endOfLocalDay(now: number): number {
  const date = new Date(now);
  date.setHours(23, 59, 59, 999);
  return date.getTime();
}

export function reviewedTodayCount(puzzles: Puzzle[], now: number): number {
  const start = startOfLocalDay(now);
  const end = endOfLocalDay(now);
  return puzzles.filter((puzzle) => {
    const at = puzzle.lastAttemptAt;
    return at !== undefined && at >= start && at <= end;
  }).length;
}

export function dailyRemaining(puzzles: Puzzle[], now: number): number {
  return Math.max(0, PASSBOOK_CONFIG.dailyLimit - reviewedTodayCount(puzzles, now));
}

/** Up to 10 due puzzles a day, oldest due first. */
export function duePuzzles(puzzles: Puzzle[], now: number = Date.now()): Puzzle[] {
  const remaining = dailyRemaining(puzzles, now);
  if (remaining <= 0) return [];
  return puzzles
    .filter((puzzle) => puzzle.dueAt <= now)
    .sort((a, b) => a.dueAt - b.dueAt || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .slice(0, remaining);
}

export function nextDueAt(puzzles: Puzzle[], now: number = Date.now()): number | null {
  const upcoming = puzzles
    .map((puzzle) => puzzle.dueAt)
    .filter((due) => due > now)
    .sort((a, b) => a - b);
  return upcoming[0] ?? null;
}
