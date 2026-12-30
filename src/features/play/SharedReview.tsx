'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight, Eye, EyeOff, MessageSquarePlus, Square, Trash2 } from 'lucide-react';
import { Board } from '@/components/board/Board';
import { Pip, type PipState } from '@/components/pip/Pip';
import { EvalGraph } from '@/features/review/EvalGraph';
import { useGameAnalysis } from '@/features/review/useGameAnalysis';
import { Alert, Badge, Button, Card, Input, Skeleton } from '@/components/ui/primitives';
import { MULTIPLAYER_CONFIG } from '@/lib/config';
import { parsePgn, buildStoredGameFromPgn } from '@/lib/analysis/parseGame';
import { lineToSan, type CoachArrow } from '@/lib/coach/script';
import { repos } from '@/lib/db';
import type { Color, StoredGame } from '@/lib/types';
import { useSettingsStore } from '@/store/settings';
import { useUserStore } from '@/store/user';
import { getStoredRoomToken, roomApi, RoomApiError } from './api';

interface GamePayload {
  gameId: string;
  roomId: string;
  pgn: string;
  result: string | null;
  termination: string | null;
  initialFen: string;
  whiteName: string;
  blackName: string;
  timeControlLabel: string;
  yourSide: 'w' | 'b';
  createdAt: number;
  finishedAt: number | null;
  moves: { ply: number; uci: string; san: string; fenAfter: string; color: 'w' | 'b'; movedBy: string }[];
}

interface ReviewPayload {
  gameId: string;
  roomId: string;
  cursorPly: number;
  followMode: boolean;
  updatedBy: string | null;
  updatedAt: number;
  version: number;
  annotations: {
    id: string;
    gameId: string;
    ply: number;
    authorParticipantId: string;
    authorName: string;
    type: 'arrow' | 'square' | 'note';
    from?: string;
    to?: string;
    square?: string;
    text?: string;
    createdAt: number;
    expiresAt: number | null;
  }[];
}

interface ReviewResponse {
  game: GamePayload;
  review: ReviewPayload;
}

