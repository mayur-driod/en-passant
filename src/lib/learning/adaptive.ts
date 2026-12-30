import { PRACTICE_CONFIG } from '@/lib/config';
import { duePuzzles, dailyRemaining, DAY_MS, gradePuzzle, reviewedTodayCount } from '@/lib/analysis/passbook';
import type { Puzzle, PuzzleResult } from '@/lib/types';

export interface AdaptiveQueueContext {
  now: number;
  /** Active weekly goal motif, if any. */
  goalMotif?: string;
  /** Passbook ids that failed inside the recent window. */
  recentFailureIds?: string[];
}

export interface RankedPuzzle {
  puzzle: Puzzle;
  score: number;
  reasons: ('overdue' | 'recent-failure' | 'goal-motif' | 'low-box')[];
}

/**
 * Rank currently due puzzles for presentation without changing spaced-repetition
 * intervals or the daily limit. Overdue items, recent failures, goal-linked
 * motifs and lower boxes come first; ties keep V1 due-date order.
 */
export function rankPracticeQueue(puzzles: Puzzle[], context: AdaptiveQueueContext): RankedPuzzle[] {
  const due = duePuzzles(puzzles, context.now);
  const recentFailures = new Set(context.recentFailureIds ?? []);
  const recentCutoff = context.now - PRACTICE_CONFIG.recentFailureDays * DAY_MS;
  const ranked = due.map((puzzle) => {
    let score = 0;
    const reasons: RankedPuzzle['reasons'] = [];
    if (context.now - puzzle.dueAt >= PRACTICE_CONFIG.overdueBoostMs) {
      score += PRACTICE_CONFIG.overdueBoost * Math.min(3, Math.floor((context.now - puzzle.dueAt) / PRACTICE_CONFIG.overdueBoostMs));
      reasons.push('overdue');
    }
    if (
      recentFailures.has(puzzle.id) ||
      (puzzle.lastResult !== undefined &&
        puzzle.lastResult !== 'correct' &&
        (puzzle.lastAttemptAt ?? 0) >= recentCutoff)
    ) {
      score += PRACTICE_CONFIG.failureBoost;
      reasons.push('recent-failure');
    }
    if (context.goalMotif && puzzle.motif === context.goalMotif) {
      score += PRACTICE_CONFIG.goalMotifBoost;
      reasons.push('goal-motif');
    }
    if (puzzle.box <= 2) {
      score += 3 - puzzle.box;
      reasons.push('low-box');
    }
    return { puzzle, score, reasons };
  });
  return ranked.sort(
    (a, b) =>
      b.score - a.score ||
      a.puzzle.dueAt - b.puzzle.dueAt ||
      a.puzzle.createdAt - b.puzzle.createdAt ||
      a.puzzle.id.localeCompare(b.puzzle.id),
  );
}

/**
 * Apply an optional self-confidence reflection. This never affects correctness
 * or the spaced-repetition box; it is stored separately for later reflection.
 */
export function applyConfidenceReflection(puzzle: Puzzle, confidence: NonNullable<Puzzle['confidence']>): Puzzle {
  return { ...puzzle, confidence };
}

/** Recent failed puzzle ids from the store, used by the adaptive ordering. */
export function recentFailedPuzzleIds(puzzles: Puzzle[], now: number): string[] {
  const cutoff = now - PRACTICE_CONFIG.recentFailureDays * DAY_MS;
  return puzzles
    .filter(
      (puzzle) =>
        puzzle.lastResult !== undefined &&
        puzzle.lastResult !== 'correct' &&
        (puzzle.lastAttemptAt ?? 0) >= cutoff,
    )
    .map((puzzle) => puzzle.id);
}

/** Re-exported V1 helpers used by the training screen, unchanged. */
export { duePuzzles, gradePuzzle, reviewedTodayCount, dailyRemaining };
export type { PuzzleResult };
