'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  FlipVertical2,
  Lightbulb,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Settings,
  SkipForward,
  Sparkles,
  Square,
  StepBack,
  StepForward,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import { Board } from '@/components/board/Board';
import { Pip, type PipState } from '@/components/pip/Pip';
import { Alert, Badge, Button, Card, Input, Kbd, SegmentedControl, Skeleton, type BadgeTone } from '@/components/ui/primitives';
import { cn } from '@/components/ui/cn';
import { usePrefersReducedMotion } from '@/components/use-prefers-reduced-motion';
import { ANALYSIS_CONFIG, COACH_CONFIG, type AnalysisDepthSetting } from '@/lib/config';
import { buildClockReport, type ClockEvent, type ClockReport } from '@/lib/analysis/clock';
import { sameUci } from '@/lib/analysis/classify';
import { exploreAlternative, type AlternativeResult } from '@/lib/analysis/explore';
import { evaluateGuess } from '@/lib/analysis/guess';
import { applyUci, parsePgn, parsedMoveFromUci, uciToSan, type ParsedGame } from '@/lib/analysis/parseGame';
import { buildPuzzlesForGame } from '@/lib/analysis/passbook';
import { winPercent } from '@/lib/analysis/winPercent';
import { computeXray } from '@/lib/analysis/xray';
import { buildCoachScript, lineToSan, MOMENT_META, type CoachArrow, type CoachScript } from '@/lib/coach/script';
import { buildLearningRecap, type CoachAttemptRecord } from '@/lib/learning/recap';
import { findReplayCandidates } from '@/lib/replay/replay';
import { repos } from '@/lib/db';
import { getEngine } from '@/lib/engine/worker/EngineClient';
import { buildSampleGame, SAMPLE_GAME_ID } from '@/lib/sample';
import type { Color, LessonNote, MoveReview, PositionEval, StoredGame } from '@/lib/types';
import { useSettingsStore } from '@/store/settings';
import { playSound } from '@/store/sound';
import { useUserStore } from '@/store/user';
import { EvalBar, EvalBarHorizontal } from './EvalBar';
import { EvalGraph } from './EvalGraph';
import { LessonNoteEditor } from './LessonNoteEditor';
import { MoveList } from './MoveList';
import { BADGE_META, describeScore, formatScore } from './format';
import { useGameAnalysis } from './useGameAnalysis';

type CoachPhase = 'intro' | 'moment' | 'asking' | 'scoring' | 'wrong' | 'correct' | 'revealed' | 'explain' | 'summary';
type ViewMode = 'coach' | 'explore';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

type AltState =
  | { status: 'loading'; uci: string; ply: number; progress?: { depth: number; nodes: number } }
  | { status: 'error'; uci: string; ply: number; error: string }
  | {
      status: 'ready';
      uci: string;
      ply: number;
      result: AlternativeResult;
      replyIndex: number;
      bubbleIndex: number;
      playing: boolean;
    };

interface CorrectInfo {
  san: string;
  uci: string;
  guessed: boolean;
  withinTolerance: boolean;
  fenAfter: string;
  from: string;
  to: string;
}

interface BoardView {
  fen: string;
  arrows: CoachArrow[];
  lastMove: { from: string; to: string } | null;
  interactive: boolean;
  movableColor?: Color;
  hintSquares?: { piece?: string; target?: string };
}

const DEPTH_LABELS: Record<AnalysisDepthSetting, string> = {
  quick: 'Quick',
  standard: 'Standard',
  deep: 'Deep',
};

const DEPTH_NOTES: Record<AnalysisDepthSetting, string> = {
  quick: 'Fastest · 100k nodes quick pass, 500k deep pass',
  standard: 'Recommended · 200k nodes quick pass, 1M deep pass',
  deep: 'Most thorough · 300k nodes quick pass, 1.5M deep pass',
};

const TIME_LABELS: Record<string, string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  daily: 'Daily',
  unknown: 'Chess',
};

function isProblem(badge: MoveReview['badge']): boolean {
  return badge === 'inaccuracy' || badge === 'mistake' || badge === 'blunder' || badge === 'missedWin';
}

function arrowFromUci(uci: string | undefined | null, kind: CoachArrow['kind']): CoachArrow | null {
  if (!uci || !/^[a-h][1-8][a-h][1-8]/.test(uci)) return null;
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), kind };
}

function compactArrows(arrows: (CoachArrow | null)[]): CoachArrow[] {
  return arrows.filter((arrow): arrow is CoachArrow => arrow !== null).slice(0, 3);
}

/** Drag/try any legal move at a position where it is the user's turn. */
function exploreArrowsFor(args: {
  positions: PositionEval[];
  moves: MoveReview[];
  ply: number;
  userColor: Color;
  showBest: boolean;
}): CoachArrow[] {
  const { positions, moves, ply, userColor, showBest } = args;
  const arrows: CoachArrow[] = [];
  const pos = positions[ply];
  const prevPos = ply > 0 ? positions[ply - 1] : undefined;
  const move = ply > 0 ? moves[ply - 1] : undefined;
  const push = (uci: string | undefined | null, kind: CoachArrow['kind']) => {
    const arrow = arrowFromUci(uci, kind);
    if (arrow) arrows.push(arrow);
  };
  if (move && prevPos) {
    const best = prevPos.lines[0]?.pv[0];
    if (best && !sameUci(best, move.uci)) {
      push(move.uci, 'played');
      push(best, 'best');
    } else {
      push(move.uci, 'best');
    }
    if (move.color === userColor && isProblem(move.badge)) {
      push(pos?.lines[0]?.pv[0], 'threat');
    }
  } else if (ply === 0 && showBest) {
    push(pos?.lines[0]?.pv[0], 'best');
  }
  const currentBest = pos?.lines[0]?.pv[0];
  if (showBest && currentBest) {
    const duplicate = arrows.some(
      (arrow) => arrow.kind === 'best' && arrow.from === currentBest.slice(0, 2) && arrow.to === currentBest.slice(2, 4),
    );
    if (!duplicate) arrows.unshift({ from: currentBest.slice(0, 2), to: currentBest.slice(2, 4), kind: 'best' });
  }
  return arrows.slice(0, 3);
}

