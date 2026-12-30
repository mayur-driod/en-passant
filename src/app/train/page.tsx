'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Chess } from 'chess.js';
import { ArrowRight, CalendarClock, Eye, Lightbulb, RotateCcw, Sparkles, X } from 'lucide-react';
import { Board } from '@/components/board/Board';
import { Pip, type PipState } from '@/components/pip/Pip';
import { Badge, Button, Card, Input, Skeleton } from '@/components/ui/primitives';
import { cn } from '@/components/ui/cn';
import { sameUci } from '@/lib/analysis/classify';
import { applyUci, parsedMoveFromUci, uciToSan } from '@/lib/analysis/parseGame';
import { gradePuzzle, nextDueAt, reviewedTodayCount } from '@/lib/analysis/passbook';
import { applyConfidenceReflection, rankPracticeQueue, recentFailedPuzzleIds } from '@/lib/learning/adaptive';
import type { CoachArrow } from '@/lib/coach/script';
import { PASSBOOK_CONFIG } from '@/lib/config';
import { repos } from '@/lib/db';
import type { Color, Puzzle } from '@/lib/types';
import { useSettingsStore } from '@/store/settings';
import { playSound } from '@/store/sound';
import { pushToast } from '@/store/toast';
import { useUserStore } from '@/store/user';

type Phase = 'solving' | 'wrong' | 'solved' | 'revealed';

function resolveTyped(fen: string, raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const chess = new Chess(fen);
    const move = chess.move(value);
    if (move) return `${move.from}${move.to}${move.promotion ?? ''}`;
  } catch {
    // Try UCI below.
  }
  const compact = value.replace(/[+#!?]/g, '').replace(/\s+/g, '').toLowerCase();
  if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(compact)) {
    const parsed = parsedMoveFromUci(fen, compact);
    if (parsed) return parsed.uci;
  }
  return null;
}

function arrowFrom(uci: string, kind: CoachArrow['kind']): CoachArrow | null {
  if (!/^[a-h][1-8][a-h][1-8]/.test(uci)) return null;
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), kind };
}

function formatDate(timestamp: number): string {
  const diff = timestamp - Date.now();
  const day = 86_400_000;
  if (diff <= 0) return 'now';
  if (diff < day) return `in ${Math.max(1, Math.round(diff / 3_600_000))}h`;
  return `in ${Math.round(diff / day)} ${Math.round(diff / day) === 1 ? 'day' : 'days'}`;
}

