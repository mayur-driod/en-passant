'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowLeft, Eye, Lightbulb, RotateCcw, Target } from 'lucide-react';
import { Board } from '@/components/board/Board';
import { Pip } from '@/components/pip/Pip';
import { Badge, Button, Card, Skeleton } from '@/components/ui/primitives';
import { evaluatePosition } from '@/lib/analysis/runner';
import { lineToSan, type CoachArrow } from '@/lib/coach/script';
import { REPLAY_CONFIG } from '@/lib/config';
import { repos } from '@/lib/db';
import { getEngine } from '@/lib/engine/worker/EngineClient';
import {
  abandonReplay,
  applyEngineReplayMove,
  applyPlayerReplayMove,
  createReplaySession,
  findReplayCandidates,
  resignReplay,
  toReplayAttempt,
  type ReplayCandidate,
  type ReplaySession,
} from '@/lib/replay/replay';
import { winPercent } from '@/lib/analysis/winPercent';
import type { Analysis, Color, StoredGame } from '@/lib/types';
import { useSettingsStore } from '@/store/settings';
import { playMoveSound, playSound } from '@/store/sound';
import { pushToast } from '@/store/toast';
import { useUserStore } from '@/store/user';

function arrowFrom(uci: string, kind: CoachArrow['kind']): CoachArrow | null {
  if (!/^[a-h][1-8][a-h][1-8]/.test(uci)) return null;
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), kind };
}

export default function ReplayPage({ params }: { params: Promise<{ gameId: string }> }) {
  const [gameId, setGameId] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void params.then((value) => {
      if (!active) return;
      try {
        setGameId(decodeURIComponent(value.gameId));
      } catch {
        setGameId(value.gameId);
      }
    });
    return () => {
      active = false;
    };
  }, [params]);

  if (!gameId) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="aspect-square w-full max-w-lg rounded-xl" />
      </div>
    );
  }
  return <ReplayView gameId={gameId} />;
}

