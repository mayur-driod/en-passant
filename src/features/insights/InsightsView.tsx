'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  Clock3,
  Flame,
  LineChart,
  Lock,
  Repeat,
  Target,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { Pip } from '@/components/pip/Pip';
import { Badge, Button, Card, Skeleton } from '@/components/ui/primitives';
import { cn } from '@/components/ui/cn';
import { repos } from '@/lib/db';
import { HABIT_CONFIG } from '@/lib/config';
import {
  computeAccuracyTrend,
  computeClockStats,
  computeHabitFingerprint,
  computeOpeningStats,
  computePhaseStats,
  computeWeeklyGoal,
  type AnalysedEntry,
  type TrendPoint,
} from '@/lib/analysis/insights';
import {
  dismissWeeklyGoal,
  generateWeeklyGoal,
  summarizeWeeklyGoal,
  updateWeeklyGoal,
} from '@/lib/learning/weeklyGoal';
import { buildWeeklyProgressSeries, rollingAccuracy } from '@/lib/charts/transforms';
import type { Analysis, WeeklyGoalRecord } from '@/lib/types';

type LoadState = 'loading' | 'ready' | 'error';

function TrendChart({ points }: { points: TrendPoint[] }) {
  const W = 520;
  const H = 140;
  const padX = 8;
  const padY = 12;
  if (points.length === 0) return null;
  const xFor = (index: number) => (points.length === 1 ? W / 2 : padX + (index / (points.length - 1)) * (W - padX * 2));
  const yFor = (accuracy: number) => padY + (1 - Math.max(0, Math.min(100, accuracy)) / 100) * (H - padY * 2);
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${xFor(index).toFixed(1)},${yFor(point.accuracy).toFixed(1)}`).join(' ');
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" role="img" aria-label="Accuracy over your recent reviewed games">
        <defs>
          <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.3" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[25, 50, 75, 100].map((value) => (
          <g key={value}>
            <line x1={padX} x2={W - padX} y1={yFor(value)} y2={yFor(value)} stroke="var(--border)" strokeWidth="1" strokeDasharray={value === 50 ? '3 3' : undefined} />
            <text x={W - padX} y={yFor(value) - 2} textAnchor="end" className="fill-[var(--muted)] font-mono" fontSize="9">
              {value}%
            </text>
          </g>
        ))}
        {points.length > 1 ? (
          <>
            <path d={`${path} L${xFor(points.length - 1)},${H - padY} L${xFor(0)},${H - padY} Z`} fill="url(#trend-fill)" />
            <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          </>
        ) : null}
        {points.map((point, index) => (
          <circle
            key={point.gameId}
            cx={xFor(index)}
            cy={yFor(point.accuracy)}
            r="4"
            fill={point.result === 'win' ? 'var(--good)' : point.result === 'loss' ? 'var(--danger)' : 'var(--muted)'}
            stroke="var(--surface)"
            strokeWidth="1.5"
          >
            <title>
              {point.opponent}: {point.accuracy}% ({point.result})
            </title>
          </circle>
        ))}
      </svg>
      <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Recent games">
        {points.map((point) => (
          <li key={point.gameId}>
            <Link
              href={`/review/${encodeURIComponent(point.gameId)}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-[11px] text-muted transition-colors hover:border-border-strong hover:text-text"
              title={`${point.opening} · ${point.accuracy}%`}
            >
              <span
                className={cn(
                  'size-1.5 rounded-full',
                  point.result === 'win' ? 'bg-good' : point.result === 'loss' ? 'bg-danger' : 'bg-muted',
                )}
                aria-hidden
              />
              {point.accuracy}%
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function InsightsView({ username }: { username: string }) {
  const userKey = username.toLowerCase();
  const [state, setState] = useState<LoadState>('loading');
  const [entries, setEntries] = useState<AnalysedEntry[]>([]);
  const [puzzleCount, setPuzzleCount] = useState(0);
  const [totalGames, setTotalGames] = useState(0);
  const [weeklyGoal, setWeeklyGoal] = useState<WeeklyGoalRecord | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    setState('loading');
    (async () => {
      try {
        const [games, puzzles] = await Promise.all([repos.getUserGames(userKey), repos.getPuzzles(userKey)]);
        const analyses: Map<string, Analysis> = await repos.getAnalysesForGames(games.map((game) => game.id));
        if (!active) return;
        const complete: AnalysedEntry[] = [];
        for (const game of games) {
          const analysis = analyses.get(game.id);
          if (analysis && analysis.status === 'complete') complete.push({ game, analysis });
        }
        const existingGoals = await repos.getWeeklyGoals(userKey);
        const generated = generateWeeklyGoal(complete, existingGoals, { userKey, now });
        let savedGoal: WeeklyGoalRecord | null = null;
        if (generated) {
          const updated = updateWeeklyGoal(generated, complete, now);
          if (updated !== generated || !existingGoals.some((goal) => goal.id === generated.id)) {
            await repos.saveWeeklyGoal(updated);
          }
          savedGoal = updated;
        }
        if (!active) return;
        setEntries(complete);
        setPuzzleCount(puzzles.length);
        setTotalGames(games.length);
        setWeeklyGoal(savedGoal);
        setState('ready');
      } catch {
        if (active) setState('error');
      }
    })();
    return () => {
      active = false;
    };
  }, [userKey, now]);

  const fingerprint = useMemo(() => computeHabitFingerprint(entries), [entries]);
  const v1Goal = useMemo(() => computeWeeklyGoal(entries, fingerprint), [entries, fingerprint]);
  const goal = useMemo(
    () => (weeklyGoal ? summarizeWeeklyGoal(weeklyGoal, entries, now) : null),
    [weeklyGoal, entries, now],
  );
  const weeklySeries = useMemo(
    () =>
      goal
        ? buildWeeklyProgressSeries({
            weekStart: goal.goal.weekStart,
            completed: goal.evidence
              .filter((item) => item.outcome === 'clean')
              .map((item) => ({ gameId: item.gameId, completedAt: item.completedAt })),
            targetGames: goal.goal.targetGames,
          })
        : [],
    [goal],
  );
  const openings = useMemo(() => computeOpeningStats(entries), [entries]);
  const phases = useMemo(() => computePhaseStats(entries), [entries]);
  const clock = useMemo(() => computeClockStats(entries), [entries]);
  const trend = useMemo(() => computeAccuracyTrend(entries), [entries]);
  const rollingTrend = useMemo(() => rollingAccuracy(trend, 3), [trend]);

  const libraryHref = `/u/${encodeURIComponent(username)}`;

  if (state === 'loading') {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-9 w-56" />
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-56 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16">
        <Card className="flex flex-col items-center p-7 text-center">
          <Pip state="wince" className="h-24! w-24!" />
          <h1 className="mt-3 text-2xl font-semibold">Couldn&apos;t load your insights</h1>
          <p className="mt-2 text-sm text-muted">Try reloading the page.</p>
          <Link href={libraryHref} className="mt-5">
            <Button variant="primary">Back to games</Button>
          </Link>
        </Card>
      </div>
    );
  }

  const reviewedCount = entries.length;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href={libraryHref}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-sm text-muted transition-colors hover:border-border-strong hover:text-text"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Games
          </Link>
          <div className="min-w-0">
            <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">Insights</p>
            <h1 className="truncate text-2xl font-semibold sm:text-3xl">{username}</h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="muted">{reviewedCount} reviewed</Badge>
          <Badge tone="muted">{totalGames} saved</Badge>
          {puzzleCount > 0 ? (
            <Link href="/train">
              <Button variant="secondary" size="sm">
                <Repeat className="size-4" aria-hidden />
                Passbook ({puzzleCount})
              </Button>
            </Link>
          ) : null}
        </div>
      </div>

      {reviewedCount === 0 ? (
        <Card className="mt-6 flex flex-col items-center px-6 py-12 text-center">
          <Pip state="thinking" className="h-28! w-28!" />
          <h2 className="mt-4 text-2xl font-semibold">Insights unlock after your first review</h2>
          <p className="mt-2 max-w-md text-sm text-muted text-pretty">
            Analyse a few games and this page will show your habits, opening results, which phase costs you the most,
            and how your accuracy is trending. Your habit fingerprint needs {HABIT_CONFIG.minGames} reviewed games.
          </p>
          <Link href={libraryHref} className="mt-5">
            <Button variant="primary">
              Pick a game to review
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </Link>
        </Card>
      ) : (
        <div className="mt-6 space-y-4">
          {/* Habit fingerprint + weekly goal */}
          <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
            <Card className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-semibold">
                    <Brain className="size-5 text-accent" aria-hidden />
                    Habit fingerprint
                  </h2>
                  <p className="mt-0.5 text-sm text-muted">
                    What keeps showing up in your last {HABIT_CONFIG.maxGames} reviewed games.
                  </p>
                </div>
                <Badge tone={fingerprint.unlocked ? 'accent' : 'muted'}>
                  {fingerprint.consideredGames}/{HABIT_CONFIG.maxGames} games
                </Badge>
              </div>

              {!fingerprint.unlocked ? (
                <div className="mt-4 rounded-xl border border-dashed border-border-strong bg-surface-2/50 p-4">
                  <div className="flex items-center gap-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface text-muted ring-1 ring-border">
                      <Lock className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">
                        {HABIT_CONFIG.minGames - fingerprint.analysedGames} more reviewed{' '}
                        {HABIT_CONFIG.minGames - fingerprint.analysedGames === 1 ? 'game' : 'games'} to unlock
                      </p>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuemin={0} aria-valuemax={HABIT_CONFIG.minGames} aria-valuenow={fingerprint.analysedGames} aria-label="Games reviewed toward fingerprint">
                        <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${(fingerprint.analysedGames / HABIT_CONFIG.minGames) * 100}%` }} />
                      </div>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-muted">
                    Pip only names a habit after seeing it at least {HABIT_CONFIG.minCases} times, so a single bad game
                    never becomes a label.
                  </p>
                </div>
              ) : fingerprint.habits.length === 0 ? (
                <div className="mt-4 flex items-center gap-3 rounded-xl border border-good/25 bg-good-soft p-4 text-sm">
                  <Trophy className="size-5 shrink-0 text-good" aria-hidden />
                  No repeated mistake patterns in your recent games — nothing to name yet.
                </div>
              ) : (
                <ol className="mt-4 space-y-2.5">
                  {fingerprint.habits.map((habit, index) => (
                    <li key={habit.motif} className="rounded-xl border border-border bg-surface-2/50 p-3.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="font-pixel inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-sm text-accent">
                            {index + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-text">{habit.label}</p>
                            <p className="text-xs text-muted">
                              {habit.count} {habit.count === 1 ? 'time' : 'times'} across {habit.games}{' '}
                              {habit.games === 1 ? 'game' : 'games'}
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-xs text-muted">#{habit.motif}</span>
                      </div>
                      {habit.examples.length > 0 ? (
                        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-border pt-2.5">
                          {habit.examples.map((example) => (
                            <Link
                              key={`${example.gameId}:${example.ply}`}
                              href={`/review/${encodeURIComponent(example.gameId)}`}
                              className="inline-flex items-center gap-1 rounded-md bg-surface px-2 py-1 text-[11px] text-muted ring-1 ring-border transition-colors hover:text-text hover:ring-border-strong"
                            >
                              Move {Math.ceil(example.ply / 2)}
                              <ArrowRight className="size-3" aria-hidden />
                            </Link>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </Card>

            <div className="space-y-4">
              <Card className="p-5">
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  <Target className="size-5 text-good" aria-hidden />
                  One thing this week
                </h2>
                {goal ? (
                  <>
                    <p className="mt-2 text-xl font-semibold text-balance">{goal.goal.title}</p>
                    <p className="mt-1 text-sm text-muted">
                      Week of {new Date(goal.goal.weekStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.
                      Evidence: {goal.goal.evidenceWindow.analysedGames} analysed games, {goal.goal.evidenceWindow.cases} verified
                      cases across {goal.goal.evidenceWindow.affectedGames} games. Baseline: {goal.goal.baselineCleanGames}/
                      {goal.goal.baselineWindowGames} clean games.
                    </p>
                    <div className="mt-3 grid grid-cols-5 gap-2" role="progressbar" aria-valuemin={0} aria-valuemax={goal.goal.targetGames} aria-valuenow={goal.completedGames} aria-label="Weekly goal progress">
                      {Array.from({ length: goal.goal.targetGames }).map((_, index) => {
                        const done = index < goal.completedGames;
                        return (
                          <div
                            key={index}
                            className={cn(
                              'flex h-11 items-center justify-center rounded-lg border text-xs font-medium',
                              done
                                ? 'border-good/40 bg-good-soft text-good'
                                : 'border-dashed border-border-strong bg-surface-2/40 text-muted',
                            )}
                          >
                            {done ? 'Clean' : `Game ${index + 1}`}
                          </div>
                        );
                      })}
                    </div>
                    <p className="mt-2 text-xs text-muted">
                      {goal.completedGames}/{goal.goal.targetGames} clean qualifying games · {goal.failedGames} with the habit ·{' '}
                      {goal.remaining === 0 ? 'target reached' : `${goal.remaining} to go`}
                      {goal.expired ? ' · week ended (kept for history)' : ''}
                    </p>
                    {weeklySeries.length > 0 ? (
                      <div className="mt-3" aria-label="Weekly progress by day">
                        <div className="flex h-14 items-end gap-1.5">
                          {weeklySeries.map((day) => (
                            <div key={day.label} className="flex flex-1 flex-col items-center justify-end gap-1">
                              <div
                                className="w-full rounded-t bg-accent/80"
                                style={{ height: `${Math.max(2, day.ratio * 44)}px` }}
                                title={`${day.label}: ${day.count ?? 0} clean ${day.count === 1 ? 'game' : 'games'}`}
                              />
                              <span className="font-mono text-[9px] text-muted">{day.label}</span>
                            </div>
                          ))}
                        </div>
                        <p className="sr-only">
                          Clean qualifying games by weekday this week:{' '}
                          {weeklySeries.map((day) => `${day.label} ${day.count ?? 0}`).join(', ')}.
                        </p>
                      </div>
                    ) : null}
                    {goal.evidence.length > 0 ? (
                      <ul className="mt-3 space-y-1 border-t border-border pt-2.5 text-xs">
                        {goal.evidence.slice(0, 4).map((item) => (
                          <li key={item.gameId} className="flex items-center justify-between gap-2">
                            <Link href={`/review/${encodeURIComponent(item.gameId)}`} className="font-mono text-text underline-offset-2 hover:underline">
                              {item.gameId.slice(0, 10)}
                            </Link>
                            <Badge tone={item.outcome === 'clean' ? 'good' : 'warning'}>
                              {item.outcome === 'clean' ? 'clean' : 'habit seen'}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {goal.goal.status === 'active' ? (
                      <button
                        type="button"
                        className="mt-3 text-xs text-muted underline-offset-2 hover:text-text hover:underline"
                        onClick={async () => {
                          const dismissed = dismissWeeklyGoal(goal.goal, Date.now());
                          setWeeklyGoal(dismissed);
                          try {
                            await repos.saveWeeklyGoal(dismissed);
                          } catch {
                            // Keep in memory.
                          }
                        }}
                      >
                        Pause this goal for the week (history kept)
                      </button>
                    ) : null}
                  </>
                ) : (
                  <p className="mt-2 text-sm text-muted text-pretty">
                    {v1Goal
                      ? 'Keep reviewing — your top habit needs enough verified evidence before it becomes a weekly goal.'
                      : 'Keep reviewing — a goal appears once your fingerprint shows a recurring verified habit (5 reviewed games, 3 cases).'}
                  </p>
                )}
              </Card>

              <Card className="p-5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 text-lg font-semibold">
                    <Repeat className="size-5 text-idea" aria-hidden />
                    Passbook
                  </h2>
                  {puzzleCount > 0 ? (
                    <Link href="/train" className="text-xs font-medium text-accent underline-offset-2 hover:underline">
                      Train now
                    </Link>
                  ) : null}
                </div>
                <p className="mt-2 text-sm text-muted text-pretty">
                  {puzzleCount > 0
                    ? `${puzzleCount} ${puzzleCount === 1 ? 'puzzle' : 'puzzles'} saved from your games, ready for spaced repetition (1, 3, 7, 16 and 35 days).`
                    : 'Mistakes where one move clearly stood out are saved here as puzzles from your own games.'}
                </p>
              </Card>
            </div>
          </div>

          {/* Accuracy trend */}
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  <LineChart className="size-5 text-accent" aria-hidden />
                  Accuracy trend
                </h2>
                <p className="mt-0.5 text-sm text-muted">Your accuracy in the last {trend.length} reviewed {trend.length === 1 ? 'game' : 'games'}.</p>
              </div>
              {trend.length >= 2 ? (
                <Badge tone={trend[trend.length - 1].accuracy >= trend[0].accuracy ? 'good' : 'warning'}>
                  <TrendingUp className="size-3" aria-hidden />
                  {trend[trend.length - 1].accuracy >= trend[0].accuracy ? 'Up' : 'Down'}{' '}
                  {Math.abs(trend[trend.length - 1].accuracy - trend[0].accuracy).toFixed(1)} pts
                </Badge>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-muted">
              {trend.length >= 2
                ? `${trend.length} reviewed games, oldest to newest. Latest ${trend[trend.length - 1].accuracy.toFixed(1)}%, rolling 3-game average ${rollingTrend[rollingTrend.length - 1]?.value.toFixed(1)}% (${rollingTrend[rollingTrend.length - 1]?.sampleCount} game sample). Small samples are directional, not proof of improvement.`
                : 'One reviewed game so far. At least two games are needed to describe a trend.'}
            </p>
            <div className="mt-4">
              <TrendChart points={trend} />
              {trend.length >= 2 ? (
                <p className="mt-2 font-mono text-[11px] text-muted">
                  Rolling 3-game average:{' '}
                  {rollingTrend.map((point) => `${point.value.toFixed(1)}%`).join(' → ')}
                </p>
              ) : null}
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Phase stats */}
            <Card className="p-5">
              <h2 className="text-lg font-semibold">Where accuracy drops</h2>
              <p className="mt-0.5 text-sm text-muted">Average move accuracy and serious errors by game phase.</p>
              <ul className="mt-4 space-y-3.5">
                {phases.map((phase) => (
                  <li key={phase.phase}>
                    <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                      <span className="font-medium text-text">{phase.label}</span>
                      <span className="font-mono text-xs text-muted">
                        {phase.moves > 0 ? `${phase.avgAccuracy.toFixed(1)}% avg · ${phase.errors} ${phase.errors === 1 ? 'error' : 'errors'}` : 'No moves yet'}
                      </span>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-surface-3">
                      <div
                        className={cn(
                          'h-full rounded-full transition-[width] duration-200',
                          phase.avgAccuracy >= 85 ? 'bg-good' : phase.avgAccuracy >= 70 ? 'bg-accent' : 'bg-warning',
                        )}
                        style={{ width: `${phase.moves > 0 ? Math.max(4, Math.min(100, phase.avgAccuracy)) : 0}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-muted">{phase.moves} of your moves measured</p>
                  </li>
                ))}
              </ul>
            </Card>

            {/* Clock stats */}
            <Card className="p-5">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <Clock3 className="size-5 text-accent" aria-hidden />
                Clock use
              </h2>
              <p className="mt-0.5 text-sm text-muted">From clock comments on timed games. Daily games are skipped.</p>
              {clock.gamesWithClocks === 0 ? (
                <p className="mt-4 rounded-xl border border-dashed border-border-strong bg-surface-2/40 p-4 text-sm text-muted">
                  No timed games with clock data were reviewed yet. Chess.com games usually include clocks; PGNs need
                  <span className="font-mono"> [%clk]</span> comments.
                </p>
              ) : (
                <>
                  <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl border border-border bg-surface-2/50 p-3">
                      <p className="font-mono text-2xl font-semibold text-text">{clock.gamesWithClocks}</p>
                      <p className="mt-0.5 text-[11px] text-muted">timed games</p>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-2/50 p-3">
                      <p className="font-mono text-2xl font-semibold text-warning">{clock.rushed}</p>
                      <p className="mt-0.5 text-[11px] text-muted">rushed mistakes</p>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-2/50 p-3">
                      <p className="font-mono text-2xl font-semibold text-danger">{clock.timeTrouble}</p>
                      <p className="mt-0.5 text-[11px] text-muted">in time trouble</p>
                    </div>
                  </div>
                  {clock.avgSpentSeconds !== null ? (
                    <p className="mt-3 text-sm text-muted">
                      You average <span className="font-mono text-text">{clock.avgSpentSeconds.toFixed(1)}s</span> per move.
                    </p>
                  ) : null}
                  {[...clock.rushedExamples, ...clock.timeTroubleExamples].length > 0 ? (
                    <ul className="mt-3 space-y-1.5 text-xs">
                      {[...clock.rushedExamples.map((event) => ({ ...event, label: 'rushed' })), ...clock.timeTroubleExamples.map((event) => ({ ...event, label: 'time trouble' }))].map((event) => (
                        <li key={`${event.gameId}-${event.ply}-${event.label}`} className="flex items-center gap-2">
                          <Badge tone={event.label === 'rushed' ? 'warning' : 'danger'}>{event.label}</Badge>
                          <Link href={`/review/${encodeURIComponent(event.gameId)}`} className="font-mono text-text underline-offset-2 hover:underline">
                            {Math.ceil(event.ply / 2)}{event.color === 'w' ? '.' : '...'} {event.san}
                          </Link>
                          <span className="text-muted">{event.spentSeconds.toFixed(0)}s spent</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 flex items-center gap-2 text-sm text-good">
                      <Flame className="size-4" aria-hidden />
                      No rushed or time-trouble mistakes so far.
                    </p>
                  )}
                </>
              )}
            </Card>
          </div>

          {/* Openings */}
          <Card className="p-5">
            <h2 className="text-lg font-semibold">Openings</h2>
            <p className="mt-0.5 text-sm text-muted">Your most played openings across reviewed games.</p>
            {openings.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No opening data yet.</p>
            ) : (
              <div className="thin-scrollbar mt-4 overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-[11px] tracking-wide text-muted uppercase">
                      <th className="pb-2 pr-3 font-medium">Opening</th>
                      <th className="px-2 pb-2 text-right font-medium">Games</th>
                      <th className="px-2 pb-2 text-right font-medium">W / D / L</th>
                      <th className="px-2 pb-2 text-right font-medium">Score</th>
                      <th className="pb-2 pl-2 text-right font-medium">Accuracy</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openings.map((opening) => (
                      <tr key={opening.opening} className="border-b border-border/60 last:border-0">
                        <td className="max-w-[280px] truncate py-2.5 pr-3 text-text" title={opening.opening}>
                          {opening.opening}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-muted">{opening.games}</td>
                        <td className="px-2 py-2.5 text-right font-mono text-xs text-muted">
                          <span className="text-good">{opening.wins}</span> / <span>{opening.draws}</span> /{' '}
                          <span className="text-danger">{opening.losses}</span>
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          <span
                            className={cn(
                              'font-mono font-semibold',
                              opening.scorePct >= 55 ? 'text-good' : opening.scorePct < 45 ? 'text-danger' : 'text-text',
                            )}
                          >
                            {opening.scorePct}%
                          </span>
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono text-muted">
                          {opening.avgAccuracy !== null ? `${opening.avgAccuracy.toFixed(1)}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