export function SharedReviewView({ roomId }: { roomId: string }) {
  const settings = useSettingsStore((state) => state.settings);
  const activeUsername = useUserStore((state) => state.username);
  const hydrateUser = useUserStore((state) => state.hydrate);
  const hydrateSettings = useSettingsStore((state) => state.hydrate);

  const [gameId, setGameId] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [game, setGame] = useState<GamePayload | null>(null);
  const [review, setReview] = useState<ReviewPayload | null>(null);
  const [storedGame, setStoredGame] = useState<StoredGame | null>(null);
  const [ply, setPly] = useState(0);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [annotateMode, setAnnotateMode] = useState<'arrow' | 'square' | null>(null);
  const [arrowFrom, setArrowFrom] = useState<string | null>(null);
  const [annotationBusy, setAnnotationBusy] = useState(false);
  const [lastSynced, setLastSynced] = useState<number | null>(null);
  const reviewRef = useRef<ReviewPayload | null>(null);
  const plyRef = useRef(0);

  useEffect(() => {
    hydrateUser();
    hydrateSettings();
  }, [hydrateUser, hydrateSettings]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('game');
    const storedToken = getStoredRoomToken(roomId);
    setGameId(id);
    setToken(storedToken);
    if (!id || !storedToken) {
      setError('This shared review needs a room game and your room access. Reopen the link from your room.');
      setPhase('error');
    }
  }, [roomId]);

  const applyReview = useCallback((next: ReviewPayload, forceCursor: boolean) => {
    reviewRef.current = next;
    setReview(next);
    setLastSynced(Date.now());
    if (forceCursor || next.followMode) {
      const clamped = Math.max(0, Math.min(next.cursorPly, 2000));
      plyRef.current = clamped;
      setPly(clamped);
    }
  }, []);

  useEffect(() => {
    if (!gameId || !token) return;
    let active = true;
    (async () => {
      try {
        const response = await roomApi<ReviewResponse>(`/api/games/${encodeURIComponent(gameId)}/review-session`, {
          method: 'POST',
          token,
        });
        if (!active) return;
        setGame(response.game);
        applyReview(response.review, true);
        const userKey = activeUsername ? activeUsername.toLowerCase() : 'sample';
        const stored = buildStoredGameFromPgn({
          id: `online-${response.game.gameId}`,
          pgn: response.game.pgn,
          userColor: response.game.yourSide,
          userKey,
          source: 'online',
          endTime: response.game.finishedAt ? Math.floor(response.game.finishedAt / 1000) : undefined,
        });
        await repos.putGames([stored]).catch(() => undefined);
        if (!active) return;
        setStoredGame(stored);
        setPhase('ready');
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof RoomApiError && err.status === 401
            ? 'Your room access has expired. Reopen the room from your browser or ask the host for a fresh invite.'
            : err instanceof Error
              ? err.message
              : 'Could not open the shared review.',
        );
        setPhase('error');
      }
    })();
    return () => {
      active = false;
    };
  }, [gameId, token, activeUsername, applyReview]);

  // Poll shared cursor and annotations while connected.
  useEffect(() => {
    if (!gameId || !token || phase !== 'ready') return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled) return;
      try {
        const response = await roomApi<ReviewResponse>(`/api/games/${encodeURIComponent(gameId)}/review-session`, {
          token,
        });
        if (cancelled) return;
        const next = response.review;
        const current = reviewRef.current;
        if (!current || next.version !== current.version || next.annotations.length !== current.annotations.length) {
          const wasFollowing = current?.followMode ?? true;
          const incomingFollow = next.followMode;
          // Adopt the server cursor when following, or when the other player turns follow on.
          const force = incomingFollow && (!wasFollowing || next.updatedBy !== null);
          applyReview(next, force);
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof RoomApiError && err.status === 401) {
          setError('Your room access expired during the shared review. Reopen the room from your browser.');
          setPhase('error');
        }
      }
    };
    const id = window.setInterval(() => void poll(), MULTIPLAYER_CONFIG.pollIntervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [gameId, token, phase, applyReview]);

  const analysisState = useGameAnalysis(storedGame, settings.depth);
  const analysis = analysisState.analysis;

  const parsed = useMemo(() => {
    if (!game) return null;
    try {
      return parsePgn(game.pgn);
    } catch {
      return null;
    }
  }, [game]);

  const positions = useMemo(() => {
    if (!parsed) return [];
    return parsed.moves.map((move) => move.fenAfter);
  }, [parsed]);
  const totalPly = parsed?.moves.length ?? 0;
  const currentPly = Math.max(0, Math.min(ply, totalPly));
  const currentFen =
    currentPly === 0
      ? parsed?.startFen ?? game?.initialFen ?? ''
      : positions[currentPly - 1] ?? game?.initialFen ?? '';
  const currentMove = currentPly > 0 ? parsed?.moves[currentPly - 1] : null;
  const perspective: Color = game?.yourSide ?? 'w';

  const arrows: CoachArrow[] = useMemo(() => {
    const list: CoachArrow[] = [];
    if (analysis && analysisState) {
      const pos = analysis.positions[currentPly];
      const pv = pos?.lines[0]?.pv?.[0];
      if (pv && currentFen && /^[a-h][1-8][a-h][1-8]/.test(pv)) {
        list.push({ from: pv.slice(0, 2), to: pv.slice(2, 4), kind: 'best' });
      }
    }
    for (const annotation of review?.annotations ?? []) {
      if (annotation.ply !== currentPly || annotation.type !== 'arrow' || !annotation.from || !annotation.to) continue;
      if (list.length >= 3) break;
      list.push({ from: annotation.from, to: annotation.to, kind: 'alternative' });
    }
    return list;
  }, [analysis, analysisState, currentPly, currentFen, review?.annotations]);

  const annotationSquares = useMemo(
    () =>
      (review?.annotations ?? [])
        .filter((annotation) => annotation.ply === currentPly && annotation.type === 'square' && annotation.square)
        .map((annotation) => annotation.square as string),
    [currentPly, review?.annotations],
  );

  const pipState: PipState = !analysis
    ? 'thinking'
    : analysisState.status === 'running'
      ? 'thinking'
      : currentMove && currentMove.color === perspective
        ? analysis.moves[currentMove.ply - 1]?.badge === 'blunder' || analysis.moves[currentMove.ply - 1]?.badge === 'mistake'
          ? 'wince'
          : 'cheer'
        : 'point';

  const moveReview = currentMove && analysis ? analysis.moves[currentMove.ply - 1] : null;
  const yourAccuracy = analysis ? analysis.accuracy[perspective] : null;

  const navigate = useCallback(
    async (nextPly: number) => {
      const target = Math.max(0, Math.min(nextPly, totalPly));
      plyRef.current = target;
      setPly(target);
      setArrowFrom(null);
      const current = reviewRef.current;
      if (!current || !gameId || !token) return;
      if (current.followMode) {
        try {
          const next = await roomApi<ReviewPayload>(`/api/games/${encodeURIComponent(gameId)}/review-session`, {
            method: 'PATCH',
            token,
            body: { ply: target, followMode: true },
          });
          reviewRef.current = next;
          setReview(next);
          setLastSynced(Date.now());
        } catch (err) {
          setActionError(err instanceof Error ? err.message : 'Could not update the shared cursor.');
        }
      }
    },
    [totalPly, gameId, token],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        void navigate(plyRef.current - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        void navigate(plyRef.current + 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        void navigate(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        void navigate(totalPly);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, totalPly]);

  async function createSharedAnnotation(input: { type: 'arrow' | 'square'; from?: string; to?: string; square?: string }) {
    if (!gameId || !token || annotationBusy) return;
    setAnnotationBusy(true);
    setActionError(null);
    try {
      const annotation = await roomApi<ReviewPayload['annotations'][number]>(
        `/api/games/${encodeURIComponent(gameId)}/annotations`,
        {
          method: 'POST',
          token,
          body: { ply: currentPly, ...input },
        },
      );
      setReview((previous) =>
        previous ? { ...previous, annotations: [...previous.annotations, annotation] } : previous,
      );
      if (reviewRef.current) {
        reviewRef.current = { ...reviewRef.current, annotations: [...reviewRef.current.annotations, annotation] };
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not add that annotation.');
    } finally {
      setAnnotationBusy(false);
    }
  }

  function handleBoardSquareClick(square: string) {
    if (!annotateMode || annotationBusy) return;
    if (annotateMode === 'square') {
      void createSharedAnnotation({ type: 'square', square });
      setAnnotateMode(null);
      return;
    }
    if (!arrowFrom) {
      setArrowFrom(square);
      return;
    }
    if (arrowFrom === square) {
      setArrowFrom(null);
      return;
    }
    void createSharedAnnotation({ type: 'arrow', from: arrowFrom, to: square });
    setArrowFrom(null);
    setAnnotateMode(null);
  }

  async function toggleFollow() {
    if (!gameId || !token || !review || followBusy) return;
    setFollowBusy(true);
    setActionError(null);
    try {
      const next = await roomApi<ReviewPayload>(`/api/games/${encodeURIComponent(gameId)}/review-session`, {
        method: 'PATCH',
        token,
        body: { ply: plyRef.current, followMode: !review.followMode },
      });
      applyReview(next, false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not change follow mode.');
    } finally {
      setFollowBusy(false);
    }
  }

  async function addNote(event: React.FormEvent) {
    event.preventDefault();
    if (!gameId || !token || noteBusy) return;
    const text = noteText.trim();
    if (!text) return;
    setNoteBusy(true);
    setActionError(null);
    try {
      const annotation = await roomApi<ReviewPayload['annotations'][number]>(
        `/api/games/${encodeURIComponent(gameId)}/annotations`,
        {
          method: 'POST',
          token,
          body: { ply: currentPly, type: 'note', text },
        },
      );
      setNoteText('');
      setReview((previous) =>
        previous ? { ...previous, annotations: [...previous.annotations, annotation] } : previous,
      );
      if (reviewRef.current) {
        reviewRef.current = { ...reviewRef.current, annotations: [...reviewRef.current.annotations, annotation] };
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not add that annotation.');
    } finally {
      setNoteBusy(false);
    }
  }

  async function removeAnnotation(id: string) {
    if (!gameId || !token) return;
    setActionError(null);
    try {
      const next = await roomApi<ReviewPayload>(`/api/games/${encodeURIComponent(gameId)}/annotations?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        token,
      });
      applyReview(next, false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not remove that annotation.');
    }
  }

  if (phase === 'loading') {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="aspect-square w-full max-w-lg rounded-xl" />
      </div>
    );
  }

  if (phase === 'error' || !game || !review) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16">
        <Card className="flex flex-col items-center p-7 text-center">
          <Pip state="thinking" className="h-20! w-20!" />
          <h1 className="mt-3 text-2xl font-semibold">Shared review unavailable</h1>
          <p className="mt-2 text-sm text-muted text-pretty">{error ?? 'Could not open the shared review.'}</p>
          <div className="mt-5 flex gap-2">
            <Link href={`/play/room/${encodeURIComponent(roomId)}`}>
              <Button variant="primary">Back to room</Button>
            </Link>
            <Link href="/play">
              <Button variant="secondary">Play Together</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }


  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 sm:py-7" data-testid="shared-review">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href={`/play/room/${encodeURIComponent(roomId)}`}
            className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-text"
          >
            <ArrowLeft className="size-3.5" aria-hidden /> Back to room
          </Link>
          <p className="mt-2 text-xs font-semibold tracking-[0.14em] text-accent uppercase">Shared review</p>
          <h1 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">
            {game.whiteName} vs {game.blackName}
          </h1>
          <p className="mt-1 text-xs text-muted">
            {game.result} · {game.termination?.replace(/-/g, ' ') ?? 'finished'} · {game.timeControlLabel} · You were{' '}
            {game.yourSide === 'w' ? 'White' : 'Black'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={review.followMode ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => void toggleFollow()}
            loading={followBusy}
            aria-pressed={review.followMode}
            data-testid="follow-toggle"
          >
            {review.followMode ? <Eye className="size-3.5" aria-hidden /> : <EyeOff className="size-3.5" aria-hidden />}
            {review.followMode ? 'Following shared cursor' : 'Independent navigation'}
          </Button>
          <Badge tone="muted">Ply {currentPly}/{totalPly}</Badge>
          <Link href={`/review/${encodeURIComponent(`online-${game.gameId}`)}`}>
            <Button variant="secondary" size="sm">
              Full review in library
            </Button>
          </Link>
        </div>
      </div>

      {error ? (
        <Alert tone="danger" className="mt-3 text-xs">
          {error}
        </Alert>
      ) : null}
      {actionError ? (
        <Alert tone="danger" className="mt-3 text-xs">
          {actionError}
        </Alert>
      ) : null}

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] lg:items-start">
        <section className="mx-auto w-full max-w-[640px]" aria-label="Shared review board">
          <Board
            fen={currentFen}
            orientation={perspective === 'w' ? 'white' : 'black'}
            arrows={arrows}
            lastMove={currentMove ? { from: currentMove.from, to: currentMove.to } : null}
            interactive={false}
            onSquareClick={handleBoardSquareClick}
            annotationSquares={annotationSquares}
            showCoordinates={settings.showCoordinates}
            boardLabel="Shared review board"
          />
          {annotateMode ? (
            <p className="mt-2 rounded-lg border border-idea/30 bg-idea-soft px-3 py-2 text-xs text-text" aria-live="polite">
              {annotateMode === 'square'
                ? 'Click a square to point it out to both players.'
                : arrowFrom
                  ? `Arrow starts at ${arrowFrom}. Choose the destination square.`
                  : 'Click the starting square of the arrow.'}{' '}
              <button type="button" className="underline underline-offset-2" onClick={() => { setAnnotateMode(null); setArrowFrom(null); }}>
                Cancel
              </button>
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void navigate(currentPly - 1)}
                disabled={currentPly <= 0}
                aria-label="Previous position"
              >
                <ChevronLeft className="size-4" aria-hidden />
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void navigate(currentPly + 1)}
                disabled={currentPly >= totalPly}
                aria-label="Next position"
              >
                <ChevronRight className="size-4" aria-hidden />
              </Button>
              <span className="ml-1 text-xs text-muted" data-testid="shared-ply" aria-live="polite">
                {currentPly === 0 ? 'Start position' : `Move ${Math.ceil(currentPly / 2)} · ${currentMove?.san ?? ''}`}
              </span>
            </div>
            <span className="text-[11px] text-muted">
              {review.followMode ? 'Following each other' : 'Navigating independently'} · synced{' '}
              {lastSynced ? new Date(lastSynced).toLocaleTimeString() : '—'}
            </span>
          </div>

          {analysis && parsed ? (
            <div className="mt-4">
              <EvalGraph
                positions={analysis.positions}
                moves={analysis.moves}
                keyMoments={analysis.keyMoments}
                currentPly={currentPly}
                perspective={perspective}
                onSelectPly={(next) => void navigate(next)}
              />
            </div>
          ) : (
            <Card className="mt-4 p-3.5 text-xs text-muted">
              <p className="font-medium text-text">Analysis not ready</p>
              <p className="mt-1">
                Shared review reuses the same local Stockfish analysis and verified coaching as solo review. Run it on
                either device to compare evaluations; nothing is stored on the server.
              </p>
              {analysisState.status === 'idle' ? (
                <Button variant="primary" size="sm" className="mt-2" onClick={() => analysisState.start(false)}>
                  Start analysis
                </Button>
              ) : null}
              {analysisState.status === 'running' ? (
                <p className="mt-2 font-mono text-[11px]" aria-live="polite">
                  Analysing… {analysisState.progress ? `${analysisState.progress.positionsDone}/${analysisState.progress.totalPositions}` : 'preparing'}
                </p>
              ) : null}
              {analysisState.status === 'paused' ? (
                <Button variant="secondary" size="sm" className="mt-2" onClick={() => analysisState.start(true)}>
                  Resume analysis
                </Button>
              ) : null}
              {analysisState.status === 'error' ? (
                <p className="mt-2 text-danger">
                  {analysisState.error}
                </p>
              ) : null}
            </Card>
          )}
        </section>

        <aside className="min-w-0 space-y-3">
          <Card className="p-4">
            <div className="flex items-start gap-3">
              <Pip state={pipState} size={3} className="mt-0.5 h-14! w-14!" />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">Verified coaching</h2>
                {analysis ? (
                  <>
                    <p className="mt-1 text-xs text-muted">
                      Your accuracy {yourAccuracy?.toFixed(1) ?? '—'}% · {analysis.moves.length} reviewed plies ·{' '}
                      {analysis.positions[currentPly]?.lines[0]?.pv?.length
                        ? `Engine line: ${lineToSan(currentFen, analysis.positions[currentPly].lines[0].pv, 4).join(' ')}`
                        : 'No engine line at this position.'}
                    </p>
                    {moveReview ? (
                      <p className="mt-2 text-sm text-text">
                        {moveReview.san} was rated <span className="font-semibold capitalize">{moveReview.badge}</span>.
                        Win chances moved from {moveReview.winBefore.toFixed(0)}% to {moveReview.winAfter.toFixed(0)}% for
                        the mover.
                      </p>
                    ) : (
                      <p className="mt-2 text-sm text-muted">Choose a move to see its verified classification.</p>
                    )}
                    {analysisState.status === 'running' ? (
                      <p className="mt-2 text-[11px] text-muted">Analysis is still completing…</p>
                    ) : null}
                  </>
                ) : (
                  <p className="mt-1 text-xs text-muted">
                    Coefficients only come from the existing En Passant analysis pipeline. No second engine or
                    LLM-written explanation is used.
                  </p>
                )}
                <Link
                  href={`/review/${encodeURIComponent(`online-${game.gameId}`)}`}
                  className="mt-2 inline-block text-xs text-accent underline-offset-2 hover:underline"
                >
                  Open full Coach &amp; Explore review
                </Link>
              </div>
            </div>
          </Card>

          <Card className="p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <MessageSquarePlus className="size-4 text-accent" aria-hidden />
              Shared annotations
            </h2>
            <p className="mt-1 text-[11px] text-muted">
              Notes are tied to the current ply and expire after {Math.round(MULTIPLAYER_CONFIG.annotationTtlMs / 60_000)}{' '}
              minutes. They never change the game record.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                variant={annotateMode === 'square' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => {
                  setArrowFrom(null);
                  setAnnotateMode(annotateMode === 'square' ? null : 'square');
                }}
                aria-pressed={annotateMode === 'square'}
                disabled={annotationBusy}
              >
                <Square className="size-3.5" aria-hidden /> Point square
              </Button>
              <Button
                variant={annotateMode === 'arrow' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => {
                  setArrowFrom(null);
                  setAnnotateMode(annotateMode === 'arrow' ? null : 'arrow');
                }}
                aria-pressed={annotateMode === 'arrow'}
                disabled={annotationBusy}
              >
                <ArrowUpRight className="size-3.5" aria-hidden /> Draw arrow
              </Button>
            </div>
            <form className="mt-2 flex gap-2" onSubmit={(event) => void addNote(event)}>
              <label htmlFor="shared-note" className="visually-hidden">
                Annotation for current position
              </label>
              <Input
                id="shared-note"
                data-testid="annotation-input"
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
                maxLength={MULTIPLAYER_CONFIG.maxAnnotationTextLength}
                placeholder={`Note at ply ${currentPly}…`}
                className="min-w-0 flex-1 text-xs"
              />
              <Button type="submit" variant="secondary" size="sm" loading={noteBusy} disabled={!noteText.trim()}>
                Add
              </Button>
            </form>
            {review.annotations.length === 0 ? (
              <p className="mt-2 text-xs text-muted">No annotations yet.</p>
            ) : (
              <ul className="mt-2 space-y-1.5" data-testid="annotation-list">
                {review.annotations.map((annotation) => (
                  <li key={annotation.id} className="rounded-lg border border-border bg-surface-2/50 px-2.5 py-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void navigate(annotation.ply)}
                        className="text-left text-text underline-offset-2 hover:underline"
                      >
                        <span className="font-mono text-[10px] text-muted">Ply {annotation.ply} · </span>
                        {annotation.type === 'note'
                          ? annotation.text
                          : annotation.type === 'arrow'
                            ? `${annotation.from} → ${annotation.to}${annotation.text ? ` · ${annotation.text}` : ''}`
                            : `Square ${annotation.square}${annotation.text ? ` · ${annotation.text}` : ''}`}
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeAnnotation(annotation.id)}
                        aria-label={`Remove annotation by ${annotation.authorName}`}
                        className="shrink-0 rounded p-0.5 text-muted hover:text-danger"
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    </div>
                    <p className="mt-0.5 text-[10px] text-muted">— {annotation.authorName}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-4">
            <h2 className="text-sm font-semibold">Moves</h2>
            <ol className="mt-2 flex max-h-52 flex-wrap gap-x-3 gap-y-1 overflow-auto font-mono text-xs">
              {parsed?.moves.map((move, index) => (
                <li key={move.ply}>
                  <button
                    type="button"
                    onClick={() => void navigate(move.ply)}
                    className={
                      move.ply === currentPly
                        ? 'rounded bg-accent-soft px-1 text-text ring-1 ring-accent/40'
                        : 'rounded px-1 text-muted hover:text-text'
                    }
                  >
                    {index % 2 === 0 ? `${Math.floor(index / 2) + 1}.` : ''} {move.san}
                  </button>
                </li>
              ))}
            </ol>
          </Card>
        </aside>
      </div>
    </div>
  );
}
