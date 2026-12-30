import { MOTIF_HABIT_LABELS } from '@/lib/config';
import type { Analysis, Finding, StoredGame } from '@/lib/types';

export interface CoachAttemptRecord {
  ply: number;
  outcome: 'correct' | 'wrong' | 'revealed' | 'skipped';
  hintsUsed: number;
}

export interface LearningRecap {
  /** One verified strength, or a neutral statement when none qualifies. */
  strength: string;
  /** One recurring pattern only when supported by enough verified cases. */
  pattern: string;
  /** Concrete next action with an optional route. */
  nextAction: { label: string; href?: string; description: string };
  attempted: number;
  correct: number;
  revealed: number;
  hintsUsed: number;
  moments: { ply: number; san: string; outcome: CoachAttemptRecord['outcome']; motif?: string }[];
  /** Minimum sample was not met, so pattern text is a safe fallback. */
  limitedEvidence: boolean;
}

const POSITIVE_BADGES = new Set(['best', 'great', 'brilliant']);

/**
 * Build the Coach-mode recap strictly from verified findings and the learner's
 * own answers. Strength is only claimed when supported by reviewed moves;
 * patterns only when at least two verified instances exist in the game.
 */
export function buildLearningRecap(args: {
  game: StoredGame;
  analysis: Analysis;
  attempts: CoachAttemptRecord[];
}): LearningRecap {
  const { game, analysis, attempts } = args;
  const userMoves = analysis.moves.filter((move) => move.color === game.userColor);
  const positive = userMoves.filter((move) => POSITIVE_BADGES.has(move.badge));
  const accuracy = Math.round(analysis.accuracy[game.userColor] ?? 0);

  const attempted = attempts.length;
  const correct = attempts.filter((attempt) => attempt.outcome === 'correct').length;
  const revealed = attempts.filter((attempt) => attempt.outcome === 'revealed').length;
  const hintsUsed = attempts.reduce((sum, attempt) => sum + attempt.hintsUsed, 0);

  let strength: string;
  const bestPositive = positive[0];
  if (positive.length >= 3) {
    strength = `You found ${positive.length} strong moves, including ${bestPositive.san} (move ${Math.ceil(bestPositive.ply / 2)}).`;
  } else if (bestPositive) {
    strength = `You found a strong move: ${bestPositive.san} on move ${Math.ceil(bestPositive.ply / 2)}.`;
  } else if (accuracy >= 70) {
    strength = `You played accurately (${accuracy}% in this game).`;
  } else {
    strength = 'You finished the review — that counts as a strength. Next time, look for one forcing move first.';
  }

  // Recurring issue: count leftBehind/passedBy findings on the user's moves.
  const motifCounts = new Map<string, { count: number; plies: number[] }>();
  for (const move of userMoves) {
    for (const finding of move.findings) {
      if (finding.side === 'caughtIt' || finding.motif === 'unknown') continue;
      const record = motifCounts.get(finding.motif) ?? { count: 0, plies: [] };
      record.count += 1;
      if (record.plies.length < 1) record.plies.push(move.ply);
      motifCounts.set(finding.motif, record);
    }
  }
  const top = [...motifCounts.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))[0];
  const limitedEvidence = !top || top[1].count < 2;
  let pattern: string;
  let nextAction: LearningRecap['nextAction'];

  if (top && top[1].count >= 2) {
    const label = (MOTIF_HABIT_LABELS[top[0]] ?? top[0]).toLowerCase();
    pattern = `Recurring pattern: ${label} (${top[1].count} verified cases in this game).`;
    nextAction = {
      label: 'Practise this pattern in your Passbook',
      href: '/train',
      description: `Review the saved puzzles tagged ${label}.`,
    };
  } else if (top) {
    pattern = `One verified slip to watch: ${(MOTIF_HABIT_LABELS[top[0]] ?? top[0]).toLowerCase()} (1 case in this game). One case is not a trend yet.`;
    nextAction = {
      label: 'Replay the turning point',
      href: `/review/${game.id}?ply=${top[1].plies[0]}`,
      description: 'Step back through the position and try the alternative before moving on.',
    };
  } else {
    pattern = 'No verified recurring pattern in this game. Keep reviewing to build a reliable picture.';
    nextAction = {
      label: 'Review another game',
      href: `/u/${game.userKey}`,
      description: 'Habits need at least five analysed games to become visible.',
    };
  }

  if (attempted > 0 && revealed > 0) {
    nextAction = {
      label: 'Replay the moments you revealed',
      href: '/train',
      description: 'Revealed moments are saved to your Passbook so you can retry them later.',
    };
  }

  const moments = attempts.map((attempt) => {
    const move = analysis.moves[attempt.ply - 1];
    const finding: Finding | undefined = move?.findings.find(
      (item) => item.side === 'leftBehind' || item.side === 'passedBy',
    );
    return {
      ply: attempt.ply,
      san: move?.san ?? '',
      outcome: attempt.outcome,
      motif: finding?.motif,
    };
  });

  return {
    strength,
    pattern,
    nextAction,
    attempted,
    correct,
    revealed,
    hintsUsed,
    moments,
    limitedEvidence,
  };
}