export default function TrainPage() {
  const settings = useSettingsStore((state) => state.settings);
  const activeUsername = useUserStore((state) => state.username);
  const activeKey = useUserStore((state) => state.userKey);

  const [loading, setLoading] = useState(true);
  const [allPuzzles, setAllPuzzles] = useState<Puzzle[]>([]);
  const [queue, setQueue] = useState<Puzzle[]>([]);
  const [index, setIndex] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [phase, setPhase] = useState<Phase>('solving');
  const [guessedMoves, setGuessedMoves] = useState<string[]>([]);
  const [fen, setFen] = useState<string | null>(null);
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [typedMove, setTypedMove] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [hintLevel, setHintLevel] = useState(0);
  const [sessionDone, setSessionDone] = useState(0);
  const [sessionCorrect, setSessionCorrect] = useState(0);
  const [graded, setGraded] = useState(false);
  const [goalMotif, setGoalMotif] = useState<string | undefined>(undefined);
  const [confidenceSaved, setConfidenceSaved] = useState<Puzzle['confidence']>(undefined);
  const [queueReasons, setQueueReasons] = useState<Record<string, string[]>>({});
  const [bubble, setBubble] = useState<{ text: string; state: PipState }>({
    text: '',
    state: 'idle',
  });

  const puzzle = queue[index] ?? null;

  useEffect(() => {
    let active = true;
    setLoading(true);
    (async () => {
      try {
        const puzzles = await repos.getPuzzles(activeUsername ? activeKey : undefined);
        const goals = activeUsername ? await repos.getWeeklyGoals(activeKey) : [];
        if (!active) return;
        const timestamp = Date.now();
        setAllPuzzles(puzzles);
        setNow(timestamp);
        const activeGoal = goals.find((goal) => goal.status === 'active' && goal.weekStart <= timestamp && timestamp <= goal.weekEnd);
        setGoalMotif(activeGoal?.motif);
        const ranked = rankPracticeQueue(puzzles, {
          now: timestamp,
          goalMotif: activeGoal?.motif,
          recentFailureIds: recentFailedPuzzleIds(puzzles, timestamp),
        });
        setQueue(ranked.map((item) => item.puzzle));
        setQueueReasons(Object.fromEntries(ranked.map((item) => [item.puzzle.id, item.reasons])));
      } catch {
        if (active) {
          setAllPuzzles([]);
          setQueue([]);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeKey, activeUsername]);

  // Reset the board whenever the current puzzle changes.
  useEffect(() => {
    if (!puzzle) return;
    setPhase('solving');
    setGuessedMoves([]);
    setFen(puzzle.fen);
    setLastMove(null);
    setTypedMove('');
    setInputError(null);
    setHintLevel(0);
    setGraded(false);
    setConfidenceSaved(puzzle.confidence);
    setBubble({
      state: 'idle',
      text:
        puzzle.side === 'passedBy'
          ? 'Your move. Find the stronger continuation you passed by.'
          : 'Your move. Spot what went wrong before you play.',
    });
  }, [puzzle]);

  const playUci = useCallback(
    (puzzleToPlay: Puzzle, uci: string, correct: boolean) => {
      if (correct) {
        const after = applyUci(puzzleToPlay.fen, uci);
        if (after) {
          setFen(after.fen);
          setLastMove({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
        }
      } else {
        setFen(puzzleToPlay.fen);
        setLastMove({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
      }
    },
    [],
  );

  const handleGuess = useCallback(
    async (uci: string) => {
      if (!puzzle || phase === 'solved' || phase === 'revealed') return;
      const correct = sameUci(uci, puzzle.solutionUci);
      if (correct) {
        playSound('correct');
        playUci(puzzle, uci, true);
        setPhase('solved');
        setBubble({
          state: 'cheer',
          text: `${puzzle.solutionSan} — that's it. ${puzzle.lesson.what}`,
        });
        if (!graded) {
          const updated = gradePuzzle(puzzle, guessedMoves.length > 0 ? 'wrong' : 'correct', Date.now());
          setGraded(true);
          setSessionDone((value) => value + 1);
          setSessionCorrect((value) => value + (guessedMoves.length > 0 ? 0 : 1));
          try {
            await repos.savePuzzle(updated);
            setAllPuzzles((list) => list.map((item) => (item.id === updated.id ? updated : item)));
          } catch {
            pushToast('Couldn’t save your progress in this browser.', 'error');
          }
        }
        return;
      }

      // Wrong.
      playSound('wrong');
      const fenAfter = applyUci(puzzle.fen, uci);
      const reply = fenAfter ? new Chess(fenAfter.fen).moves({ verbose: true })[0] : undefined;
      const san = uciToSan(puzzle.fen, uci) ?? uci;
      const taken = [...guessedMoves, uci];
      setGuessedMoves(taken);
      setTypedMove('');
      if (reply) {
        const replySan = reply.san;
        setBubble({
          state: 'wince',
          text: `${san} isn't it — ${replySan} follows. Try again.`,
        });
      } else {
        setBubble({ state: 'wince', text: `${san} isn't it. Try again.` });
      }
      setPhase('wrong');
      if (!graded) {
        const updated = gradePuzzle(puzzle, 'wrong', Date.now());
        setGraded(true);
        setSessionDone((value) => value + 1);
        try {
          await repos.savePuzzle(updated);
          setAllPuzzles((list) => list.map((item) => (item.id === updated.id ? updated : item)));
        } catch {
          // Progress still works in memory.
        }
      }
      setFen(puzzle.fen);
      setLastMove({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
    },
    [graded, guessedMoves, phase, playUci, puzzle],
  );

  async function reveal() {
    if (!puzzle || phase === 'solved' || phase === 'revealed') return;
    playSound('select');
    setPhase('revealed');
    setFen(puzzle.fen);
    setLastMove(null);
    setBubble({
      state: 'point',
      text: `The move was ${puzzle.solutionSan}. ${puzzle.lesson.what}`,
    });
    if (!graded) {
      const updated = gradePuzzle(puzzle, 'revealed', Date.now());
      setGraded(true);
      setSessionDone((value) => value + 1);
      try {
        await repos.savePuzzle(updated);
        setAllPuzzles((list) => list.map((item) => (item.id === updated.id ? updated : item)));
      } catch {
        // ignore
      }
    }
  }

  function nextPuzzle() {
    // Moving past the last puzzle in the queue shows the session summary.
    setIndex((value) => value + 1);
  }

  async function finishSession() {
    const timestamp = Date.now();
    let puzzles = allPuzzles;
    try {
      puzzles = await repos.getPuzzles(activeUsername ? activeKey : undefined);
    } catch {
      // fall back to memory
    }
    setAllPuzzles(puzzles);
    setNow(timestamp);
    const ranked = rankPracticeQueue(puzzles, {
      now: timestamp,
      goalMotif,
      recentFailureIds: recentFailedPuzzleIds(puzzles, timestamp),
    });
    const next = ranked
      .map((item) => item.puzzle)
      .filter((item) => !queue.slice(0, index + 1).some((done) => done.id === item.id));
    setQueue(next);
    setIndex(0);
  }

  function handleBoardMove(move: { from: string; to: string; promotion?: string }) {
    if (phase === 'solved' || phase === 'revealed' || !puzzle) return;
    if (move.promotion) {
      void handleGuess(`${move.from}${move.to}${move.promotion}`);
      return;
    }
    // If it is a promotion move, default to queen like the review board.
    try {
      const chess = new Chess(puzzle.fen);
      const legal = chess.moves({ verbose: true }).find((m) => m.from === move.from && m.to === move.to);
      if (legal) {
        void handleGuess(`${legal.from}${legal.to}${legal.promotion ?? ''}`);
        return;
      }
    } catch {
      // fall through
    }
    void handleGuess(`${move.from}${move.to}`);
  }

  function handleTypedSubmit(event: FormEvent) {
    event.preventDefault();
    if (!puzzle) return;
    const resolved = resolveTyped(puzzle.fen, typedMove);
    if (!resolved) {
      setInputError('That move isn’t legal here. Try SAN like Nf3, or squares like g1f3.');
      return;
    }
    setInputError(null);
    void handleGuess(resolved);
  }

  async function saveConfidence(value: NonNullable<Puzzle['confidence']>) {
    if (!puzzle || confidenceSaved) return;
    const updated = applyConfidenceReflection(puzzle, value);
    setConfidenceSaved(value);
    setQueue((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    setAllPuzzles((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    try {
      await repos.savePuzzle(updated);
    } catch {
      pushToast('Couldn’t save your reflection in this browser.', 'error');
    }
  }

  const solved = phase === 'solved';
  const revealed = phase === 'revealed';
  const answered = solved || revealed;
  const arrows: CoachArrow[] = useMemo(() => {
    if (!puzzle || !answered) return [];
    const arrows: CoachArrow[] = [];
    const best = arrowFrom(puzzle.solutionUci, 'best');
    if (best) arrows.push(best);
    if (puzzle.playedUci && !sameUci(puzzle.playedUci, puzzle.solutionUci)) {
      const played = arrowFrom(puzzle.playedUci, 'played');
      if (played) arrows.push(played);
    }
    return arrows.slice(0, 3);
  }, [answered, puzzle]);

  const stats = useMemo(() => {
    const dueNow = allPuzzles.filter((item) => item.dueAt <= now).length;
    const mastered = allPuzzles.filter((item) => item.box >= 5).length;
    const reviewed = reviewedTodayCount(allPuzzles, now);
    const upcoming = nextDueAt(allPuzzles, now);
    return { dueNow, mastered, reviewed, upcoming, remainingToday: Math.max(0, PASSBOOK_CONFIG.dailyLimit - reviewed) };
  }, [allPuzzles, now]);

  const orientation: 'white' | 'black' = puzzle && puzzle.userColor === 'b' ? 'black' : 'white';
  const userColor: Color = puzzle?.userColor ?? 'w';

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-9 w-48" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <Skeleton className="aspect-square w-full max-w-[600px] rounded-xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">Passbook</p>
        <h1 className="mt-1 text-3xl font-semibold text-balance sm:text-4xl">Train your own mistakes</h1>
        <p className="mt-1.5 max-w-2xl text-sm text-muted text-pretty">
          Each puzzle comes from a move you actually played. Find the better move, and it comes back later — after 1, 3, 7,
          16 and 35 days.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="muted">Boxes up to 5</Badge>
        {goalMotif ? <Badge tone="accent">Weekly goal focus</Badge> : null}
        <Badge tone={stats.dueNow > 0 ? 'accent' : 'muted'}>{stats.dueNow} due</Badge>
        <Badge tone="muted">{stats.reviewed}/{PASSBOOK_CONFIG.dailyLimit} today</Badge>
      </div>
    </div>
  );

  if (allPuzzles.length === 0) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        {header}
        <Card className="mt-6 flex flex-col items-center px-6 py-12 text-center">
          <Pip state="idle" className="h-28! w-28!" />
          <h2 className="mt-4 text-2xl font-semibold">Your Passbook is empty — for now</h2>
          <p className="mt-2 max-w-md text-sm text-muted text-pretty">
            When a reviewed game has a clear mistake where one move stood out, Pip saves it here as a puzzle. Review a game
            and your first puzzles appear automatically.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            <Link href={activeUsername ? `/u/${encodeURIComponent(activeUsername)}` : '/'}>
              <Button variant="primary">
                {activeUsername ? 'Pick a game to review' : 'Load your games'}
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            </Link>
            <Link href="/review/sample-legal-mate">
              <Button variant="secondary">Try the sample game</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  if (!puzzle) {
    const hasDue = stats.dueNow > 0 && stats.remainingToday > 0;
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        {header}
        <Card className="mt-6 flex flex-col items-center px-6 py-12 text-center">
          <Pip state={sessionDone > 0 && sessionCorrect === sessionDone ? 'promote' : 'cheer'} className="h-28! w-28!" />
          <h2 className="mt-4 text-2xl font-semibold">
            {sessionDone > 0 ? 'Session complete' : hasDue ? 'All done for today' : 'Nothing due right now'}
          </h2>
          <p className="mt-2 max-w-md text-sm text-muted text-pretty">
            {sessionDone > 0
              ? `You trained ${sessionDone} ${sessionDone === 1 ? 'puzzle' : 'puzzles'}${sessionCorrect > 0 ? ` and found ${sessionCorrect} first try` : ''}. `
              : ''}
            {stats.remainingToday <= 0
              ? `That's your ${PASSBOOK_CONFIG.dailyLimit}-puzzle daily limit. Come back tomorrow — small daily reps beat cramming.`
              : stats.upcoming
                ? `Next puzzle is due ${formatDate(stats.upcoming)}. ${allPuzzles.length} ${allPuzzles.length === 1 ? 'puzzle is' : 'puzzles are'} waiting in your Passbook.`
                : 'No puzzles are scheduled yet.'}
          </p>
          <div className="mt-5 grid w-full max-w-md grid-cols-3 gap-2">
            <div className="rounded-xl border border-border bg-surface-2/50 p-3">
              <p className="font-mono text-2xl font-semibold">{allPuzzles.length}</p>
              <p className="text-[11px] text-muted">in Passbook</p>
            </div>
            <div className="rounded-xl border border-border bg-surface-2/50 p-3">
              <p className="font-mono text-2xl font-semibold text-good">{stats.mastered}</p>
              <p className="text-[11px] text-muted">mastered</p>
            </div>
            <div className="rounded-xl border border-border bg-surface-2/50 p-3">
              <p className="font-mono text-2xl font-semibold text-accent">{stats.reviewed}</p>
              <p className="text-[11px] text-muted">done today</p>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            {sessionDone > 0 ? (
              <Button variant="primary" onClick={() => void finishSession()}>
                <RotateCcw className="size-4" aria-hidden />
                Check for more due
              </Button>
            ) : null}
            <Link href={activeUsername ? `/u/${encodeURIComponent(activeUsername)}` : '/'}>
              <Button variant="secondary">Back to games</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const isLast = index + 1 >= queue.length;
  const currentTarget = hintLevel >= 2 && puzzle ? puzzle.solutionUci.slice(0, 2) : undefined;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      {header}

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,420px)] lg:items-start">
        <section className="mx-auto w-full min-w-0 max-w-[620px]" aria-label="Puzzle board">
          <Board
            fen={fen ?? puzzle.fen}
            orientation={orientation}
            arrows={arrows}
            lastMove={lastMove}
            interactive={!answered}
            movableColor={userColor}
            onMove={handleBoardMove}
            showCoordinates={settings.showCoordinates}
            hintSquares={currentTarget ? { piece: currentTarget } : undefined}
            boardLabel="Passbook puzzle board"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn('inline-block size-2.5 rounded-full ring-1 ring-border-strong', userColor === 'w' ? 'bg-[#ECEAE3]' : 'bg-[#12141C]')}
                aria-hidden
              />
              You played {userColor === 'w' ? 'White' : 'Black'} · Puzzle {index + 1} of {queue.length}
            </span>
            {queueReasons[puzzle.id]?.includes('goal-motif') ? (
              <span className="text-accent">Boosted: tied to this week&apos;s goal</span>
            ) : null}
            {answered ? (
              <span className="inline-flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1"><span className="inline-block h-[3px] w-4 rounded bg-good" aria-hidden /> Best</span>
                <span className="inline-flex items-center gap-1"><span className="inline-block h-[2px] w-4 rounded bg-danger" aria-hidden /> You played</span>
              </span>
            ) : (
              <span>Move {Math.ceil(puzzle.ply / 2)} of the original game</span>
            )}
          </div>
        </section>

        <aside className="min-w-0 space-y-3">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="font-pixel text-sm text-accent">Pip</span>
                <Badge tone={puzzle.side === 'passedBy' ? 'accent' : 'warning'} pixel>
                  {puzzle.side === 'passedBy' ? 'Passed By' : 'Left Behind'}
                </Badge>
              </div>
              <div className="flex items-center gap-1" aria-label={`Box ${puzzle.box} of 5`} title={`Box ${puzzle.box} of 5`}>
                {[1, 2, 3, 4, 5].map((box) => (
                  <span key={box} className={cn('size-2 rounded-full', box <= puzzle.box ? 'bg-accent' : 'bg-surface-3')} aria-hidden />
                ))}
              </div>
            </div>
            <div className="space-y-3 p-4">
              <div className="flex items-start gap-3">
                <Pip state={bubble.state} size={3} className="mt-0.5 h-16! w-16!" />
                <div
                  className="min-h-[64px] flex-1 rounded-2xl rounded-tl-md border border-border bg-surface-2 px-3.5 py-3 text-sm leading-relaxed"
                  aria-live="polite"
                  data-testid="train-bubble"
                >
                  {bubble.text}
                </div>
              </div>

              {!answered ? (
                <>
                  {hintLevel >= 1 ? (
                    <div className="rounded-lg border border-idea/25 bg-idea-soft px-3 py-2 text-[13px]" data-testid="train-hint">
                      <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-idea uppercase">
                        <Lightbulb className="size-3" aria-hidden /> Hint {hintLevel}/2
                      </p>
                      <p className="text-text">{puzzle.lesson.what}</p>
                      {hintLevel >= 2 ? (
                        <p className="mt-1 text-text">
                          Look at the piece on <span className="font-mono font-semibold">{puzzle.solutionUci.slice(0, 2)}</span>.
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  <form onSubmit={handleTypedSubmit} className="flex gap-2" noValidate>
                    <label htmlFor="train-typed-move" className="visually-hidden">
                      Type your move
                    </label>
                    <Input
                      id="train-typed-move"
                      value={typedMove}
                      onChange={(event) => {
                        setTypedMove(event.target.value);
                        if (inputError) setInputError(null);
                      }}
                      placeholder="Type a move: Nf3 or g1f3"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      aria-invalid={inputError ? true : undefined}
                      aria-describedby={inputError ? 'train-move-error' : undefined}
                      className="font-mono"
                    />
                    <Button type="submit" variant="primary" disabled={!typedMove.trim()}>
                      Play
                    </Button>
                  </form>
                  {inputError ? (
                    <p id="train-move-error" role="alert" className="text-xs text-danger">
                      {inputError}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setHintLevel((level) => Math.min(2, level + 1))} disabled={hintLevel >= 2}>
                      <Lightbulb className="size-4" aria-hidden />
                      {hintLevel === 0 ? 'Hint: the idea' : hintLevel === 1 ? 'Hint: the piece' : 'No more hints'}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void reveal()}>
                      <Eye className="size-4" aria-hidden />
                      Show me
                    </Button>
                    <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted">
                      {guessedMoves.length > 0 ? (
                        <>
                          <X className="size-3 text-danger" aria-hidden />
                          {guessedMoves.length} wrong {guessedMoves.length === 1 ? 'try' : 'tries'}
                        </>
                      ) : (
                        'Drag, click or type'
                      )}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg border border-border bg-surface-2/60 px-2 py-2">
                      <p className="text-[10px] tracking-wide text-muted uppercase">Best</p>
                      <p className="font-mono text-sm font-semibold text-good">{puzzle.solutionSan}</p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-2/60 px-2 py-2">
                      <p className="text-[10px] tracking-wide text-muted uppercase">You played</p>
                      <p className="font-mono text-sm font-semibold text-danger">{puzzle.playedSan}</p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-2/60 px-2 py-2">
                      <p className="text-[10px] tracking-wide text-muted uppercase">Next box</p>
                      <p className="font-mono text-sm font-semibold text-accent">
                        {solved ? Math.min(5, puzzle.box) : 1}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-3 text-[13px]">
                    <p className="flex gap-2">
                      <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-semibold text-accent">1</span>
                      <span className="text-text">{puzzle.lesson.what}</span>
                    </p>
                    <p className="flex gap-2">
                      <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-idea-soft text-[10px] font-semibold text-idea">2</span>
                      <span className="text-text">{puzzle.lesson.why}</span>
                    </p>
                    <p className="flex gap-2">
                      <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-good-soft text-[10px] font-semibold text-good">3</span>
                      <span className="text-text">{puzzle.lesson.fix}</span>
                    </p>
                  </div>

                  <div className="rounded-xl border border-border bg-surface-2/40 p-3">
                    <p className="text-xs text-muted">
                      Optional reflection — separate from correctness: how did that feel?
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Confidence reflection">
                      {([
                        ['knew', 'I knew it'],
                        ['guessed', 'I guessed'],
                        ['learned', 'Learned something'],
                      ] as const).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={confidenceSaved === value}
                          disabled={Boolean(confidenceSaved) && confidenceSaved !== value}
                          onClick={() => void saveConfidence(value)}
                          className={cn(
                            'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50',
                            confidenceSaved === value
                              ? 'border-accent/60 bg-accent-soft text-text'
                              : 'border-border bg-surface text-muted hover:border-border-strong hover:text-text',
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {confidenceSaved ? (
                      <p className="mt-1.5 text-[11px] text-muted">Reflection saved. It never changes your box or due date.</p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="primary" onClick={nextPuzzle}>
                      {isLast ? 'Finish session' : 'Next puzzle'}
                      <ArrowRight className="size-4" aria-hidden />
                    </Button>
                    <Link href={`/review/${encodeURIComponent(puzzle.gameId)}`}>
                      <Button variant="ghost" size="sm">
                        Open original game
                      </Button>
                    </Link>
                  </div>
                  <p className="flex items-start gap-1.5 text-[11px] text-muted">
                    <CalendarClock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {solved
                      ? 'Solved — this puzzle moves up a box and returns later.'
                      : 'Revealed — this puzzle returns to box 1 and comes back tomorrow.'}
                  </p>
                </>
              )}
            </div>
          </Card>

          <Card className="p-4">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Sparkles className="size-4 text-accent" aria-hidden />
                This session
              </span>
              <span className="font-mono text-xs text-muted">
                {sessionCorrect}/{sessionDone} first try
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg border border-border bg-surface-2/50 px-2 py-2">
                <p className="font-mono text-lg font-semibold">{stats.reviewed}</p>
                <p className="text-[10px] text-muted">done today</p>
              </div>
              <div className="rounded-lg border border-border bg-surface-2/50 px-2 py-2">
                <p className="font-mono text-lg font-semibold text-accent">{stats.dueNow}</p>
                <p className="text-[10px] text-muted">due now</p>
              </div>
              <div className="rounded-lg border border-border bg-surface-2/50 px-2 py-2">
                <p className="font-mono text-lg font-semibold text-good">{stats.mastered}</p>
                <p className="text-[10px] text-muted">mastered</p>
              </div>
            </div>
            <p className="mt-2.5 text-[11px] text-muted">
              Up to {PASSBOOK_CONFIG.dailyLimit} puzzles a day. {stats.upcoming ? `Next due ${formatDate(stats.upcoming)}.` : 'Nothing else scheduled.'}
            </p>
          </Card>
        </aside>
      </div>
    </div>
  );
}
