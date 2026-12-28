import { HABIT_CONFIG, MOTIF_HABIT_LABELS } from '@/lib/config';
import type { Analysis, StoredGame } from '@/lib/types';
import { buildClockReport, type ClockEvent } from './clock';
import { moveAccuracy } from './accuracy';
import { UNKNOWN_OPENING } from './openings';
import { PHASES, PHASE_LABELS, phaseForPosition, type Phase } from './phase';

export interface AnalysedEntry {
  game: StoredGame;
  analysis: Analysis;
}

/** Completed analyses only, newest game first. */
export function sortedAnalysedEntries(entries: AnalysedEntry[]): AnalysedEntry[] {
  return entries
    .filter((entry) => entry.analysis.status === 'complete')
    .sort((a, b) => b.game.endTime - a.game.endTime || a.game.id.localeCompare(b.game.id));
}

export interface HabitExample {
  gameId: string;
  ply: number;
  side: 'leftBehind' | 'passedBy';
}

export interface HabitStat {
  motif: string;
  label: string;
  count: number;
  games: number;
  gameIds: string[];
  examples: HabitExample[];
}

export interface HabitFingerprint {
  unlocked: boolean;
  analysedGames: number;
  needed: number;
  consideredGames: number;
  habits: HabitStat[];
}

/**
 * F8 Habits: over the last 20 analysed games (minimum 5), count leftBehind and
 * passedBy findings by motif, ignoring unknown. Top 3 with count, games
 * affected and example links. A habit needs at least 3 cases.
 */
export function computeHabitFingerprint(entries: AnalysedEntry[]): HabitFingerprint {
  const sorted = sortedAnalysedEntries(entries).slice(0, HABIT_CONFIG.maxGames);
  const analysedGames = sorted.length;
  if (analysedGames < HABIT_CONFIG.minGames) {
    return {
      unlocked: false,
      analysedGames,
      needed: HABIT_CONFIG.minGames,
      consideredGames: analysedGames,
      habits: [],
    };
  }

  const map = new Map<
    string,
    { count: number; gameIds: Set<string>; examples: HabitExample[] }
  >();

  for (const { game, analysis } of sorted) {
    for (const move of analysis.moves) {
      if (move.color !== game.userColor) continue;
      for (const finding of move.findings) {
        if (finding.side === 'caughtIt' || finding.motif === 'unknown') continue;
        const record = map.get(finding.motif) ?? { count: 0, gameIds: new Set<string>(), examples: [] };
        record.count += 1;
        record.gameIds.add(game.id);
        if (record.examples.length < HABIT_CONFIG.top) {
          record.examples.push({ gameId: game.id, ply: move.ply, side: finding.side });
        }
        map.set(finding.motif, record);
      }
    }
  }

  const habits: HabitStat[] = [...map.entries()]
    .map(([motif, record]) => ({
      motif,
      label: MOTIF_HABIT_LABELS[motif] ?? motif,
      count: record.count,
      games: record.gameIds.size,
      gameIds: [...record.gameIds],
      examples: record.examples,
    }))
    .filter((habit) => habit.count >= HABIT_CONFIG.minCases)
    .sort((a, b) => b.count - a.count || b.games - a.games || a.motif.localeCompare(b.motif))
    .slice(0, HABIT_CONFIG.top);

  return {
    unlocked: true,
    analysedGames,
    needed: HABIT_CONFIG.minGames,
    consideredGames: analysedGames,
    habits,
  };
}

export const GOAL_TITLES: Record<string, string> = {
  mate: 'Stay sharp on mate threats',
  backRank: 'No back-rank slips',
  hangingPiece: 'No hanging pieces',
  fork: 'No forks against you',
  pin: 'No pins against you',
  skewer: 'No skewers against you',
  discovered: 'No discovered attacks against you',
  removedDefender: 'No removed-defender tricks',
  trappedPiece: 'No trapped pieces',
  unknown: 'Keep reviewing your games',
};

export interface WeeklyGoal {
  motif: string;
  title: string;
  targetGames: number;
  completedGames: number;
  windowGames: number;
}

/**
 * V2 "One thing this week": turn the top habit into a target and tick off the
 * most recent reviewed games that stayed clean.
 */
export function computeWeeklyGoal(entries: AnalysedEntry[], fingerprint: HabitFingerprint): WeeklyGoal | null {
  const top = fingerprint.habits[0];
  if (!fingerprint.unlocked || !top) return null;
  const sorted = sortedAnalysedEntries(entries).slice(0, HABIT_CONFIG.maxGames);
  const window = sorted.slice(0, HABIT_CONFIG.weeklyTargetGames);
  let completedGames = 0;
  for (const { game, analysis } of window) {
    const hadHabit = analysis.moves.some(
      (move) =>
        move.color === game.userColor &&
        move.findings.some(
          (finding) =>
            finding.motif === top.motif && (finding.side === 'leftBehind' || finding.side === 'passedBy'),
        ),
    );
    if (!hadHabit) completedGames += 1;
  }
  return {
    motif: top.motif,
    title: `${GOAL_TITLES[top.motif] ?? 'Stay clean'} in ${HABIT_CONFIG.weeklyTargetGames} games`,
    targetGames: HABIT_CONFIG.weeklyTargetGames,
    completedGames,
    windowGames: window.length,
  };
}

export interface OpeningStat {
  opening: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  scorePct: number;
  avgAccuracy: number | null;
}

