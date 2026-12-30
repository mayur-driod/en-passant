import { GOAL_TITLES, computeHabitFingerprint, sortedAnalysedEntries, type AnalysedEntry } from '@/lib/analysis/insights';
import { WEEKLY_GOAL_CONFIG } from '@/lib/config';
import type { WeeklyGoalRecord } from '@/lib/types';

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Local Monday 00:00 of the week containing `now`. */
export function weekStartFor(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  const day = date.getDay(); // 0 Sun … 6 Sat
  const daysSinceMonday = (day + 6) % 7;
  date.setDate(date.getDate() - daysSinceMonday);
  return date.getTime();
}

export function weekEndFor(now: number): number {
  return weekStartFor(now) + WEEK_MS;
}

function userMovesCount(entry: AnalysedEntry): number {
  return entry.analysis.moves.filter((move) => move.color === entry.game.userColor).length;
}

function hasHabit(entry: AnalysedEntry, motif: string): boolean {
  return entry.analysis.moves.some(
    (move) =>
      move.color === entry.game.userColor &&
      move.findings.some(
        (finding) =>
          finding.motif === motif && (finding.side === 'leftBehind' || finding.side === 'passedBy'),
      ),
  );
}

function qualifies(entry: AnalysedEntry): boolean {
  if (entry.analysis.status !== 'complete') return false;
  return userMovesCount(entry) >= WEEKLY_GOAL_CONFIG.minRelevantMoves;
}

/**
 * Generate a weekly goal only if there is at least one sufficient habit and no
 * active/dismissed goal for the current week exists. Historical goals are kept.
 */
export function generateWeeklyGoal(
  entries: AnalysedEntry[],
  existing: WeeklyGoalRecord[],
  options: { userKey: string; now: number },
): WeeklyGoalRecord | null {
  const { userKey, now } = options;
  const start = weekStartFor(now);
  const existingForWeek = existing.find((goal) => goal.userKey === userKey && goal.weekStart === start);
  if (existingForWeek) return existingForWeek;

  const sorted = sortedAnalysedEntries(entries);
  const fingerprint = computeHabitFingerprint(sorted);
  const top = fingerprint.habits[0];
  if (!fingerprint.unlocked || !top) return null;

  // Baseline: clean rate over the previous analysed games before this week's goal.
  const window = sorted.slice(0, WEEKLY_GOAL_CONFIG.maxQualifyingGames);
  const clean = window.filter((entry) => !hasHabit(entry, top.motif)).length;
  const id = `${userKey}:${start}:${top.motif}`;
  return {
    id,
    userKey,
    motif: top.motif,
    title: `${GOAL_TITLES[top.motif] ?? 'Stay clean'} in ${WEEKLY_GOAL_CONFIG.targetGames} games`,
    evidenceWindow: {
      analysedGames: fingerprint.analysedGames,
      cases: top.count,
      affectedGames: top.games,
    },
    targetGames: WEEKLY_GOAL_CONFIG.targetGames,
    completedGameIds: [],
    failedGameIds: [],
    weekStart: start,
    weekEnd: start + WEEK_MS,
    baselineCleanGames: clean,
    baselineWindowGames: window.length,
    status: 'active',
    createdAt: now,
    updatedAt: now,
    version: WEEKLY_GOAL_CONFIG.version,
  };
}

export interface WeeklyGoalProgress {
  goal: WeeklyGoalRecord;
  eligibleGames: number;
  completedGames: number;
  failedGames: number;
  remaining: number;
  percent: number;
  expired: boolean;
  evidence: {
    gameId: string;
    outcome: 'clean' | 'habit';
    completedAt: number;
  }[];
}

/**
 * Recompute progress from newly analysed games inside the goal's week window.
 * Only games completed after the goal was created and not already evaluated
 * count; duplicates and unanalysed imports are ignored. Terminal statuses keep
 * their history.
 */
export function updateWeeklyGoal(
  goal: WeeklyGoalRecord,
  entries: AnalysedEntry[],
  now: number,
): WeeklyGoalRecord {
  if (goal.status === 'dismissed') return goal;
  const completedIds = new Set(goal.completedGameIds);
  const failedIds = new Set(goal.failedGameIds);
  for (const entry of sortedAnalysedEntries(entries)) {
    if (entry.game.id === '') continue;
    if (entry.game.userKey !== goal.userKey) continue;
    if (!qualifies(entry)) continue;
    const when = entry.analysis.completedAt ?? entry.analysis.updatedAt ?? entry.game.endTime;
    if (when < goal.createdAt || when > goal.weekEnd) continue;
    if (completedIds.has(entry.game.id) || failedIds.has(entry.game.id)) continue;
    if (hasHabit(entry, goal.motif)) failedIds.add(entry.game.id);
    else completedIds.add(entry.game.id);
  }
  const completedGameIds = [...completedIds];
  const failedGameIds = [...failedIds];
  const expired = now > goal.weekEnd && goal.status === 'active';
  let status: WeeklyGoalRecord['status'] = goal.status;
  if (goal.status === 'active') {
    if (completedGameIds.length >= goal.targetGames) status = 'completed';
    else if (now > goal.weekEnd) status = 'expired';
  }
  void expired;
  const changed =
    status !== goal.status ||
    completedGameIds.length !== goal.completedGameIds.length ||
    failedGameIds.length !== goal.failedGameIds.length;
  if (!changed) return goal;
  return {
    ...goal,
    completedGameIds,
    failedGameIds,
    status,
    updatedAt: now,
  };
}

export function dismissWeeklyGoal(goal: WeeklyGoalRecord, now: number): WeeklyGoalRecord {
  if (goal.status === 'dismissed') return goal;
  return { ...goal, status: 'dismissed', updatedAt: now };
}

export function summarizeWeeklyGoal(goal: WeeklyGoalRecord, entries: AnalysedEntry[], now: number): WeeklyGoalProgress {
  const updated = updateWeeklyGoal(goal, entries, now);
  const evidence: WeeklyGoalProgress['evidence'] = [];
  const seen = new Map<string, { gameId: string; outcome: 'clean' | 'habit'; completedAt: number }>();
  for (const entry of sortedAnalysedEntries(entries)) {
    const when = entry.analysis.completedAt ?? entry.analysis.updatedAt ?? entry.game.endTime;
    const outcome = updated.completedGameIds.includes(entry.game.id)
      ? ('clean' as const)
      : updated.failedGameIds.includes(entry.game.id)
        ? ('habit' as const)
        : null;
    if (!outcome) continue;
    const previous = seen.get(entry.game.id);
    if (!previous || when < previous.completedAt) {
      seen.set(entry.game.id, { gameId: entry.game.id, outcome, completedAt: when });
    }
  }
  evidence.push(...seen.values());
  evidence.sort((a, b) => b.completedAt - a.completedAt || a.gameId.localeCompare(b.gameId));
  const completedGames = updated.completedGameIds.length;
  const failedGames = updated.failedGameIds.length;
  return {
    goal: updated,
    eligibleGames: completedGames + failedGames,
    completedGames,
    failedGames,
    remaining: Math.max(0, updated.targetGames - completedGames),
    percent: Math.min(100, Math.round((completedGames / updated.targetGames) * 100)),
    expired: now > updated.weekEnd || updated.status === 'expired',
    evidence,
  };
}