function ReplayView({ gameId }: { gameId: string }) {
  const settings = useSettingsStore((state) => state.settings);
  const activeUsername = useUserStore((state) => state.username);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'ineligible'>('loading');
  const [game, setGame] = useState<StoredGame | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [candidate, setCandidate] = useState<ReplayCandidate | null>(null);
  const [session, setSession] = useState<ReplaySession | null>(null);
  const [requestedPly, setRequestedPly] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [hintUci, setHintUci] = useState<string | null>(null);
  const [showLine, setShowLine] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const initializedRef = useRef(false);

  useEffect(() => {
    try {
      const raw = new URLSearchParams(window.location.search).get('ply');
      if (raw && /^\d+$/.test(raw)) setRequestedPly(Number(raw));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let active = true;
    setState('loading');
    (async () => {
      try {
        const stored = await repos.getGame(gameId);
        if (!active) return;
        if (!stored) {
          setState('missing');
          return;
        }
        const storedAnalysis = await repos.getAnalysis(gameId);
        if (!active) return;
        if (!storedAnalysis || storedAnalysis.status !== 'complete') {
          setState('ineligible');
          return;
        }
        const candidates = findReplayCandidates(stored, storedAnalysis);
        const chosen =
          (requestedPly !== null ? candidates.find((item) => item.ply === requestedPly) : undefined) ?? candidates[0];
        if (!chosen) {
          setGame(stored);
          setAnalysis(storedAnalysis);
          setState('ineligible');
          return;
        }
        setGame(stored);
        setAnalysis(storedAnalysis);
        setCandidate(chosen);
        setState('ready');
      } catch {
        if (active) setState('missing');
      }
    })();
    return () => {
      active = false;
    };
  }, [gameId, requestedPly]);

  const userKey = game?.userKey ?? activeUsername?.toLowerCase() ?? 'local';

  const startSession = useCallback(
    async (chosen: ReplayCandidate, sourceGame: StoredGame, sourceAnalysis: Analysis, key: string) => {
      const fresh = createReplaySession({
        candidate: chosen,
        sourceGameId: sourceGame.id,
        userKey: key,
        analysisVersion: sourceAnalysis.version,
        now: Date.now(),
      });
      setSession(fresh);
      setHintUci(null);
      setShowLine(false);
      setEngineError(null);
      try {
        await repos.saveReplayAttempt(toReplayAttempt(fresh));
      } catch {
        // Local persistence is best-effort; the session still works.
      }
    },
    [],
  );

  useEffect(() => {
    if (state !== 'ready' || !candidate || !game || !analysis || initializedRef.current) return;
    initializedRef.current = true;
    void startSession(candidate, game, analysis, userKey);
  }, [state, candidate, game, analysis, userKey, startSession]);

  const persist = useCallback(async (next: ReplaySession) => {
    try {
      await repos.saveReplayAttempt(toReplayAttempt(next));
    } catch {
      pushToast('Couldn’t save this replay attempt in this browser.', 'error');
    }
  }, []);

  const runEngineReply = useCallback(
    async (afterPlayer: ReplaySession) => {
      if (afterPlayer.phase !== 'engine') return;
      setBusy(true);
      setEngineError(null);
      try {
        const engine = getEngine();
        const result = await evaluatePosition({
          engine,
          fen: afterPlayer.fen,
          ply: afterPlayer.moves.length,
          multipv: REPLAY_CONFIG.opponentMultipv,
          nodes: REPLAY_CONFIG.opponentNodes,
          deep: false,
        });
        const replyUci = result.lines[0]?.pv[0];
        if (!replyUci) throw new Error('The engine returned no reply.');
        const applied = applyEngineReplayMove(afterPlayer, replyUci, { now: Date.now() });
        if (!applied.ok) throw new Error(applied.error);
        setSession(applied.session);
        const move = new Chess(afterPlayer.fen);
        const played = move.move({
          from: replyUci.slice(0, 2),
          to: replyUci.slice(2, 4),
          promotion: replyUci[4] ?? 'q',
        });
        if (played) {
          playMoveSound({
            capture: Boolean(played.captured),
            check: applied.session.phase === 'player' && move.inCheck(),
            checkmate: applied.session.phase === 'lost' && applied.session.lossReason === 'engine-mate',
            castle: played.san === 'O-O' || played.san === 'O-O-O',
            promotion: Boolean(played.promotion),
          });
        }
        await persist(applied.session);
      } catch (error) {
        setEngineError(error instanceof Error ? error.message : 'The engine could not reply. Try again.');
      } finally {
        setBusy(false);
      }
    },
    [persist],
  );

  const handleMove = useCallback(
    async (move: { from: string; to: string; promotion?: string }) => {
      if (!session || busy || session.phase !== 'player' || !game) return;
      const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
      setEngineError(null);
      let promotionDecisive = false;
      if (move.promotion) {
        setBusy(true);
        try {
          const chess = new Chess(session.fen);
          const played = chess.move({
            from: move.from,
            to: move.to,
            promotion: move.promotion,
          });
          if (played) {
            const evalAfter = await evaluatePosition({
              engine: getEngine(),
              fen: chess.fen(),
              ply: session.moves.length + 1,
              multipv: 1,
              nodes: REPLAY_CONFIG.hintNodes,
              deep: false,
            });
            const score = evalAfter.lines[0]?.score;
            promotionDecisive = Boolean(score && winPercent(score, session.userColor) >= REPLAY_CONFIG.decisiveWinPercent);
          }
        } catch {
          // If verification fails, the promotion does not auto-win.
          promotionDecisive = false;
        } finally {
          setBusy(false);
        }
      }
      const applied = applyPlayerReplayMove(session, uci, { now: Date.now(), promotionDecisive });
      if (!applied.ok) {
        setEngineError(applied.error);
        return;
      }
      setSession(applied.session);
      setHintUci(null);
      setShowLine(false);
      try {
        const chess = new Chess(session.fen);
        const played = chess.move({
          from: move.from,
          to: move.to,
          promotion: move.promotion,
        });
        if (played) {
          playMoveSound({
            capture: Boolean(played.captured),
            check: chess.inCheck() && applied.session.phase !== 'won',
            checkmate: applied.session.phase === 'won' && applied.session.winReason === 'checkmate',
            castle: played.san === 'O-O' || played.san === 'O-O-O',
            promotion: Boolean(played.promotion),
          });
        }
      } catch {
        // Sound is optional.
      }
      await persist(applied.session);
      if (applied.session.phase === 'engine') {
        await runEngineReply(applied.session);
      }
    },
    [busy, persist, runEngineReply, session, game],
  );

  async function requestHint() {
    if (!session || busy || session.phase !== 'player') return;
    setBusy(true);
    setEngineError(null);
    try {
      const result = await evaluatePosition({
        engine: getEngine(),
        fen: session.fen,
        ply: session.moves.length,
        multipv: 1,
        nodes: REPLAY_CONFIG.hintNodes,
        deep: false,
      });
      const best = result.lines[0]?.pv[0];
      if (!best) throw new Error('No hint is available in this position.');
      setHintUci(best);
      playSound('coach.reveal');
    } catch (error) {
      setEngineError(error instanceof Error ? error.message : 'The hint search failed.');
    } finally {
      setBusy(false);
    }
  }

  async function resign() {
    if (!session || session.phase !== 'player' && session.phase !== 'engine') return;
    abortRef.current?.abort();
    const next = resignReplay(session, Date.now());
    setSession(next);
    await persist(next);
  }

  async function restart() {
    if (!candidate || !game || !analysis) return;
    abortRef.current?.abort();
    setBusy(false);
    await startSession(candidate, game, analysis, userKey);
  }

  async function exitReplay() {
    if (session && (session.phase === 'player' || session.phase === 'engine')) {
      const abandoned = abandonReplay(session, Date.now());
      setSession(abandoned);
      await persist(abandoned);
    }
  }

  const laws = useMemo(() => {
    if (!session) return null;
    return {
      sideToMove: session.fen.split(' ')[1] === 'b' ? 'Black' : 'White',
      moveNumber: Math.floor(session.moves.length / 2) + 1,
    };
  }, [session]);

  const arrows: CoachArrow[] = useMemo(() => {
    if (!session) return [];
    const list: CoachArrow[] = [];
    if (hintUci) {
      const arrow = arrowFrom(hintUci, 'best');
      if (arrow) list.push(arrow);
    }
    if (showLine && session.bestLine.length > 0) {
      const arrow = arrowFrom(session.bestLine[0], 'alternative');
      if (arrow && !hintUci) list.push(arrow);
    }
    return list;
  }, [hintUci, session, showLine]);

  if (state === 'loading' || !gameId) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="aspect-square w-full max-w-lg rounded-xl" />
      </div>
    );
  }

  if (state === 'missing' || state === 'ineligible' || !game || !analysis || !candidate) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16">
        <Card className="flex flex-col items-center p-7 text-center">
          <Pip state="thinking" className="h-24! w-24!" />
          <h1 className="mt-3 text-2xl font-semibold">
            {state === 'missing' ? 'We couldn’t find that game' : 'No winning conversion position here yet'}
          </h1>
          <p className="mt-2 text-sm text-muted text-pretty">
            {state === 'missing'
              ? 'Import or open the game, then try Replay It Out from its summary.'
              : 'Replay It Out starts from a position where the analysis shows you were clearly winning and it was your turn. Finish analysing this game, or pick one with a winning moment.'}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Link href={`/review/${encodeURIComponent(gameId)}`}>
              <Button variant="primary">Back to review</Button>
            </Link>
            <Link href="/train">
              <Button variant="secondary">Train Passbook</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const userColor: Color = candidate.color;
  const orientation = userColor === 'b' ? 'black' : 'white';
  const finished = session ? session.phase === 'won' || session.phase === 'lost' : false;
  const bestSan = session?.bestLine[0] ? lineToSan(session.initialFen, session.bestLine, 1)[0] ?? session.bestLine[0] : candidate.bestSan;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href={`/review/${encodeURIComponent(game.id)}`}
            className="inline-flex items-center gap-1.5 text-xs text-muted underline-offset-2 hover:text-text hover:underline"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Back to source review
          </Link>
          <p className="mt-2 text-xs font-semibold tracking-[0.14em] text-accent uppercase">Replay It Out</p>
          <h1 className="mt-1 text-2xl font-semibold sm:text-3xl">Convert your winning position</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone="muted">You play {userColor === 'w' ? 'White' : 'Black'}</Badge>
          <Badge tone="muted">Engine opponent</Badge>
          <Badge tone="muted">Ply {candidate.ply} · move {Math.ceil(candidate.ply / 2)}</Badge>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] lg:items-start">
        <section className="mx-auto w-full max-w-[620px]" aria-label="Replay board">
          <Board
            fen={session?.fen ?? candidate.fen}
            orientation={orientation}
            arrows={arrows}
            lastMove={
              session?.lastMove
                ? { from: session.lastMove.from, to: session.lastMove.to }
                : session && analysis.positions[session.sourcePly - 1]
                  ? null
                  : null
            }
            interactive={Boolean(session) && session?.phase === 'player' && !busy && !finished}
            movableColor={userColor}
            onMove={(move) => void handleMove(move)}
            showCoordinates={settings.showCoordinates}
            boardLabel="Replay practice board"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted">
            <span aria-live="polite" data-testid="replay-status">
              {!session
                ? 'Preparing position…'
                : finished
                  ? session.phase === 'won'
                    ? 'You converted the position.'
                    : 'Attempt finished.'
                  : busy
                    ? 'The engine is thinking…'
                    : `${laws?.sideToMove}'s turn · ${session.playerMoves}/${REPLAY_CONFIG.maxPlayerMoves} of your moves used`}
            </span>
            <span className="inline-flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-[3px] w-4 rounded bg-good" aria-hidden /> Hint/line
              </span>
            </span>
          </div>
        </section>

        <aside className="min-w-0 space-y-3">
          <Card className="p-4">
            <div className="flex items-start gap-3">
              <Pip state={finished ? (session?.phase === 'won' ? 'promote' : 'wince') : busy ? 'thinking' : 'point'} size={3} className="mt-0.5 h-16! w-16!" />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">Your objective</h2>
                <p className="mt-1 text-[13px] leading-relaxed text-muted">
                  You are winning here as {userColor === 'w' ? 'White' : 'Black'} (best line{' '}
                  {candidate.winPercent.toFixed(0)}% win chances). Convert it against Stockfish: checkmate, or promote to a
                  decisive position, within {REPLAY_CONFIG.maxPlayerMoves} of your moves.
                </p>
                <p className="mt-2 text-xs text-muted">
                  Start: move {Math.ceil(candidate.ply / 2)} of your source game. Restart resets to this position. Exit
                  marks the attempt abandoned; your source game is never changed.
                </p>
              </div>
            </div>
            {engineError ? (
              <p role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
                {engineError}
              </p>
            ) : null}
          </Card>

          {finished && session ? (
            <Card className="p-4" data-testid="replay-result">
              <h2 className="text-lg font-semibold">
                {session.phase === 'won' ? 'Converted!' : session.lossReason === 'limit' ? 'Out of moves' : 'Not converted this time'}
              </h2>
              <p className="mt-1.5 text-sm text-text">{session.takeaway}</p>
              <p className="mt-2 font-mono text-xs text-muted">
                {session.playerMoves} player {session.playerMoves === 1 ? 'move' : 'moves'} · {(session.elapsedMs / 1000).toFixed(1)}s ·{' '}
                {session.phase === 'won' ? `won by ${session.winReason === 'promotion' ? 'promotion' : 'checkmate'}` : `ended: ${session.lossReason}`}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="primary" onClick={() => void restart()}>
                  <RotateCcw className="size-4" aria-hidden />
                  Try again
                </Button>
                <Link href={`/review/${encodeURIComponent(game.id)}`} onClick={() => void exitReplay()}>
                  <Button variant="secondary">Back to review</Button>
                </Link>
              </div>
            </Card>
          ) : (
            <Card className="p-4">
              <h2 className="text-sm font-semibold">Practice controls</h2>
              <p className="mt-1 text-xs text-muted">
                Practice controls are separate from legal game rules. Undo is not offered in challenge mode.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="primary" size="sm" onClick={() => void requestHint()} loading={busy} disabled={!session || session.phase !== 'player' || busy}>
                  <Lightbulb className="size-4" aria-hidden />
                  Hint (arrow)
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setShowLine((value) => !value)} disabled={!session}>
                  <Eye className="size-4" aria-hidden />
                  {showLine ? 'Hide first line' : 'Show line'}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => void restart()}>
                  <RotateCcw className="size-4" aria-hidden />
                  Restart
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void resign()} disabled={finished || !session}>
                  Resign
                </Button>
              </div>
              {hintUci ? (
                <p className="mt-2 rounded-lg border border-idea/25 bg-idea-soft px-3 py-2 text-xs text-text">
                  Hint: look at the move from <span className="font-mono font-semibold">{hintUci.slice(0, 2)}</span>.
                </p>
              ) : null}
              {showLine && session ? (
                <p className="mt-2 rounded-lg border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-text">
                  Your analysed best line: {lineToSan(session.initialFen, session.bestLine, 6).join(' ') || bestSan}
                </p>
              ) : null}
              <div className="mt-3 border-t border-border pt-3">
                <p className="text-[11px] text-muted">
                  {session?.moves.length ? `Moves: ${lineToSan(session.initialFen, session.moves, 12).join(' ')}` : 'No moves played yet.'}
                </p>
              </div>
            </Card>
          )}

          <Card className="p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <Target className="size-4 text-accent" aria-hidden />
              Why this position?
            </h2>
            <p className="mt-1.5 text-xs text-muted">
              {candidate.isKeyMoment ? 'This was one of your key moments. ' : ''}
              Your analysed best line before the move was worth {candidate.winPercent.toFixed(0)}% win chances. You played{' '}
              <span className="font-mono text-text">{candidate.sourceSan}</span> in the source game; here you get another try
              from before that decision.
            </p>
            <Link href={`/review/${encodeURIComponent(game.id)}?ply=${candidate.ply}`} className="mt-2 inline-block text-xs text-accent underline-offset-2 hover:underline">
              Open the source position
            </Link>
          </Card>
        </aside>
      </div>
    </div>
  );
}