/** Group reviewed games by opening name. Sorted by volume, then score. */
export function computeOpeningStats(entries: AnalysedEntry[], limit = 6): OpeningStat[] {
  const sorted = sortedAnalysedEntries(entries);
  const map = new Map<
    string,
    { games: number; wins: number; draws: number; losses: number; accuracies: number[] }
  >();
  for (const { game, analysis } of sorted) {
    const opening = game.opening || UNKNOWN_OPENING;
    const record = map.get(opening) ?? { games: 0, wins: 0, draws: 0, losses: 0, accuracies: [] };
    record.games += 1;
    if (game.result === 'win') record.wins += 1;
    else if (game.result === 'draw') record.draws += 1;
    else record.losses += 1;
    const accuracy = analysis.accuracy[game.userColor];
    if (Number.isFinite(accuracy) && accuracy > 0) record.accuracies.push(accuracy);
    map.set(opening, record);
  }
  return [...map.entries()]
    .map(([opening, record]) => ({
      opening,
      games: record.games,
      wins: record.wins,
      draws: record.draws,
      losses: record.losses,
      scorePct: Math.round(((record.wins + 0.5 * record.draws) / record.games) * 100),
      avgAccuracy:
        record.accuracies.length > 0
          ? Math.round(
              (record.accuracies.reduce((sum, value) => sum + value, 0) / record.accuracies.length) * 10,
            ) / 10
          : null,
    }))
    .sort((a, b) => b.games - a.games || b.scorePct - a.scorePct || a.opening.localeCompare(b.opening))
    .slice(0, limit);
}

export interface PhaseStat {
  phase: Phase;
  label: string;
  moves: number;
  avgAccuracy: number;
  errors: number;
}

/** User's average move accuracy and error count in each game phase. */
export function computePhaseStats(entries: AnalysedEntry[]): PhaseStat[] {
  const sorted = sortedAnalysedEntries(entries).slice(0, HABIT_CONFIG.maxGames);
  const buckets: Record<Phase, { accuracies: number[]; errors: number }> = {
    opening: { accuracies: [], errors: 0 },
    middlegame: { accuracies: [], errors: 0 },
    endgame: { accuracies: [], errors: 0 },
  };
  for (const { game, analysis } of sorted) {
    for (const move of analysis.moves) {
      if (move.color !== game.userColor) continue;
      const fen = analysis.positions[move.ply]?.fen ?? '';
      const phase = phaseForPosition(move.ply, fen);
      buckets[phase].accuracies.push(moveAccuracy(move.loss));
      if (move.badge === 'mistake' || move.badge === 'blunder' || move.badge === 'missedWin') {
        buckets[phase].errors += 1;
      }
    }
  }
  return PHASES.map((phase) => {
    const bucket = buckets[phase];
    const avg =
      bucket.accuracies.length > 0
        ? bucket.accuracies.reduce((sum, value) => sum + value, 0) / bucket.accuracies.length
        : 0;
    return {
      phase,
      label: PHASE_LABELS[phase],
      moves: bucket.accuracies.length,
      avgAccuracy: Math.round(avg * 10) / 10,
      errors: bucket.errors,
    };
  });
}

export interface ClockInsightEvent extends ClockEvent {
  gameId: string;
}

export interface ClockStats {
  gamesWithClocks: number;
  rushed: number;
  timeTrouble: number;
  avgSpentSeconds: number | null;
  rushedExamples: ClockInsightEvent[];
  timeTroubleExamples: ClockInsightEvent[];
}

/** Aggregate the clock coach across reviewed games. Daily/missing-clock games are skipped. */
export function computeClockStats(entries: AnalysedEntry[]): ClockStats {
  const sorted = sortedAnalysedEntries(entries);
  let gamesWithClocks = 0;
  const rushedExamples: ClockInsightEvent[] = [];
  const timeTroubleExamples: ClockInsightEvent[] = [];
  let spentTotal = 0;
  let spentMoves = 0;

  for (const { game, analysis } of sorted) {
    const report = buildClockReport(game, analysis.moves);
    if (!report.available) continue;
    gamesWithClocks += 1;
    for (const move of analysis.moves) {
      if (move.color !== game.userColor || move.spentSeconds === undefined) continue;
      spentTotal += move.spentSeconds;
      spentMoves += 1;
    }
    for (const event of report.rushed) {
      if (event.color === game.userColor && rushedExamples.length < 4) {
        rushedExamples.push({ ...event, gameId: game.id });
      }
    }
    for (const event of report.timeTrouble) {
      if (event.color === game.userColor && timeTroubleExamples.length < 4) {
        timeTroubleExamples.push({ ...event, gameId: game.id });
      }
    }
  }

  return {
    gamesWithClocks,
    rushed: rushedExamples.length,
    timeTrouble: timeTroubleExamples.length,
    avgSpentSeconds: spentMoves > 0 ? Math.round((spentTotal / spentMoves) * 10) / 10 : null,
    rushedExamples,
    timeTroubleExamples,
  };
}

export interface TrendPoint {
  gameId: string;
  endTime: number;
  accuracy: number;
  result: StoredGame['result'];
  opponent: string;
  opening: string;
}

/** Accuracy of the user in the last `limit` reviewed games, oldest first for charting. */
export function computeAccuracyTrend(entries: AnalysedEntry[], limit = HABIT_CONFIG.maxGames): TrendPoint[] {
  const sorted = sortedAnalysedEntries(entries).slice(0, limit);
  return sorted
    .map(({ game, analysis }) => ({
      gameId: game.id,
      endTime: game.endTime,
      accuracy: Math.round(analysis.accuracy[game.userColor] * 10) / 10,
      result: game.result,
      opponent: (game.userColor === 'w' ? game.black.name : game.white.name) || 'Opponent',
      opening: game.opening || UNKNOWN_OPENING,
    }))
    .reverse();
}