/** Parse SAN ("Nf3", "e8=Q", "O-O") or UCI ("g1f3", "e7e8q") into a legal UCI move. */
function resolveTypedMove(fen: string, raw: string): { uci: string; san: string } | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const chess = new Chess(fen);
    const move = chess.move(value);
    if (move) {
      return { uci: `${move.from}${move.to}${move.promotion ?? ''}`, san: move.san };
    }
  } catch {
    // Fall through to UCI parsing.
  }
  const compact = value.replace(/[+#!?]/g, '').replace(/\s+/g, '');
  if (/^[a-h][1-8][a-h][1-8][qrbnQRBN]?$/.test(compact)) {
    const uci = compact.toLowerCase();
    const parsed = parsedMoveFromUci(fen, uci);
    if (parsed) return { uci: parsed.uci, san: parsed.san };
  }
  return null;
}

function accuracyTone(value: number): BadgeTone {
  if (value >= 85) return 'good';
  if (value >= 70) return 'accent';
  if (value >= 55) return 'warning';
  return 'danger';
}

function stageLabel(stage: string): string {
  switch (stage) {
    case 'preparing':
      return 'Waking up Stockfish…';
    case 'quick':
      return 'Quick pass: scanning every position';
    case 'deep':
      return 'Deep pass: re-checking the turning points';
    case 'coaching':
      return 'Writing your lesson…';
    case 'done':
      return 'Done';
    default:
      return 'Analysing…';
  }
}

export function ReviewView({ gameId }: { gameId: string }) {
  const reduced = usePrefersReducedMotion();
  const settings = useSettingsStore((state) => state.settings);
  const updateSettings = useSettingsStore((state) => state.update);
  const activeUsername = useUserStore((state) => state.username);

  // ── Game loading ───────────────────────────────────────────────────────────
  const [game, setGame] = useState<StoredGame | null>(null);
  const [gameState, setGameState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');

  useEffect(() => {
    let active = true;
    let hasLoaded = false;
    setGameState('loading');
    setGame(null);
    const loadGame = async () => {
      try {
        let stored = await repos.getGame(gameId);
        if (!stored && gameId === SAMPLE_GAME_ID) {
          stored = buildSampleGame();
          await repos.putGames([stored]);
        }
        if (!active) return;
        if (stored) {
          hasLoaded = true;
          setGame(stored);
          setGameState('ready');
        } else if (!hasLoaded) {
          setGameState('missing');
        }
      } catch {
        if (active && !hasLoaded) setGameState('error');
      }
    };
    void loadGame();
    // A game opened from a link may arrive moments later from account sync.
    // Only chase it while missing: progress saves during an analysis also fire
    // this event, and re-setting an identical game would restart the engine.
    const onLibraryChanged = () => {
      if (!hasLoaded) void loadGame();
    };
    window.addEventListener('ep:library-changed', onLibraryChanged);
    return () => {
      active = false;
      window.removeEventListener('ep:library-changed', onLibraryChanged);
    };
  }, [gameId]);

  // Load private lesson notes for this game once it is known.
  useEffect(() => {
    let active = true;
    if (!game) {
      setNotes([]);
      return;
    }
    (async () => {
      try {
        const list = await repos.getNotesForGame(gameId, game.userKey);
        if (active) setNotes(list);
      } catch {
        if (active) setNotes([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [gameId, game]);

  const analysisState = useGameAnalysis(game, settings.depth);
  const { analysis, status, partial, progress } = analysisState;

  const parsed = useMemo<ParsedGame | null>(() => {
    if (!game) return null;
    try {
      return parsePgn(game.pgn, { timeControl: game.timeControl });
    } catch {
      return null;
    }
  }, [game]);

  const clockReport = useMemo<ClockReport | null>(() => {
    if (!game || !analysis) return null;
    return buildClockReport(game, analysis.moves);
  }, [game, analysis]);

  // ── Coach state ────────────────────────────────────────────────────────────
  const [viewMode, setViewMode] = useState<ViewMode>('coach');
  const [phase, setPhase] = useState<CoachPhase>('intro');
  const [momentIdx, setMomentIdx] = useState(0);
  const [stepIdx, setStepIdx] = useState(0);
  const [hintsLevel, setHintsLevel] = useState(0);
  const [hintTexts, setHintTexts] = useState<string[]>([]);
  const [tries, setTries] = useState(0);
  const [bubble, setBubble] = useState<string | null>(null);
  const [typedMove, setTypedMove] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [correctInfo, setCorrectInfo] = useState<CorrectInfo | null>(null);
  const [wrongBoard, setWrongBoard] = useState<{ fen: string; lastMove: { from: string; to: string } } | null>(null);
  const [attempts, setAttempts] = useState<CoachAttemptRecord[]>([]);
  const [notes, setNotes] = useState<LessonNote[]>([]);

  // ── Shared board / explore state ───────────────────────────────────────────
  const [explorePly, setExplorePly] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showBest, setShowBest] = useState(false);
  const [xrayOn, setXrayOn] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [passbookCount, setPassbookCount] = useState(0);
  const [alt, setAlt] = useState<AltState | null>(null);
  const [explorePlaying, setExplorePlaying] = useState(false);

  const guessAbortRef = useRef<AbortController | null>(null);
  const guessTokenRef = useRef(0);
  const wrongTimersRef = useRef<number[]>([]);
  const altAbortRef = useRef<AbortController | null>(null);
  const altTokenRef = useRef(0);
  const autoStartedRef = useRef(false);
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => undefined);

  // ── Derived moment data ────────────────────────────────────────────────────
  const userColor: Color = game?.userColor ?? 'w';
  const keyMoments = analysis?.keyMoments ?? [];
  const hasMoments = keyMoments.length > 0;
  const momentPly = keyMoments[Math.min(momentIdx, Math.max(0, keyMoments.length - 1))] ?? null;
  const momentMove = analysis && momentPly ? analysis.moves[momentPly - 1] ?? null : null;
  const beforePos = analysis && momentPly ? analysis.positions[momentPly - 1] ?? null : null;
  const bestUci = beforePos?.lines[0]?.pv[0] ?? null;
  const bestArrow = arrowFromUci(bestUci, 'best');
  const momentScript: CoachScript | null = useMemo(() => {
    if (!analysis || !momentMove) return null;
    return buildCoachScript({ move: momentMove, positions: analysis.positions, tone: settings.tone });
  }, [analysis, momentMove, settings.tone]);
  const momentMeta = MOMENT_META[momentScript?.kind ?? 'leftBehind'];
  const recap = useMemo(
    () => (analysis && game ? buildLearningRecap({ game, analysis, attempts }) : null),
    [analysis, game, attempts],
  );
  const replayCandidate = useMemo(
    () => (analysis && game ? findReplayCandidates(game, analysis)[0] ?? null : null),
    [analysis, game],
  );
  const explainSteps = momentScript?.steps ?? [];
  const safeStepIdx = Math.min(stepIdx, Math.max(0, explainSteps.length - 1));
  const explainStep = explainSteps[safeStepIdx] ?? null;
  const answersHidden =
    viewMode === 'coach' && (phase === 'moment' || phase === 'asking' || phase === 'scoring' || phase === 'wrong');
  const isLastMoment = momentIdx >= keyMoments.length - 1;

  const stepPly = useMemo(() => {
    if (!analysis || !momentMove || !explainStep) return 0;
    const beforeFen = analysis.positions[momentMove.ply - 1]?.fen;
    const afterFen = analysis.positions[momentMove.ply]?.fen;
    if (explainStep.fen === beforeFen) return momentMove.ply - 1;
    if (explainStep.fen === afterFen) return momentMove.ply;
    return momentMove.ply - 1;
  }, [analysis, momentMove, explainStep]);

  let graphPly = 0;
  if (analysis) {
    if (viewMode === 'explore') {
      graphPly = alt && alt.status !== 'error' ? alt.ply : explorePly;
    } else if (phase === 'intro') {
      graphPly = 0;
    } else if (phase === 'summary') {
      graphPly = analysis.positions.length - 1;
    } else if (phase === 'correct') {
      graphPly = momentMove?.ply ?? 0;
    } else if (phase === 'explain') {
      graphPly = stepPly;
    } else {
      graphPly = Math.max(0, (momentPly ?? 1) - 1);
    }
  }
  const currentPosition = analysis?.positions[Math.min(graphPly, Math.max(0, (analysis?.positions.length ?? 1) - 1))];
  let currentScore = currentPosition?.lines[0]?.score ?? null;
  if (viewMode === 'explore' && alt?.status === 'ready') {
    currentScore = alt.result.linesAfter[0]?.score ?? currentScore;
  }

  const orientation: 'white' | 'black' = (() => {
    const base: 'white' | 'black' = userColor === 'b' ? 'black' : 'white';
    if (!flipped) return base;
    return base === 'white' ? 'black' : 'white';
  })();

  const canTryAlternative = Boolean(
    viewMode === 'explore' &&
      !alt &&
      analysis &&
      game &&
      explorePly < analysis.moves.length &&
      currentPosition &&
      currentPosition.fen.split(' ')[1] === userColor &&
      currentPosition.lines.length > 0,
  );

  // ── Effects ────────────────────────────────────────────────────────────────
  // Save Passbook puzzles when an analysis becomes complete.
  useEffect(() => {
    if (!game || !analysis || analysis.status !== 'complete') return;
    let active = true;
    (async () => {
      try {
        const existing = await repos.puzzlesForGame(game.id);
        const ids = new Set(existing.map((puzzle) => puzzle.id));
        const fresh = buildPuzzlesForGame(game, analysis).filter((puzzle) => !ids.has(puzzle.id));
        if (fresh.length > 0) await repos.savePuzzles(fresh);
        if (active) setPassbookCount(existing.length + fresh.length);
      } catch {
        if (active) setPassbookCount(0);
      }
    })();
    return () => {
      active = false;
    };
  }, [game, analysis]);

  // A newly finished (or loaded) analysis starts at the coach intro.
  const analysisKey = analysis ? `${analysis.gameId}:${analysis.version}:${analysis.updatedAt ?? 0}` : '';
  useEffect(() => {
    if (!analysisKey) return;
    setViewMode('coach');
    setPhase('intro');
    setMomentIdx(0);
    setStepIdx(0);
    setHintsLevel(0);
    setHintTexts([]);
    setTries(0);
    setBubble(null);
    setTypedMove('');
    setInputError(null);
    setCorrectInfo(null);
    setWrongBoard(null);
    setExplorePly(0);
    setAlt(null);
    setShowBest(false);
    setXrayOn(false);
    setFlipped(false);
    setMobileMoreOpen(false);
    setExplorePlaying(false);
  }, [analysisKey]);

  // The sample game starts analysing on its own so "Try a sample game" is one click.
  useEffect(() => {
    if (!game || game.source !== 'sample') return;
    if (status !== 'idle' || analysisState.outdated || autoStartedRef.current) return;
    autoStartedRef.current = true;
    analysisState.start(false);
  }, [game, status, analysisState]);

  // Clean up pending timers and searches on unmount.
  useEffect(
    () => () => {
      for (const timer of wrongTimersRef.current) window.clearTimeout(timer);
      wrongTimersRef.current = [];
      guessAbortRef.current?.abort();
      altAbortRef.current?.abort();
    },
    [],
  );

  // Animate the opponent's reply after trying an alternative in Explore.
  useEffect(() => {
    if (!alt || alt.status !== 'ready' || !alt.playing) return;
    if (alt.replyIndex >= alt.result.reply.length) {
      setAlt((current) => (current && current.status === 'ready' ? { ...current, playing: false } : current));
      return;
    }
    const timer = window.setTimeout(
      () => {
        setAlt((current) =>
          current && current.status === 'ready'
            ? { ...current, replyIndex: Math.min(current.result.reply.length, current.replyIndex + 1) }
            : current,
        );
      },
      reduced ? 40 : 720,
    );
    return () => window.clearTimeout(timer);
  }, [alt, reduced]);

  // Explore auto-play.
  useEffect(() => {
    if (viewMode !== 'explore' || !explorePlaying || alt || !analysis) return;
    if (explorePly >= analysis.moves.length) {
      setExplorePlaying(false);
      return;
    }
    const timer = window.setTimeout(
      () => setExplorePly((ply) => Math.min(analysis.moves.length, ply + 1)),
      reduced ? 60 : 900,
    );
    return () => window.clearTimeout(timer);
  }, [viewMode, explorePlaying, alt, analysis, explorePly, reduced]);

  // ── Helper functions ───────────────────────────────────────────────────────
  function recordAttempt(outcome: CoachAttemptRecord['outcome'], ply: number | null = momentPly, hints = hintsLevel) {
    if (!ply) return;
    setAttempts((previous) => {
      const filtered = previous.filter((attempt) => attempt.ply !== ply);
      return [...filtered, { ply, outcome, hintsUsed: hints }].sort((a, b) => a.ply - b.ply);
    });
  }

  function clearWrongTimers() {
    for (const timer of wrongTimersRef.current) window.clearTimeout(timer);
    wrongTimersRef.current = [];
  }

  function enterMoment(index: number) {
    clearWrongTimers();
    guessAbortRef.current?.abort();
    guessTokenRef.current += 1;
    setMomentIdx(index);
    setPhase('moment');
    setStepIdx(0);
    setHintsLevel(0);
    setHintTexts([]);
    setTries(0);
    setBubble(null);
    setTypedMove('');
    setInputError(null);
    setCorrectInfo(null);
    setWrongBoard(null);
    playSound('select');
  }

  function beginAsking() {
    guessAbortRef.current?.abort();
    guessTokenRef.current += 1;
    setPhase('asking');
    setTries(0);
    setHintsLevel(0);
    setHintTexts([]);
    setBubble(null);
    setTypedMove('');
    setInputError(null);
    setCorrectInfo(null);
  }

  function beginExplain() {
    clearWrongTimers();
    guessAbortRef.current?.abort();
    guessTokenRef.current += 1;
    setWrongBoard(null);
    setCorrectInfo(null);
    setStepIdx(0);
    setInputError(null);
    setPhase('explain');
  }

  function nextMoment() {
    clearWrongTimers();
    guessAbortRef.current?.abort();
    guessTokenRef.current += 1;
    if (momentIdx + 1 < keyMoments.length) {
      enterMoment(momentIdx + 1);
    } else {
      setWrongBoard(null);
      setCorrectInfo(null);
      setBubble(null);
      setPhase('summary');
      setMobileMoreOpen(false);
      playSound('success');
    }
  }

  function showSummary() {
    clearWrongTimers();
    guessAbortRef.current?.abort();
    guessTokenRef.current += 1;
    setWrongBoard(null);
    setCorrectInfo(null);
    setBubble(null);
    setPhase('summary');
  }

  function advanceExplain() {
    if (explainSteps.length === 0) return;
    if (stepIdx < explainSteps.length - 1) {
      setStepIdx(stepIdx + 1);
      playSound('select');
    } else {
      nextMoment();
    }
  }

  function previousExplain() {
    if (stepIdx > 0) setStepIdx(stepIdx - 1);
  }

  function showMe() {
    if (!momentScript || !momentMove) return;
    if (phase === 'moment' || phase === 'intro') {
      beginExplain();
      return;
    }
    if (phase === 'asking' || phase === 'scoring' || phase === 'wrong') {
      clearWrongTimers();
      guessAbortRef.current?.abort();
      guessTokenRef.current += 1;
      setCorrectInfo(null);
      setWrongBoard(null);
      setInputError(null);
      setBubble(null);
      recordAttempt('revealed');
      setPhase('revealed');
    }
  }

  function handleHint() {
    if (!momentScript || (phase !== 'asking' && phase !== 'wrong')) return;
    if (hintsLevel >= 3) return;
    const next = hintsLevel + 1;
    const text = next === 1 ? momentScript.hints.idea : next === 2 ? momentScript.hints.piece : momentScript.hints.square;
    const texts = [...hintTexts, text];
    setHintsLevel(next);
    setHintTexts(texts);
    setBubble(text);
    playSound('select');
  }

  async function submitGuess(uci: string) {
    if (!analysis || !game || !beforePos || !momentMove || !momentScript) return;
    if (phase !== 'asking') return;
    const controller = new AbortController();
    guessAbortRef.current?.abort();
    guessAbortRef.current = controller;
    const token = guessTokenRef.current + 1;
    guessTokenRef.current = token;
    setPhase('scoring');
    setInputError(null);
    setBubble(null);
    playSound('select');

    const beforeLines = beforePos.lines;
    const bestWin = beforeLines[0] ? winPercent(beforeLines[0].score, game.userColor) : 50;
    try {
      const result = await evaluateGuess({
        fenBefore: beforePos.fen,
        color: game.userColor,
        bestUci: beforeLines[0]?.pv[0] ?? null,
        bestWin,
        playedUci: uci,
        engine: getEngine(),
        nodes: ANALYSIS_CONFIG.profiles[settings.depth].deep.nodes,
        signal: controller.signal,
      });
      if (guessTokenRef.current !== token) return;
      if (!result.legal || !result.fenAfter) {
        setPhase('asking');
        setInputError('That move isn’t legal in this position.');
        return;
      }
      const san = uciToSan(beforePos.fen, uci) ?? uci;
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      if (result.correct) {
        const isBest = sameUci(beforeLines[0]?.pv[0], uci);
        setCorrectInfo({ san, uci, guessed: true, withinTolerance: !isBest, fenAfter: result.fenAfter, from, to });
        recordAttempt('correct');
        setPhase('correct');
        setTypedMove('');
        playSound('correct');
        return;
      }

      // Wrong guess: show the move, play the opponent's reply, undo, try again.
      const triesNow = tries + 1;
      setTries(triesNow);
      setTypedMove('');
      setPhase('wrong');
      playSound('wrong');
      const fenAfter = result.fenAfter;
      const reply = result.reply[0];
      const replySan = reply ? uciToSan(fenAfter, reply) ?? reply : null;
      const reveal = triesNow >= COACH_CONFIG.maxTries;
      setWrongBoard({ fen: fenAfter, lastMove: { from, to } });
      clearWrongTimers();
      wrongTimersRef.current.push(
        window.setTimeout(
          () => {
            if (guessTokenRef.current !== token) return;
            if (reply) {
              const applied = applyUci(fenAfter, reply);
              if (applied) {
                setWrongBoard({ fen: applied.fen, lastMove: { from: reply.slice(0, 2), to: reply.slice(2, 4) } });
              }
            }
          },
          reduced ? 40 : 560,
        ),
      );
      wrongTimersRef.current.push(
        window.setTimeout(
          () => {
            if (guessTokenRef.current !== token) return;
            setWrongBoard(null);
            if (reveal) {
              recordAttempt('revealed');
              setPhase('revealed');
              setBubble(null);
            } else {
              setPhase('asking');
              setBubble(replySan ? `Not quite. ${replySan} is the problem — try again.` : 'Not quite. Try another move.');
              setInputError(null);
            }
          },
          reduced ? 120 : 1250,
        ),
      );
    } catch {
      if (guessTokenRef.current !== token) return;
      if (controller.signal.aborted) return;
      setPhase('asking');
      setBubble('I couldn’t check that move just now. Try again.');
    }
  }

  function handleTypedSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!beforePos) return;
    if (!typedMove.trim()) {
      setInputError('Type a move first — for example Nf3 or g1f3.');
      return;
    }
    const resolved = resolveTypedMove(beforePos.fen, typedMove);
    if (!resolved) {
      setInputError('That move isn’t legal here. Try SAN like Nf3, or squares like g1f3.');
      return;
    }
    setInputError(null);
    void submitGuess(resolved.uci);
  }

  function primaryAction() {
    if (viewMode === 'explore') {
      if (alt && alt.status === 'ready') {
        advanceAltBubble();
      } else {
        setExplorePlaying((playing) => !playing);
      }
      return;
    }
    switch (phase) {
      case 'intro':
        if (hasMoments) enterMoment(0);
        else setPhase('summary');
        break;
      case 'moment':
        if (momentScript && momentScript.kind !== 'caughtIt' && settings.thinkFirst) beginAsking();
        else beginExplain();
        break;
      case 'correct':
      case 'revealed':
        beginExplain();
        break;
      case 'explain':
        advanceExplain();
        break;
      default:
        break;
    }
  }

  // ── Explore handlers ───────────────────────────────────────────────────────
  function backToGame() {
    altAbortRef.current?.abort();
    altTokenRef.current += 1;
    setAlt(null);
    setExplorePlaying(false);
  }

  function goToPly(ply: number) {
    if (!analysis) return;
    const clamped = Math.max(0, Math.min(analysis.moves.length, ply));
    setExplorePlaying(false);
    altAbortRef.current?.abort();
    altTokenRef.current += 1;
    setAlt(null);
    setExplorePly(clamped);
  }

  function switchMode(mode: ViewMode) {
    if (mode === viewMode) return;
    setExplorePlaying(false);
    altAbortRef.current?.abort();
    altTokenRef.current += 1;
    setAlt(null);
    if (mode === 'explore' && analysis) {
      if (viewMode === 'coach' && phase !== 'intro' && phase !== 'summary' && momentPly) {
        setExplorePly(Math.max(0, momentPly - 1));
      } else if (viewMode === 'coach' && phase === 'summary') {
        setExplorePly(analysis.moves.length);
      }
      setMobileMoreOpen(false);
    }
    setViewMode(mode);
  }

  async function startAlternative(uci: string) {
    if (!analysis || !game) return;
    const posIndex = explorePly;
    const before = analysis.positions[posIndex];
    if (!before) return;
    altAbortRef.current?.abort();
    const controller = new AbortController();
    altAbortRef.current = controller;
    const token = altTokenRef.current + 1;
    altTokenRef.current = token;
    setExplorePlaying(false);
    setAlt({ status: 'loading', uci, ply: posIndex });
    const profile = ANALYSIS_CONFIG.profiles[settings.depth];
    try {
      const result = await exploreAlternative({
        fenBefore: before.fen,
        playedUci: uci,
        color: game.userColor,
        linesBefore: before.lines,
        previousMove: parsed?.moves[posIndex - 1],
        engine: getEngine(),
        nodes: profile.deep.nodes,
        multipv: profile.deep.multipv,
        signal: controller.signal,
        onInfo: (info) => {
          if (altTokenRef.current !== token) return;
          setAlt((current) => (current && current.status === 'loading' ? { ...current, progress: info } : current));
        },
      });
      if (altTokenRef.current !== token) return;
      if (!result) {
        setAlt({ status: 'error', uci, ply: posIndex, error: 'That move can’t be analysed from here.' });
        return;
      }
      setAlt({ status: 'ready', uci, ply: posIndex, result, replyIndex: 0, bubbleIndex: 0, playing: true });
    } catch {
      if (altTokenRef.current !== token) return;
      if (controller.signal.aborted) return;
      setAlt({ status: 'error', uci, ply: posIndex, error: 'The search stopped before it finished. Try again.' });
    }
  }

  function advanceAltBubble() {
    setAlt((current) => {
      if (!current || current.status !== 'ready') return current;
      const max = Math.max(0, current.result.script.steps.length - 1);
      return { ...current, bubbleIndex: Math.min(max, current.bubbleIndex + 1) };
    });
  }

  function stepAltReply(delta: number) {
    setAlt((current) => {
      if (!current || current.status !== 'ready') return current;
      const max = current.result.reply.length;
      const next = Math.max(0, Math.min(max, current.replyIndex + delta));
      return { ...current, replyIndex: next, playing: false };
    });
  }

  function handleBoardMove(move: { from: string; to: string; promotion?: string }) {
    if (viewMode === 'coach') {
      if (phase !== 'asking') return;
      const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
      void submitGuess(uci);
      return;
    }
    if (viewMode === 'explore') {
      if (alt) return;
      const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
      void startAlternative(uci);
    }
  }

  // ── Keyboard ───────────────────────────────────────────────────────────────
  function handleKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase() ?? '';
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable === true;
    if (typing) return;
    const onButtonLike = tag === 'button' || tag === 'a' || target?.getAttribute('role') === 'button';
    if (!game || gameState !== 'ready' || !analysis) return;

    const key = event.key;
    if (key === 'f' || key === 'F') {
      event.preventDefault();
      setFlipped((value) => !value);
      return;
    }
    if (key === 'b' || key === 'B') {
      if (viewMode === 'explore' && !alt) {
        event.preventDefault();
        setShowBest((value) => !value);
      }
      return;
    }
    if (key === 'Escape') {
      if (alt) {
        event.preventDefault();
        backToGame();
      }
      return;
    }
    if (key === ' ' || key === 'Spacebar') {
      if (onButtonLike) return; // Native button activation handles Space.
      event.preventDefault();
      primaryAction();
      return;
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const direction = key === 'ArrowRight' ? 1 : -1;
      if (viewMode === 'explore') {
        event.preventDefault();
        if (alt && alt.status === 'ready') {
          if (key === 'ArrowLeft') stepAltReply(-1);
          else stepAltReply(1);
        } else {
          goToPly(explorePly + direction);
        }
        return;
      }
      if (!answersHidden && phase === 'explain') {
        event.preventDefault();
        if (key === 'ArrowLeft') previousExplain();
        else advanceExplain();
      }
    }
  }
  keyHandlerRef.current = handleKeyDown;

  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  // ── Early states ───────────────────────────────────────────────────────────
  if (gameState === 'loading') {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="aspect-square w-full max-w-xl rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }

  if (gameState === 'missing' || gameState === 'error' || !game) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16">
        <Card className="flex flex-col items-center p-7 text-center">
          <Pip state="thinking" className="h-28! w-28!" />
          <h1 className="mt-4 text-2xl font-semibold">
            {gameState === 'error' ? 'Couldn’t open this game' : 'We couldn’t find that game'}
          </h1>
          <p className="mt-2 text-sm text-muted text-pretty">
            {gameState === 'error'
              ? 'Something went wrong reading this browser’s storage. Try reloading the page.'
              : 'It may have been deleted from this browser, or the link is incomplete. You can import its PGN again.'}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            <Link href={activeUsername ? `/u/${encodeURIComponent(activeUsername)}` : '/'}>
              <Button variant="primary">Back to games</Button>
            </Link>
            <Link href="/import">
              <Button variant="secondary">Paste a PGN</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const backHref =
    game.source === 'chesscom' && game.userKey !== 'sample' && game.userKey !== 'local'
      ? `/u/${encodeURIComponent(game.userKey)}`
      : game.source === 'pgn'
        ? '/import'
        : '/';
  const backLabel = game.source === 'chesscom' && game.userKey !== 'sample' && game.userKey !== 'local' ? 'Games' : game.source === 'pgn' ? 'Import' : 'Home';
  const whiteName = game.white.name || 'White';
  const blackName = game.black.name || 'Black';
  const dateLabel = new Date(game.endTime * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
  const userAccuracy = analysis?.accuracy[userColor] ?? 0;
  const opponentAccuracy = analysis ? analysis.accuracy[userColor === 'w' ? 'b' : 'w'] : 0;
  const userIsWhite = userColor === 'w';

  // ── Analysis progress / setup panel ────────────────────────────────────────
  function renderAnalysisPanel() {
    if (status === 'checking') {
      return (
        <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
          <Skeleton className="aspect-square w-full max-w-[640px] rounded-xl" />
          <div className="space-y-3">
            <Skeleton className="h-36 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
            <p className="text-center text-xs text-muted lg:text-left">Opening saved analysis…</p>
          </div>
        </div>
      );
    }

    const running = status === 'running';
    const paused = status === 'paused';
    const failed = status === 'error';
    const totalPositions = progress?.totalPositions ?? (parsed ? parsed.moves.length + 1 : 1);
    const percent = (() => {
      if (!progress) return running ? 2 : 0;
      if (progress.stage === 'quick') return Math.min(85, Math.round((progress.positionsDone / Math.max(1, progress.totalPositions)) * 80));
      if (progress.stage === 'deep') {
        const base = 80;
        const deepFraction = progress.deepTotal > 0 ? progress.deepDone / progress.deepTotal : 1;
        return Math.min(99, Math.round(base + deepFraction * 19));
      }
      if (progress.stage === 'coaching' || progress.stage === 'done') return 100;
      return 2;
    })();
    const savedPositions = partial?.positions.length ?? 0;
    const savedDeep = partial?.deepPlies?.length ?? 0;

    return (
      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,420px)] lg:items-start">
        <div className="mx-auto w-full max-w-[620px]">
          <Board
            fen={parsed?.fens[0] ?? START_FEN}
            orientation={userColor === 'b' ? 'black' : 'white'}
            showCoordinates={settings.showCoordinates}
            boardLabel={running ? 'Game board while Stockfish analyses' : 'Game board'}
          />
          <p className="mt-2 px-1 text-xs text-muted">
            {whiteName} vs {blackName} · {game?.opening}
          </p>
        </div>
        <Card className="p-5">
          <div className="flex items-start gap-3">
            <Pip state={running ? 'thinking' : failed ? 'wince' : paused ? 'idle' : 'idle'} className="h-20! w-20!" />
            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-semibold">
                {running ? 'Analysing this game…' : failed ? 'The analysis stopped' : paused ? 'Analysis paused' : analysisState.outdated ? 'Refresh this analysis' : 'Ready when you are'}
              </h2>
              <p className="mt-1 text-sm text-muted text-pretty">
                {running
                  ? 'Stockfish is running on this device. You can keep this tab open or cancel — progress is saved and resumes later.'
                  : failed
                    ? analysisState.error
                    : paused
                      ? `Saved ${savedPositions} of ${totalPositions} positions${savedDeep > 0 ? ` and ${savedDeep} deep checks` : ''}. Resume where you left off, or start over.`
                      : analysisState.outdated
                        ? 'This game was analysed with different rules or depth. Run it again to see the latest coach.'
                        : `Stockfish 19 runs in a worker on your device. It checks all ${totalPositions} positions quickly, then looks deeper at the turning points. Nothing is uploaded.`}
              </p>
            </div>
          </div>

          {failed ? (
            <Alert tone="danger" className="mt-4" title="Analysis error">
              {analysisState.error ?? 'Unknown error'}
            </Alert>
          ) : null}

          {running ? (
            <div className="mt-4" aria-live="polite">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-text">{stageLabel(progress?.stage ?? 'preparing')}</span>
                <span className="font-mono text-muted">{percent}%</span>
              </div>
              <div
                className="h-2 w-full overflow-hidden rounded-full bg-surface-2"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-label="Analysis progress"
                data-testid="analysis-progress"
              >
                <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${percent}%` }} />
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11px] text-muted">
                <span>
                  {progress?.stage === 'deep'
                    ? `Deep pass ${progress.deepDone} of ${progress.deepTotal || '…'}`
                    : `${progress?.positionsDone ?? 0} of ${totalPositions} positions`}
                </span>
                {progress?.searchDepth !== undefined ? (
                  <span>
                    depth {progress.searchDepth}
                    {progress.liveScore ? ` · score ${formatScore(progress.liveScore)}` : ''}
                  </span>
                ) : null}
              </div>
              <div className="mt-4 flex items-center justify-between gap-2">
                <p className="text-xs text-muted">You can switch tabs; analysis keeps going.</p>
                <Button variant="secondary" onClick={analysisState.cancel} loading={analysisState.cancelling} disabled={analysisState.cancelling}>
                  {analysisState.cancelling ? 'Stopping…' : 'Cancel'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <div>
                <span className="mb-1.5 block text-[11px] font-medium tracking-wide text-muted uppercase">Engine depth</span>
                <SegmentedControl<AnalysisDepthSetting>
                  ariaLabel="Analysis depth"
                  value={settings.depth}
                  onChange={(value) => {
                    void updateSettings({ depth: value });
                  }}
                  disabled={paused || analysisState.outdated ? false : undefined}
                  options={(Object.keys(DEPTH_LABELS) as AnalysisDepthSetting[]).map((value) => ({ value, label: DEPTH_LABELS[value] }))}
                />
                <p className="mt-1.5 text-xs text-muted">{DEPTH_NOTES[settings.depth]}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {paused ? (
                  <>
                    <Button variant="primary" onClick={() => analysisState.start(true)}>
                      <Play className="size-4" aria-hidden />
                      Resume analysis
                    </Button>
                    <Button variant="secondary" onClick={() => analysisState.start(false)}>
                      <RotateCcw className="size-4" aria-hidden />
                      Start over
                    </Button>
                  </>
                ) : (
                  <Button variant="primary" onClick={() => analysisState.start(false)}>
                    <Brain className="size-4" aria-hidden />
                    {analysisState.outdated ? 'Re-analyse game' : failed ? 'Try again' : 'Analyse game'}
                  </Button>
                )}
                {savedPositions > 0 && !paused ? (
                  <Button variant="ghost" onClick={() => analysisState.start(true)}>
                    Resume saved progress
                  </Button>
                ) : null}
              </div>
              <p className="flex items-center gap-1.5 text-[11px] text-muted">
                <Lock className="size-3" aria-hidden />
                First run usually takes a few seconds. Results are cached in this browser forever.
              </p>
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (!analysis || status !== 'complete') {
    return (
      <div className="mx-auto w-full max-w-[1400px] px-3 pt-4 pb-24 sm:px-5 sm:pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href={backHref}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-sm text-muted transition-colors hover:border-border-strong hover:text-text"
            >
              <ArrowLeft className="size-4" aria-hidden />
              {backLabel}
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold sm:text-lg">
                {userIsWhite ? `${whiteName} vs ${blackName}` : `${blackName} vs ${whiteName}`}
              </h1>
              <p className="truncate text-xs text-muted">
                You played {userIsWhite ? 'White' : 'Black'} · {game.opening} · {TIME_LABELS[game.timeClass]} · {dateLabel}
              </p>
            </div>
          </div>
        </div>
        {renderAnalysisPanel()}
      </div>
    );
  }

  // ── Board state for the completed review ───────────────────────────────────
  const positions = analysis.positions;
  const moves = analysis.moves;
  const lastPly = positions.length - 1;

  function computeBoardView(): BoardView {
    if (!game || !analysis) return { fen: START_FEN, arrows: [], lastMove: null, interactive: false };
    if (viewMode === 'explore') {
      if (alt) {
        const basePos = positions[alt.ply];
        if (alt.status === 'loading' || alt.status === 'error') {
          const best = basePos?.lines[0]?.pv[0];
          const arrows = compactArrows([
            arrowFromUci(alt.uci, 'played'),
            best && !sameUci(best, alt.uci) ? arrowFromUci(best, 'best') : null,
          ]);
          return { fen: basePos?.fen ?? START_FEN, arrows, lastMove: null, interactive: false };
        }
        const result = alt.result;
        const reply = result.reply;
        const ri = Math.max(0, Math.min(reply.length, alt.replyIndex));
        const fen = ri === 0 ? result.fenAfter : reply[ri - 1].fen;
        const lastMove =
          ri === 0
            ? { from: alt.uci.slice(0, 2), to: alt.uci.slice(2, 4) }
            : { from: reply[ri - 1].uci.slice(0, 2), to: reply[ri - 1].uci.slice(2, 4) };
        const nextReply = ri < reply.length ? reply[ri].uci : null;
        const arrows =
          ri === 0
            ? compactArrows([arrowFromUci(alt.uci, 'played'), arrowFromUci(nextReply, 'threat')])
            : compactArrows([arrowFromUci(nextReply, 'threat')]);
        return { fen, arrows, lastMove, interactive: false };
      }
      const pos = positions[explorePly];
      const move = explorePly > 0 ? moves[explorePly - 1] : undefined;
      return {
        fen: pos?.fen ?? START_FEN,
        arrows: exploreArrowsFor({ positions, moves, ply: explorePly, userColor, showBest }),
        lastMove: move ? { from: move.uci.slice(0, 2), to: move.uci.slice(2, 4) } : null,
        interactive: canTryAlternative,
        movableColor: userColor,
      };
    }

    const prevMove = momentPly && momentPly >= 2 ? moves[momentPly - 2] : undefined;
    const prevLast = prevMove ? { from: prevMove.uci.slice(0, 2), to: prevMove.uci.slice(2, 4) } : null;
    const beforeFen = beforePos?.fen ?? START_FEN;
    const hintSquares =
      hintsLevel >= 2 && momentScript
        ? { piece: momentScript.hintSquares.piece, target: hintsLevel >= 3 ? momentScript.hintSquares.target : undefined }
        : undefined;

    switch (phase) {
      case 'intro':
        return { fen: positions[0]?.fen ?? START_FEN, arrows: [], lastMove: null, interactive: false };
      case 'moment':
        return { fen: beforeFen, arrows: [], lastMove: prevLast, interactive: false };
      case 'asking':
        return { fen: beforeFen, arrows: [], lastMove: prevLast, interactive: true, movableColor: userColor, hintSquares };
      case 'scoring':
        return { fen: beforeFen, arrows: [], lastMove: prevLast, interactive: false, hintSquares };
      case 'wrong':
        return wrongBoard
          ? { fen: wrongBoard.fen, arrows: [], lastMove: wrongBoard.lastMove, interactive: false }
          : { fen: beforeFen, arrows: [], lastMove: prevLast, interactive: false };
      case 'correct':
        if (!correctInfo) return { fen: beforeFen, arrows: compactArrows([bestArrow]), lastMove: prevLast, interactive: false };
        return {
          fen: correctInfo.fenAfter,
          arrows: compactArrows([
            sameUci(correctInfo.uci, bestUci) ? arrowFromUci(correctInfo.uci, 'best') : bestArrow,
          ]),
          lastMove: { from: correctInfo.from, to: correctInfo.to },
          interactive: false,
        };
      case 'revealed':
        return { fen: beforeFen, arrows: compactArrows([bestArrow]), lastMove: prevLast, interactive: false };
      case 'explain':
        return {
          fen: explainStep?.fen ?? beforeFen,
          arrows: explainStep?.arrows ?? [],
          lastMove:
            stepPly === momentPly
              ? momentMove
                ? { from: momentMove.uci.slice(0, 2), to: momentMove.uci.slice(2, 4) }
                : prevLast
              : prevLast,
          interactive: false,
        };
      case 'summary':
      default:
        return {
          fen: positions[lastPly]?.fen ?? START_FEN,
          arrows: [],
          lastMove: moves[moves.length - 1] ? { from: moves[moves.length - 1].uci.slice(0, 2), to: moves[moves.length - 1].uci.slice(2, 4) } : null,
          interactive: false,
        };
    }
  }

  const boardView = computeBoardView();
  const xrayPieces = xrayOn && !answersHidden ? computeXray(boardView.fen, userColor) : undefined;
  const currentTurn: Color = boardView.fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const explorePos = positions[alt && alt.status !== 'loading' && alt.status !== 'error' ? alt.ply : explorePly] ?? positions[0];
  const notePly = Math.max(1, Math.min(Math.max(1, moves.length), alt && alt.status === 'ready' ? alt.ply : explorePly));
  const currentNote = notes.find((item) => item.ply === notePly);
  const cardTheme: 'dark' | 'light' = settings.theme === 'light' ? 'light' : 'dark';

  // Clock events keyed by ply for coach hints.
  const clockEventForPly = new Map<number, ClockEvent>();
  if (clockReport?.available) {
    for (const event of [...clockReport.rushed, ...clockReport.timeTrouble]) clockEventForPly.set(event.ply, event);
  }
  const momentClockEvent = momentPly ? clockEventForPly.get(momentPly) : undefined;

  // ── Pip state & bubble text for Coach ──────────────────────────────────────
  let pipState: PipState = 'idle';
  let coachBubble = '';
  let coachBadge: { label: string; tone: BadgeTone } | null = null;

  if (viewMode === 'explore') {
    pipState = alt ? (alt.status === 'loading' ? 'thinking' : alt.status === 'error' ? 'wince' : 'point') : 'idle';
  } else {
    switch (phase) {
      case 'intro':
        pipState = 'idle';
        coachBubble = hasMoments
          ? `Hi, I'm Pip. I found ${keyMoments.length} key ${keyMoments.length === 1 ? 'moment' : 'moments'} in this game. At each one I'll rewind to your move and ask what you'd play — before I show you anything.`
          : `I looked through the whole game and found no clear turning points. That's a clean game! Step through it in Explore, or pick another game to review.`;
        break;
      case 'moment':
        pipState = 'point';
        coachBadge = { label: momentMeta.title, tone: momentScript?.kind === 'caughtIt' ? 'good' : momentScript?.kind === 'passedBy' ? 'accent' : 'warning' };
        if (momentMove && momentPly) {
          if (momentScript?.kind === 'caughtIt') {
            coachBubble = `${momentMeta.meaning} You found ${momentMove.san} on move ${Math.ceil(momentPly / 2)}. Let's look at why it was so strong.`;
          } else if (settings.thinkFirst) {
            coachBubble = `${momentMeta.meaning} On move ${Math.ceil(momentPly / 2)} you played ${momentMove.san}. Let's rewind — can you find a better move?`;
          } else {
            coachBubble = `${momentMeta.meaning} On move ${Math.ceil(momentPly / 2)} you played ${momentMove.san}. Let's see what was happening.`;
          }
        } else {
          coachBubble = 'This moment changed the game.';
        }
        break;
      case 'asking':
        pipState = hintsLevel > 0 ? 'point' : 'idle';
        coachBadge = { label: 'Your turn', tone: 'accent' };
        coachBubble = bubble ?? 'What would you play here? Drag a piece, click a move, or type it below.';
        break;
      case 'scoring':
        pipState = 'thinking';
        coachBadge = { label: 'Checking', tone: 'idea' };
        coachBubble = 'Checking your move with Stockfish…';
        break;
      case 'wrong':
        pipState = 'wince';
        coachBadge = { label: 'Not quite', tone: 'danger' };
        coachBubble = 'Not quite — watch what their reply does.';
        break;
      case 'correct':
        pipState = 'cheer';
        coachBadge = { label: 'Correct', tone: 'good' };
        coachBubble = correctInfo
          ? correctInfo.withinTolerance
            ? `Good — ${correctInfo.san} keeps almost all of the advantage. That counts.`
            : `Yes! ${correctInfo.san} is the move.`
          : 'Yes, that’s the move!';
        break;
      case 'revealed':
        pipState = 'point';
        coachBadge = { label: 'Revealed', tone: 'warning' };
        coachBubble = bestUci
          ? `The move was ${momentScript?.bestSan ?? bestUci}. Take a look at the green arrow — then I'll explain why.`
          : 'There was a stronger move here. Let me show you what happened.';
        break;
      case 'explain':
        pipState = momentScript?.kind === 'caughtIt' ? 'cheer' : 'point';
        coachBadge = { label: momentMeta.title, tone: momentScript?.kind === 'caughtIt' ? 'good' : momentScript?.kind === 'passedBy' ? 'accent' : 'warning' };
        coachBubble = explainStep?.text ?? '';
        break;
      case 'summary':
        pipState = hasMoments && (userAccuracy >= 70 || keyMoments.some((ply) => moves[ply - 1]?.color === userColor && ['best', 'great', 'brilliant'].includes(moves[ply - 1]?.badge))) ? 'promote' : 'cheer';
        break;
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-3 pt-4 pb-28 sm:px-5 sm:pt-5 lg:pb-10">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <Link
            href={backHref}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-sm text-muted transition-colors hover:border-border-strong hover:text-text"
          >
            <ArrowLeft className="size-4" aria-hidden />
            <span className="hidden sm:inline">{backLabel}</span>
          </Link>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold sm:text-lg">
              {userIsWhite ? `${whiteName} vs ${blackName}` : `${blackName} vs ${whiteName}`}
            </h1>
            <p className="truncate text-xs text-muted">
              You played {userIsWhite ? 'White' : 'Black'} · {game.opening}
              <span className="hidden sm:inline"> · {TIME_LABELS[game.timeClass]} · {dateLabel}</span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {!answersHidden ? (
            <>
              <Badge tone={accuracyTone(userAccuracy)} data-testid="user-accuracy">
                <Sparkles className="size-3" aria-hidden />
                You {userAccuracy.toFixed(1)}%
              </Badge>
              <Badge tone="muted">Opponent {opponentAccuracy.toFixed(1)}%</Badge>
            </>
          ) : null}
          <Badge tone="muted" className="hidden sm:inline-flex">
            {DEPTH_LABELS[settings.depth]}
          </Badge>
          <Button
            variant={xrayOn ? 'primary' : 'secondary'}
            size="sm"
            aria-pressed={xrayOn}
            disabled={answersHidden}
            onClick={() => setXrayOn((value) => !value)}
            title={answersHidden ? 'X-ray becomes available after you answer' : 'Show threatened and defended pieces'}
          >
            <Eye className="size-4" aria-hidden />
            <span className="hidden sm:inline">X-ray</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setFlipped((value) => !value)} aria-label="Flip board (F)" title="Flip board (F)">
            <FlipVertical2 className="size-4" aria-hidden />
            <span className="hidden sm:inline">Flip</span>
          </Button>
          <Link
            href="/settings"
            aria-label="Settings"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-muted transition-colors hover:border-border-strong hover:text-text"
          >
            <Settings className="size-4" aria-hidden />
          </Link>
        </div>
      </div>

      {/* Mode switch */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl<ViewMode>
          ariaLabel="Review mode"
          value={viewMode}
          onChange={switchMode}
          options={[
            { value: 'coach', label: <><Brain className="size-3.5" aria-hidden /> Coach</>, icon: undefined },
            { value: 'explore', label: <><Eye className="size-3.5" aria-hidden /> Explore</> },
          ]}
        />
        <div className="hidden items-center gap-3 text-[11px] text-muted md:flex">
          <span className="inline-flex items-center gap-1.5"><Kbd>←</Kbd><Kbd>→</Kbd> step</span>
          <span className="inline-flex items-center gap-1.5"><Kbd>Space</Kbd> continue</span>
          <span className="inline-flex items-center gap-1.5"><Kbd>F</Kbd> flip</span>
          <span className="inline-flex items-center gap-1.5"><Kbd>B</Kbd> best move</span>
        </div>
        <p className="font-mono text-[11px] text-muted md:hidden">
          {viewMode === 'explore' ? `Move ${Math.ceil((alt ? alt.ply : explorePly) / 2)} of ${Math.ceil(lastPly / 2)}` : `Key moment ${hasMoments ? Math.min(momentIdx + 1, keyMoments.length) : 0} of ${keyMoments.length}`}
        </p>
      </div>

      <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_430px]">
        {/* Board column */}
        <section className="min-w-0" aria-label="Board and evaluation">
          <div className="mx-auto flex w-full max-w-[680px] gap-2 sm:gap-3 lg:mx-0">
            {!answersHidden ? <EvalBar score={currentScore} className="hidden sm:flex" /> : null}
            <div className="min-w-0 flex-1">
              {!answersHidden ? (
                <div className="mb-2 flex items-center gap-2 sm:hidden">
                  <EvalBarHorizontal score={currentScore} />
                  <span className="shrink-0 font-mono text-xs font-semibold">{formatScore(currentScore)}</span>
                </div>
              ) : null}
              <Board
                fen={boardView.fen}
                orientation={orientation}
                arrows={boardView.arrows}
                lastMove={boardView.lastMove}
                interactive={boardView.interactive}
                movableColor={boardView.movableColor}
                onMove={handleBoardMove}
                xray={xrayPieces}
                showCoordinates={settings.showCoordinates}
                hintSquares={boardView.hintSquares}
                boardLabel={viewMode === 'explore' ? 'Explore board' : 'Review board'}
              />
              {/* Status strip */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-1 text-[11px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={cn(
                      'inline-block size-2.5 rounded-full ring-1 ring-border-strong',
                      currentTurn === 'w' ? 'bg-[#ECEAE3]' : 'bg-[#12141C]',
                    )}
                    aria-hidden
                  />
                  {currentTurn === 'w' ? 'White' : 'Black'} to move
                  {viewMode === 'coach' && phase === 'asking' ? ' · your move' : ''}
                </span>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {!answersHidden ? (
                    <>
                      <span className="inline-flex items-center gap-1"><span className="inline-block h-[3px] w-4 rounded bg-good" aria-hidden /> Best</span>
                      <span className="inline-flex items-center gap-1"><span className="inline-block h-[2px] w-4 rounded bg-danger" aria-hidden /> Played</span>
                      <span className="inline-flex items-center gap-1"><span className="inline-block h-[2px] w-4 border-t-2 border-dashed border-idea" aria-hidden /> Threat</span>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-muted">
                      <Lock className="size-3" aria-hidden />
                      Arrows, evaluation and badges are hidden while you think
                    </span>
                  )}
                </div>
              </div>
              {xrayPieces && xrayPieces.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[11px] text-muted" data-testid="xray-legend">
                  <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-full border-2 border-danger bg-danger/30" aria-hidden /> Your piece is threatened</span>
                  <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-full border-2 border-good bg-good/30" aria-hidden /> Their piece is takeable</span>
                  <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-full border-2 border-warning bg-warning/30" aria-hidden /> Attacked and defended evenly</span>
                </div>
              ) : null}
            </div>
          </div>
        </section>

        {/* Right column */}
        <aside className="min-w-0 space-y-3">
          {viewMode === 'coach' ? (
            <Card className="overflow-hidden">
              {/* Coach header */}
              <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="font-pixel text-sm text-accent">Pip</span>
                  {coachBadge && !answersHidden || (coachBadge && ['correct', 'revealed', 'explain', 'intro'].includes(phase)) ? (
                    <Badge tone={coachBadge.tone} pixel>
                      {coachBadge.label}
                    </Badge>
                  ) : null}
                  {phase !== 'summary' ? (
                    <span className="truncate text-xs text-muted">
                      Key moment {hasMoments ? Math.min(momentIdx + 1, keyMoments.length) : 0} of {keyMoments.length}
                    </span>
                  ) : (
                    <span className="text-xs text-muted">Summary</span>
                  )}
                </div>
                {phase !== 'summary' ? (
                  <button
                    type="button"
                    onClick={showSummary}
                    className="shrink-0 rounded-md px-2 py-1 text-[11px] text-muted transition-colors hover:bg-surface-2 hover:text-text"
                  >
                    Skip to summary
                  </button>
                ) : null}
              </div>

              {/* Bubble */}
              {phase !== 'summary' ? (
                <div className="p-4">
                  <div className="flex items-start gap-3">
                    <Pip state={pipState} size={3} className="mt-0.5" />
                    <div
                      className="relative min-h-[76px] flex-1 rounded-2xl rounded-tl-md border border-border bg-surface-2 px-3.5 py-3 text-sm leading-relaxed text-text"
                      aria-live="polite"
                      data-testid="coach-bubble"
                    >
                      {coachBubble}
                    </div>
                  </div>

                  {/* Phase-specific controls */}
                  {phase === 'intro' ? (
                    <div className="mt-4 space-y-3">
                      {hasMoments ? (
                        <ol className="space-y-1.5">
                          {keyMoments.map((ply, index) => {
                            const move = moves[ply - 1];
                            if (!move) return null;
                            const ky = move.color === 'w' ? 'W' : 'B';
                            return (
                              <li key={ply} className="flex items-center gap-2 text-xs text-muted">
                                <span className="font-mono text-[11px] text-muted">{index + 1}.</span>
                                <span className="font-mono text-text">{Math.ceil(ply / 2)}{move.color === 'w' ? '.' : '...'} {move.san}</span>
                                <span className="text-muted">({ky})</span>
                                <span className="ml-auto">Move {Math.ceil(ply / 2)}</span>
                              </li>
                            );
                          })}
                        </ol>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        <Button variant="primary" onClick={() => (hasMoments ? enterMoment(0) : setPhase('summary'))}>
                          {hasMoments ? 'Start reviewing' : 'See summary'}
                          <ArrowRight className="size-4" aria-hidden />
                        </Button>
                        <Button variant="secondary" onClick={() => { setExplorePly(0); setExplorePlaying(false); setAlt(null); setViewMode('explore'); }}>
                          <Eye className="size-4" aria-hidden />
                          Explore all moves
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {phase === 'moment' ? (
                    <div className="mt-4 space-y-3">
                      {momentClockEvent ? (
                        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-text">
                          <Clock3 className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                          <span>
                            {momentClockEvent.kind === 'rushed'
                              ? `Rushed: you spent ${momentClockEvent.spentSeconds.toFixed(0)}s here with ${formatClock(momentClockEvent.clockSeconds)} still on the clock.`
                              : `Time trouble: you had ${formatClock(momentClockEvent.clockSeconds)} left when you played this.`}
                          </span>
                        </div>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        <Button variant="primary" onClick={primaryAction}>
                          {momentScript?.kind === 'caughtIt' || !settings.thinkFirst ? (
                            <>
                              <Eye className="size-4" aria-hidden />
                              Show me why
                            </>
                          ) : (
                            <>
                              <Target className="size-4" aria-hidden />
                              Find the move
                            </>
                          )}
                        </Button>
                        {momentScript?.kind !== 'caughtIt' && settings.thinkFirst ? (
                          <Button variant="ghost" onClick={showMe}>
                            Show me
                          </Button>
                        ) : null}
                        <Button variant="ghost" onClick={nextMoment}>
                          <SkipForward className="size-4" aria-hidden />
                          {isLastMoment ? 'Skip to summary' : 'Skip moment'}
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {phase === 'asking' || phase === 'scoring' || phase === 'wrong' ? (
                    <div className="mt-4 space-y-3">
                      {hintTexts.length > 0 ? (
                        <div className="rounded-lg border border-idea/25 bg-idea-soft px-3 py-2" data-testid="hint-list">
                          <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-idea uppercase">
                            <Lightbulb className="size-3" aria-hidden />
                            Hints used ({hintTexts.length}/3)
                          </p>
                          <ul className="space-y-1 text-[13px] text-text">
                            {hintTexts.map((text, index) => (
                              <li key={index} className="flex gap-1.5">
                                <span className="font-mono text-[11px] text-idea">{index + 1}.</span>
                                <span>{text}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      <form onSubmit={handleTypedSubmit} className="flex gap-2" noValidate>
                        <label htmlFor="typed-move" className="visually-hidden">
                          Type your move
                        </label>
                        <Input
                          id="typed-move"
                          value={typedMove}
                          onChange={(event) => {
                            setTypedMove(event.target.value);
                            if (inputError) setInputError(null);
                          }}
                          placeholder="Type a move: Nf3 or g1f3"
                          autoComplete="off"
                          autoCapitalize="off"
                          spellCheck={false}
                          disabled={phase !== 'asking'}
                          aria-invalid={inputError ? true : undefined}
                          aria-describedby={inputError ? 'typed-move-error' : undefined}
                          className="font-mono"
                        />
                        <Button type="submit" variant="primary" disabled={phase !== 'asking' || !typedMove.trim()}>
                          Play
                        </Button>
                      </form>
                      {inputError ? (
                        <p id="typed-move-error" role="alert" className="text-xs text-danger">
                          {inputError}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="secondary" size="sm" onClick={handleHint} disabled={phase !== 'asking' || hintsLevel >= 3}>
                          <Lightbulb className="size-4" aria-hidden />
                          {hintsLevel >= 3 ? 'No more hints' : hintsLevel === 0 ? 'Hint: the idea' : hintsLevel === 1 ? 'Hint: the piece' : 'Hint: the square'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={showMe} disabled={phase === 'scoring'}>
                          <Eye className="size-4" aria-hidden />
                          Show me
                        </Button>
                        <span className="ml-auto text-[11px] text-muted">
                          {tries > 0 ? `${COACH_CONFIG.maxTries - tries} ${COACH_CONFIG.maxTries - tries === 1 ? 'try' : 'tries'} left` : 'Drag, click or type'}
                        </span>
                      </div>
                      {phase === 'asking' ? (
                        <p className="text-[11px] text-muted">
                          A guess counts if it is the best move or within {COACH_CONFIG.guessTolerance}% of it. After {COACH_CONFIG.maxTries} tries Pip reveals the move.
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {phase === 'correct' ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button variant="primary" onClick={beginExplain}>
                        See why
                        <ArrowRight className="size-4" aria-hidden />
                      </Button>
                      <Button variant="ghost" onClick={nextMoment}>
                        <SkipForward className="size-4" aria-hidden />
                        {isLastMoment ? 'Go to summary' : 'Next moment'}
                      </Button>
                    </div>
                  ) : null}

                  {phase === 'revealed' ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button variant="primary" onClick={beginExplain}>
                        Explain why
                        <ArrowRight className="size-4" aria-hidden />
                      </Button>
                      <Button variant="ghost" onClick={nextMoment}>
                        <SkipForward className="size-4" aria-hidden />
                        {isLastMoment ? 'Go to summary' : 'Next moment'}
                      </Button>
                    </div>
                  ) : null}

                  {phase === 'explain' && explainStep ? (
                    <div className="mt-4 space-y-3">
                      <div className="flex items-center gap-1.5" aria-label={`Explanation bubble ${safeStepIdx + 1} of ${explainSteps.length}`}>
                        {explainSteps.map((_, index) => (
                          <span
                            key={index}
                            className={cn('h-1.5 flex-1 rounded-full transition-colors', index <= safeStepIdx ? 'bg-accent' : 'bg-surface-3')}
                            aria-hidden
                          />
                        ))}
                        <span className="ml-1 font-mono text-[11px] text-muted">
                          {safeStepIdx + 1}/{explainSteps.length}
                        </span>
                      </div>
                      {momentClockEvent ? (
                        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-text">
                          <Clock3 className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                          <span>
                            {momentClockEvent.kind === 'rushed'
                              ? `Rushed move: ${momentClockEvent.spentSeconds.toFixed(0)}s spent with ${formatClock(momentClockEvent.clockSeconds)} left.`
                              : `Time trouble: ${formatClock(momentClockEvent.clockSeconds)} left on the clock.`}
                          </span>
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="secondary" size="sm" onClick={previousExplain} disabled={safeStepIdx === 0}>
                          <ChevronLeft className="size-4" aria-hidden />
                          Back
                        </Button>
                        <Button variant="primary" size="sm" onClick={advanceExplain}>
                          {safeStepIdx < explainSteps.length - 1 ? 'Next' : isLastMoment ? 'See summary' : 'Next key moment'}
                          <ChevronRight className="size-4" aria-hidden />
                        </Button>
                        <span className="ml-auto hidden items-center gap-1.5 text-[11px] text-muted sm:inline-flex">
                          <Kbd>Space</Kbd> next
                        </span>
                      </div>
                      {momentScript ? (
                        <div className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-xs text-muted">
                          <span className="font-medium text-text">Lesson:</span> {momentScript.lesson}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Summary */}
              {phase === 'summary' ? (
                <div className="space-y-4 p-4">
                  <div className="flex items-start gap-3">
                    <Pip state={pipState} size={3} className="mt-0.5" />
                    <div className="flex-1 rounded-2xl rounded-tl-md border border-border bg-surface-2 px-3.5 py-3 text-sm leading-relaxed" aria-live="polite">
                      {hasMoments
                        ? `That's the game. You worked through ${keyMoments.length} key ${keyMoments.length === 1 ? 'moment' : 'moments'}${passbookCount > 0 ? `, and I saved ${passbookCount} ${passbookCount === 1 ? 'puzzle' : 'puzzles'} to your Passbook` : ''}.`
                        : `Clean game — nothing to correct here. ${passbookCount > 0 ? `${passbookCount} ${passbookCount === 1 ? 'puzzle was' : 'puzzles were'} saved to your Passbook.` : 'Keep it up.'}`}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-border bg-surface-2/60 p-3">
                      <p className="text-[11px] tracking-wide text-muted uppercase">Your accuracy</p>
                      <p className="mt-1 font-mono text-2xl font-semibold text-text">{userAccuracy.toFixed(1)}%</p>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-2/60 p-3">
                      <p className="text-[11px] tracking-wide text-muted uppercase">Opponent</p>
                      <p className="mt-1 font-mono text-2xl font-semibold text-text">{opponentAccuracy.toFixed(1)}%</p>
                    </div>
                  </div>

                  {hasMoments ? (
                    <div>
                      <h3 className="mb-2 text-sm font-semibold">Key moments</h3>
                      <ul className="space-y-1.5">
                        {keyMoments.map((ply, index) => {
                          const move = moves[ply - 1];
                          if (!move) return null;
                          const meta = BADGE_META[move.badge];
                          const sc = buildCoachScript({ move, positions, tone: settings.tone });
                          return (
                            <li key={ply}>
                              <button
                                type="button"
                                onClick={() => {
                                  clearWrongTimers();
                                  guessAbortRef.current?.abort();
                                  guessTokenRef.current += 1;
                                  setMomentIdx(index);
                                  setStepIdx(0);
                                  setHintsLevel(0);
                                  setHintTexts([]);
                                  setTries(0);
                                  setBubble(null);
                                  setCorrectInfo(null);
                                  setWrongBoard(null);
                                  setPhase('explain');
                                }}
                                className="flex w-full items-center gap-2.5 rounded-lg border border-border bg-surface-2/50 px-3 py-2 text-left text-sm transition-colors hover:border-border-strong hover:bg-surface-2"
                              >
                                <span className="font-mono text-xs text-muted">{Math.ceil(ply / 2)}{move.color === 'w' ? '.' : '...'}</span>
                                <span className="font-mono text-text">{move.san}</span>
                                <Badge tone={MOMENT_META[sc.kind].title === 'Caught It' ? 'good' : sc.kind === 'passedBy' ? 'accent' : 'warning'} pixel>
                                  {MOMENT_META[sc.kind].title}
                                </Badge>
                                <Badge tone={meta.tone} className="ml-auto">
                                  {meta.label}
                                </Badge>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : (
                    <p className="rounded-lg border border-good/30 bg-good-soft px-3 py-2 text-sm text-text">
                      <Trophy className="mr-1.5 inline size-4 text-good" aria-hidden />
                      No mistakes, no missed wins, and no clear missed tactics.
                    </p>
                  )}

                  {recap ? (
                    <div className="rounded-xl border border-border bg-surface-2/50 p-3.5 text-sm" data-testid="learning-recap">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold">Learning recap</h3>
                        <span className="font-mono text-[11px] text-muted">
                          {recap.attempted} attempted · {recap.correct} correct · {recap.revealed} revealed · {recap.hintsUsed} hints
                        </span>
                      </div>
                      <p className="mt-2 flex gap-2"><span className="mt-0.5 shrink-0 font-semibold text-good">Strength</span><span className="text-text">{recap.strength}</span></p>
                      <p className="mt-1.5 flex gap-2"><span className="mt-0.5 shrink-0 font-semibold text-warning">Pattern</span><span className="text-text">{recap.pattern}</span></p>
                      <p className="mt-1.5 flex gap-2"><span className="mt-0.5 shrink-0 font-semibold text-accent">Next</span><span className="text-text">{recap.nextAction.description}</span></p>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap gap-2">
                    {replayCandidate ? (
                      <Link href={`/replay/${encodeURIComponent(game.id)}?ply=${replayCandidate.ply}`}>
                        <Button variant="primary">
                          <Target className="size-4" aria-hidden />
                          Replay It Out
                        </Button>
                      </Link>
                    ) : null}
                    <Link href="/train">
                      <Button variant={replayCandidate ? 'secondary' : 'primary'}>
                        <Sparkles className="size-4" aria-hidden />
                        Train Passbook{passbookCount > 0 ? ` (${passbookCount})` : ''}
                      </Button>
                    </Link>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setExplorePly(0);
                        setShowBest(false);
                        setAlt(null);
                        setViewMode('explore');
                      }}
                    >
                      <Eye className="size-4" aria-hidden />
                      Explore all moves
                    </Button>
                    <Button variant="ghost" onClick={() => enterMoment(0)} disabled={!hasMoments}>
                      <RotateCcw className="size-4" aria-hidden />
                      Replay key moments
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    <Link href={backHref} className="text-accent underline-offset-2 hover:underline">
                      {game.source === 'sample' ? 'Try your own games' : 'Back to games'}
                    </Link>
                    <Link href="/import" className="text-muted underline-offset-2 hover:underline">
                      Review a pasted PGN
                    </Link>
                  </div>
                </div>
              ) : null}
            </Card>
          ) : (
            /* ── Explore panel ── */
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="font-pixel text-sm text-accent">Pip</span>
                  <Badge tone="idea" pixel>Explore</Badge>
                </div>
                <span className="font-mono text-[11px] text-muted">
                  {alt && alt.status !== 'error' ? `Alt at move ${Math.ceil(alt.ply / 2)}` : `Move ${Math.ceil(explorePly / 2)} / ${Math.ceil(lastPly / 2)}`}
                </span>
              </div>

              <div className="space-y-3 p-4">
                {/* Explore transport */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button variant="secondary" size="icon" onClick={() => goToPly(0)} disabled={explorePly === 0 && !alt} aria-label="First move" title="First move">
                    <StepBack className="size-4" aria-hidden />
                  </Button>
                  <Button variant="secondary" size="icon" onClick={() => goToPly(explorePly - 1)} disabled={explorePly === 0 && !alt} aria-label="Previous move (Left arrow)" title="Previous move (←)">
                    <ChevronLeft className="size-4" aria-hidden />
                  </Button>
                  <Button
                    variant="primary"
                    size="icon"
                    onClick={() => (alt ? backToGame() : setExplorePlaying((value) => !value))}
                    aria-label={alt ? 'Back to game' : explorePlaying ? 'Pause replay' : 'Play replay'}
                    title={alt ? 'Back to game (Esc)' : explorePlaying ? 'Pause' : 'Play'}
                  >
                    {alt ? <X className="size-4" aria-hidden /> : explorePlaying ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    onClick={() => (alt && alt.status === 'ready' ? stepAltReply(1) : goToPly(explorePly + 1))}
                    disabled={alt ? alt.status !== 'ready' || (alt.status === 'ready' && alt.replyIndex >= alt.result.reply.length) : explorePly >= lastPly}
                    aria-label="Next move (Right arrow)"
                    title="Next move (→)"
                  >
                    <ChevronRight className="size-4" aria-hidden />
                  </Button>
                  <Button variant="secondary" size="icon" onClick={() => goToPly(lastPly)} disabled={explorePly >= lastPly && !alt} aria-label="Last move" title="Last move">
                    <StepForward className="size-4" aria-hidden />
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="ml-auto"
                    aria-pressed={showBest}
                    onClick={() => setShowBest((value) => !value)}
                    title="Show the engine's best move here (B)"
                  >
                    <Target className="size-4" aria-hidden />
                    Best move
                  </Button>
                </div>

                {alt ? (
                  <div className="space-y-3" data-testid="alt-panel">
                    {alt.status === 'loading' ? (
                      <div className="flex items-start gap-3">
                        <Pip state="thinking" size={3} />
                        <div className="flex-1 rounded-2xl rounded-tl-md border border-border bg-surface-2 px-3.5 py-3 text-sm">
                          <p className="font-medium">Looking at your move…</p>
                          <p className="mt-1 text-xs text-muted" aria-live="polite">
                            {alt.progress
                              ? `Deep search · depth ${alt.progress.depth} · ${Math.round(alt.progress.nodes / 1000)}k nodes`
                              : 'Starting a deep search with Stockfish…'}
                          </p>
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                            <div className="h-full w-1/3 animate-[shimmer_1.4s_ease-in-out_infinite] rounded-full bg-idea" style={{ backgroundSize: '200% 100%' }} />
                          </div>
                          <Button variant="ghost" size="sm" className="mt-2" onClick={backToGame}>
                            Cancel search
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {alt.status === 'error' ? (
                      <>
                        <Alert tone="danger" title="Couldn’t analyse that move">
                          {alt.error}
                        </Alert>
                        <Button variant="secondary" size="sm" onClick={backToGame}>
                          Back to game
                        </Button>
                      </>
                    ) : null}

                    {alt.status === 'ready' ? (
                      (() => {
                        const result = alt.result;
                        const steps = result.script.steps;
                        const bubbleIndex = Math.max(0, Math.min(steps.length - 1, alt.bubbleIndex));
                        const stepText = steps[bubbleIndex]?.text ?? '';
                        const meta = BADGE_META[result.badge];
                        return (
                          <>
                            <div className="flex items-start gap-3">
                              <Pip state="point" size={3} className="mt-0.5" />
                              <div className="flex-1 rounded-2xl rounded-tl-md border border-border bg-surface-2 px-3.5 py-3 text-sm leading-relaxed" aria-live="polite">
                                {stepText}
                              </div>
                            </div>
                            <div className="grid grid-cols-3 gap-2 text-center">
                              <div className="rounded-lg border border-border bg-surface-2/60 px-2 py-2">
                                <p className="text-[10px] tracking-wide text-muted uppercase">Before</p>
                                <p className="font-mono text-sm font-semibold">{Math.round(result.winBefore)}%</p>
                              </div>
                              <div className="rounded-lg border border-border bg-surface-2/60 px-2 py-2">
                                <p className="text-[10px] tracking-wide text-muted uppercase">After</p>
                                <p className="font-mono text-sm font-semibold">{Math.round(result.winAfter)}%</p>
                              </div>
                              <div className="rounded-lg border border-border bg-surface-2/60 px-2 py-2">
                                <p className="text-[10px] tracking-wide text-muted uppercase">Loss</p>
                                <p className="font-mono text-sm font-semibold text-danger">−{result.loss.toFixed(1)}%</p>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <Badge tone={meta.tone} pixel>{meta.label}</Badge>
                              <span className="text-muted">
                                <span className="font-mono text-danger">{result.playedSan}</span> instead of{' '}
                                <span className="font-mono text-good">{result.bestSan}</span>
                              </span>
                            </div>
                            {result.reply.length > 0 ? (
                              <div>
                                <div className="mb-1.5 flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-medium tracking-wide text-muted uppercase">Their reply</span>
                                  <button
                                    type="button"
                                    onClick={() => setAlt((current) => (current && current.status === 'ready' ? { ...current, replyIndex: 0, playing: true } : current))}
                                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-idea hover:bg-idea-soft"
                                  >
                                    <RotateCcw className="size-3" aria-hidden />
                                    Replay
                                  </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="rounded-md bg-danger-soft px-2 py-1 font-mono text-xs text-danger ring-1 ring-danger/30">{result.playedSan}</span>
                                  {result.reply.map((reply, index) => (
                                    <button
                                      key={`${reply.uci}-${index}`}
                                      type="button"
                                      onClick={() => setAlt((current) => (current && current.status === 'ready' ? { ...current, replyIndex: index + 1, playing: false } : current))}
                                      className={cn(
                                        'rounded-md px-2 py-1 font-mono text-xs transition-colors',
                                        alt.replyIndex === index + 1
                                          ? 'bg-idea-soft text-idea ring-1 ring-idea/40'
                                          : 'bg-surface-2 text-muted hover:text-text',
                                      )}
                                    >
                                      {reply.san}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ) : (
                              <p className="text-xs text-muted">The engine found no refutation line to show.</p>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                              <Button variant="secondary" size="sm" onClick={backToGame}>
                                <ArrowLeft className="size-4" aria-hidden />
                                Back to game
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => setAlt((current) => (current && current.status === 'ready' ? { ...current, bubbleIndex: Math.max(0, current.bubbleIndex - 1) } : current))} disabled={bubbleIndex === 0}>
                                <ChevronLeft className="size-4" aria-hidden />
                                Back
                              </Button>
                              <Button variant="primary" size="sm" onClick={advanceAltBubble} disabled={bubbleIndex >= steps.length - 1}>
                                Next
                                <ChevronRight className="size-4" aria-hidden />
                              </Button>
                              <span className="ml-auto font-mono text-[11px] text-muted">{bubbleIndex + 1}/{steps.length}</span>
                            </div>
                          </>
                        );
                      })()
                    ) : null}
                  </div>
                ) : (
                  <>
                    <div className="flex items-start gap-3">
                      <Pip state={pipState} size={3} className="mt-0.5" />
                      <div className="flex-1 rounded-2xl rounded-tl-md border border-border bg-surface-2 px-3.5 py-3 text-sm leading-relaxed" aria-live="polite">
                        {canTryAlternative
                          ? 'Try any legal move for yourself here — drag a piece, click, or type in the box below — and I’ll show you how the opponent answers.'
                          : explorePly === 0
                            ? 'Step through every move with the arrows. Press play to watch the whole game, or press B to see the engine’s best move.'
                            : explorePly >= moves.length
                              ? 'That’s the end of the game. Click any move in the list to jump back, or step back to a position where it was your turn to try an alternative.'
                              : 'This is one of your opponent’s moves. Step forward or back to a position where it was your turn, then try a different move.'}
                      </div>
                    </div>

                    {canTryAlternative ? (
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          const resolved = resolveTypedMove(boardView.fen, typedMove);
                          if (!resolved) {
                            setInputError('That move isn’t legal here. Try SAN like Nf3, or squares like g1f3.');
                            return;
                          }
                          setInputError(null);
                          setTypedMove('');
                          void startAlternative(resolved.uci);
                        }}
                        className="flex gap-2"
                        noValidate
                      >
                        <label htmlFor="explore-typed-move" className="visually-hidden">
                          Try an alternative move
                        </label>
                        <Input
                          id="explore-typed-move"
                          value={typedMove}
                          onChange={(event) => {
                            setTypedMove(event.target.value);
                            if (inputError) setInputError(null);
                          }}
                          placeholder="Try a move: Nf3 or g1f3"
                          autoComplete="off"
                          autoCapitalize="off"
                          spellCheck={false}
                          className="font-mono"
                        />
                        <Button type="submit" variant="secondary" disabled={!typedMove.trim()}>
                          Try it
                        </Button>
                      </form>
                    ) : null}
                    {inputError && canTryAlternative ? (
                      <p role="alert" className="text-xs text-danger">{inputError}</p>
                    ) : null}

                    {/* Engine line */}
                    <div className="rounded-xl border border-border bg-surface-2/60 px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium tracking-wide text-muted uppercase">Engine line</span>
                        <span className="font-mono text-xs font-semibold text-text">{formatScore(currentScore)}</span>
                      </div>
                      <p className="mt-1 font-mono text-[13px] leading-relaxed text-text" data-testid="engine-line">
                        {explorePos?.lines[0]?.pv?.length
                          ? lineToSan(explorePos.fen, explorePos.lines[0].pv, 6).join(' ') || '—'
                          : 'No line available here.'}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">{describeScore(currentScore)} · score from White&apos;s side.</p>
                    </div>

                    {moves.length > 0 ? (
                      <LessonNoteEditor
                        key={`${notePly}:${currentNote?.id ?? 'new'}`}
                        game={game}
                        analysis={analysis}
                        ply={notePly}
                        orientation={orientation}
                        theme={cardTheme}
                        note={currentNote}
                        onChanged={(next) => {
                          setNotes((list) => {
                            const rest = list.filter((item) => item.ply !== notePly);
                            return next ? [...rest, next].sort((a, b) => a.ply - b.ply) : rest;
                          });
                        }}
                      />
                    ) : null}

                    {/* Key moment jumps */}
                    {hasMoments ? (
                      <div className="flex flex-wrap gap-2">
                        <Button variant="ghost" size="sm" onClick={() => goToPly((keyMoments.filter((ply) => ply - 1 < explorePly).at(-1) ?? keyMoments[0]) - 1)}>
                          <ChevronLeft className="size-4" aria-hidden />
                          Previous key moment
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => goToPly((keyMoments.find((ply) => ply - 1 > explorePly) ?? keyMoments[keyMoments.length - 1]) - 1)}>
                          Next key moment
                          <ChevronRight className="size-4" aria-hidden />
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </Card>
          )}

          {/* Mobile toggle for moves & graph */}
          <button
            type="button"
            onClick={() => setMobileMoreOpen((value) => !value)}
            aria-expanded={mobileMoreOpen}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-sm font-medium text-muted transition-colors hover:text-text lg:hidden"
          >
            <Square className="size-3.5" aria-hidden />
            {mobileMoreOpen ? 'Hide moves & graph' : 'Show moves & graph'}
          </button>

          {/* Move list + clock + passbook */}
          <div className={cn('space-y-3', !mobileMoreOpen && 'hidden lg:block')}>
            <Card className="p-3.5">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <h2 className="text-sm font-semibold">Moves</h2>
                <div className="flex items-center gap-2 text-[10px] text-muted">
                  <span className="inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-accent" aria-hidden /> Key moment</span>
                  {answersHidden ? <span className="inline-flex items-center gap-1"><Lock className="size-3" aria-hidden /> Hidden</span> : null}
                </div>
              </div>
              <MoveList
                moves={moves}
                currentPly={viewMode === 'explore' ? (alt && alt.status !== 'error' ? alt.ply : explorePly) : graphPly}
                keyMoments={keyMoments}
                onSelect={(ply) => {
                  if (viewMode === 'explore') goToPly(ply);
                  else if (!answersHidden) {
                    const index = keyMoments.indexOf(ply);
                    const target = index >= 0 ? index : keyMoments.findIndex((km) => km >= ply);
                    if (target >= 0) {
                      enterMoment(target);
                      setPhase('explain');
                      setStepIdx(0);
                    }
                  }
                }}
                hideBadges={answersHidden}
                visibleBeforePly={answersHidden ? (momentPly ?? 0) : undefined}
                clocks={Boolean(clockReport?.available)}
              />
              {viewMode === 'coach' && !answersHidden ? (
                <p className="mt-2 px-1 text-[11px] text-muted">Click a key moment to replay Pip&apos;s explanation.</p>
              ) : null}
            </Card>

            {clockReport?.available ? (
              <Card className="p-3.5" data-testid="clock-card">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                    <Clock3 className="size-4 text-accent" aria-hidden />
                    Clock use
                  </h2>
                  <span className="font-mono text-[11px] text-muted">
                    {clockReport.avgSpentSeconds !== null ? `${clockReport.avgSpentSeconds.toFixed(1)}s / move` : ''}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  <Badge tone={clockReport.rushed.length > 0 ? 'warning' : 'muted'}>
                    Rushed: {clockReport.rushed.length}
                  </Badge>
                  <Badge tone={clockReport.timeTrouble.length > 0 ? 'danger' : 'muted'}>
                    Time trouble: {clockReport.timeTrouble.length}
                  </Badge>
                </div>
                {[...clockReport.rushed, ...clockReport.timeTrouble].length > 0 ? (
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {[...new Set([...clockReport.rushed, ...clockReport.timeTrouble])]
                      .sort((a, b) => a.ply - b.ply)
                      .map((event) => (
                        <li key={`${event.ply}-${event.kind}`} className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (viewMode === 'explore') goToPly(event.ply - 1);
                              else if (!answersHidden) {
                                const index = keyMoments.indexOf(event.ply);
                                if (index >= 0) {
                                  enterMoment(index);
                                  setPhase('explain');
                                  setStepIdx(0);
                                }
                              }
                            }}
                            className="font-mono text-text underline-offset-2 hover:underline"
                          >
                            {Math.ceil(event.ply / 2)}{event.color === 'w' ? '.' : '...'} {event.san}
                          </button>
                          <span className="text-muted">
                            {event.kind === 'rushed' ? 'rushed' : 'time trouble'} · {event.spentSeconds.toFixed(0)}s spent · {formatClock(event.clockSeconds)} left
                          </span>
                        </li>
                      ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-muted">No rushed or time-trouble mistakes detected.</p>
                )}
                <p className="mt-2 text-[11px] text-muted">
                  Rushed = mistake with under 3s spent and over 20% of base time left. Time trouble = mistake with under 10% left.
                </p>
              </Card>
            ) : null}

            {passbookCount > 0 && viewMode === 'explore' ? (
              <Card className="flex items-center justify-between gap-3 p-3.5">
                <div className="text-xs text-muted">
                  <span className="font-semibold text-text">{passbookCount} {passbookCount === 1 ? 'puzzle' : 'puzzles'}</span> saved from this game to your Passbook.
                </div>
                <Link href="/train">
                  <Button variant="secondary" size="sm">Train</Button>
                </Link>
              </Card>
            ) : null}
          </div>
        </aside>
      </div>

      {/* Eval graph (full width) */}
      <div className={cn('mt-4', !mobileMoreOpen && 'hidden lg:block')}>
        {answersHidden ? (
          <Card className="flex items-center gap-3 p-4" data-testid="eval-hidden">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
              <Lock className="size-4" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-medium text-text">Evaluation graph hidden</p>
              <p className="text-xs text-muted">It appears once you answer, so nothing gives the move away.</p>
            </div>
          </Card>
        ) : (
          <Card className="p-3.5 sm:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Evaluation graph</h2>
              <p className="text-[11px] text-muted">
                {userColor === 'w' ? 'White' : 'Black'}&apos;s winning chances · click the graph to jump to that position · <Kbd>F</Kbd> flips the board
              </p>
            </div>
            <EvalGraph
              positions={positions}
              moves={moves}
              keyMoments={keyMoments}
              perspective={userColor}
              currentPly={graphPly}
              onSelectPly={(ply) => {
                if (viewMode !== 'explore') {
                  altAbortRef.current?.abort();
                  altTokenRef.current += 1;
                  setAlt(null);
                  setExplorePlaying(false);
                  setViewMode('explore');
                }
                goToPly(ply);
              }}
            />
          </Card>
        )}
      </div>

    </div>
  );
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes === 0) return `${rest}s`;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}
