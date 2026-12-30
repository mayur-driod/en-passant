'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clipboard,
  Clock3,
  Crown,
  Flag,
  Handshake,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  UserMinus,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Board } from '@/components/board/Board';
import { Pip } from '@/components/pip/Pip';
import { Alert, Badge, Button, Card, Input, Label, Select } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { MULTIPLAYER_CONFIG } from '@/lib/config';
import { buildStoredGameFromPgn, parsePgn } from '@/lib/analysis/parseGame';
import { repos } from '@/lib/db';
import type { ClockSnapshot } from '@/lib/multiplayer/state';
import type { GameView, ParticipantView, RoomSnapshot } from '@/server/multiplayer/service';
import { playMoveSound, playSound } from '@/store/sound';
import { useSettingsStore } from '@/store/settings';
import { useUserStore } from '@/store/user';
import { MediaCallPanel, releaseMediaCall } from './MediaCallPanel';
import {
  RoomApiError,
  clearRoomToken,
  getStoredRoomInvite,
  getStoredRoomToken,
  joinRoomRequest,
  parseInviteFromLocation,
  roomApi,
  storeRoomToken,
} from './api';

interface LocalClockAnchor {
  version: number;
  serverTimestamp: number;
  clock: ClockSnapshot;
  localAt: number;
}

function formatMs(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function useLiveClock(clock: ClockSnapshot | undefined, active: boolean): { whiteMs: number; blackMs: number } {
  const [anchor, setAnchor] = useState<LocalClockAnchor | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const version = clock?.version ?? 0;
  const serverTimestamp = clock?.serverTimestamp ?? 0;

  useEffect(() => {
    if (!clock) {
      setAnchor(null);
      return;
    }
    setAnchor({ version: clock.version, serverTimestamp: clock.serverTimestamp, clock, localAt: Date.now() });
  }, [clock, version, serverTimestamp]);

  useEffect(() => {
    if (!clock || clock.untimed || !active) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [clock, clock?.untimed, active]);

  const base = anchor?.clock ?? clock;
  if (!base) return { whiteMs: 0, blackMs: 0 };
  if (base.untimed) return { whiteMs: 0, blackMs: 0 };
  const elapsed =
    active && base.activeSide && !base.pendingFirstMove && anchor && nowMs > 0
      ? Math.max(0, nowMs - anchor.localAt)
      : 0;
  const whiteMs = base.whiteMs - (base.activeSide === 'w' ? elapsed : 0);
  const blackMs = base.blackMs - (base.activeSide === 'b' ? elapsed : 0);
  return { whiteMs: Math.max(0, whiteMs), blackMs: Math.max(0, blackMs) };
}

function resultHeadline(game: GameView, yourSide: 'w' | 'b'): { title: string; tone: 'good' | 'warning' | 'accent' } {
  if (game.result === '1/2-1/2') return { title: 'Draw', tone: 'accent' };
  const youWon = (game.result === '1-0' && yourSide === 'w') || (game.result === '0-1' && yourSide === 'b');
  return youWon ? { title: 'You won', tone: 'good' } : { title: 'You lost', tone: 'warning' };
}

function terminationLabel(game: GameView): string {
  switch (game.termination) {
    case 'checkmate':
      return 'Checkmate';
    case 'timeout':
      return 'Flag fell (server clock)';
    case 'resignation':
      return 'Resignation';
    case 'draw-agreed':
      return 'Draw agreed';
    case 'stalemate':
      return 'Stalemate';
    case 'insufficient-material':
      return 'Insufficient material';
    case 'threefold-repetition':
      return 'Threefold repetition';
    case 'fifty-move':
      return 'Fifty-move rule';
    case 'room_expired':
      return 'Room expired';
    default:
      return game.termination ? game.termination.replace(/-/g, ' ') : 'Finished';
  }
}

export function RoomClient({ roomId }: { roomId: string }) {
  const router = useRouter();
  const settings = useSettingsStore((state) => state.settings);
  const activeUsername = useUserStore((state) => state.username);
  const hydrateUser = useUserStore((state) => state.hydrate);

  const [token, setToken] = useState<string | null>(null);
  const [inviteFromUrl, setInviteFromUrl] = useState('');
  const [phase, setPhase] = useState<'loading' | 'join' | 'room' | 'fatal'>('loading');
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [fatalMessage, setFatalMessage] = useState('');
  const [joinName, setJoinName] = useState('');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [resignOpen, setResignOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportCategory, setReportCategory] = useState('inappropriate_name');
  const [reportDetails, setReportDetails] = useState('');
  const [inviteCopy, setInviteCopy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [leftRoom, setLeftRoom] = useState(false);
  const snapshotRef = useRef<RoomSnapshot | null>(null);
  const lastSoundPlyRef = useRef<{ gameId: string; ply: number } | null>(null);
  const lastFinishRef = useRef<string | null>(null);

  useEffect(() => {
    hydrateUser();
  }, [hydrateUser]);

  const fetchSnapshot = useCallback(
    async (authToken: string, after?: number) => {
      const query = after !== undefined ? `?after=${after}` : '';
      const next = await roomApi<RoomSnapshot>(`/api/rooms/${encodeURIComponent(roomId)}${query}`, {
        token: authToken,
      });
      snapshotRef.current = next;
      setSnapshot(next);
      setPollError(null);
      return next;
    },
    [roomId],
  );

  useEffect(() => {
    let active = true;
    const storedToken = getStoredRoomToken(roomId);
    const invite = parseInviteFromLocation();
    setInviteFromUrl(invite);
    setInviteCopy(getStoredRoomInvite(roomId));
    (async () => {
      if (storedToken) {
        try {
          const next = await fetchSnapshot(storedToken);
          if (!active) return;
          setToken(storedToken);
          setSnapshot(next);
          setPhase('room');
          return;
        } catch (error) {
          if (!active) return;
          if (error instanceof RoomApiError && (error.status === 401 || error.status === 404)) {
            clearRoomToken(roomId);
          } else {
            setFatalMessage(error instanceof Error ? error.message : 'Could not load this room.');
            setPhase('fatal');
            return;
          }
        }
      }
      if (!active) return;
      if (invite) {
        setPhase('join');
      } else {
        setFatalMessage('This room needs an invite link, or your access has expired.');
        setPhase('fatal');
      }
    })();
    return () => {
      active = false;
    };
  }, [roomId, fetchSnapshot]);

  // Poll authoritative snapshot while in the room.
  useEffect(() => {
    if (!token || phase !== 'room') return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled) return;
      try {
        const after = snapshotRef.current?.sequence;
        await fetchSnapshot(token, after);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof RoomApiError && (error.status === 401 || error.status === 404)) {
          clearRoomToken(roomId);
          setFatalMessage(
            error.status === 401
              ? 'Your access to this room ended or expired. Ask the host for a fresh invite.'
              : 'This room is no longer available.',
          );
          setPhase('fatal');
          return;
        }
        setPollError('Connection lost — trying to reconnect. The server clock keeps running.');
      }
    };
    const id = window.setInterval(() => void poll(), MULTIPLAYER_CONFIG.pollIntervalMs);
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, phase, roomId, fetchSnapshot]);

  // Leaving the room page ends the optional call so no mic/camera track outlives it.
  useEffect(() => () => {
    void releaseMediaCall();
  }, []);

  // Sound feedback for accepted moves and finished games.
  useEffect(() => {
    const game = snapshot?.game;
    if (!game) return;
    const last = lastSoundPlyRef.current;
    if (!last || last.gameId !== game.id) {
      lastSoundPlyRef.current = { gameId: game.id, ply: game.moves.length };
      lastFinishRef.current = game.status === 'FINISHED' ? `${game.id}:${game.finishedAt}` : null;
      return;
    }
    if (game.moves.length > last.ply) {
      const latest = game.moves[game.moves.length - 1];
      if (latest) {
        const san = latest.san;
        playMoveSound({
          capture: san.includes('x'),
          check: san.includes('+') && !san.includes('#'),
          checkmate: san.includes('#'),
          castle: san.startsWith('O-O'),
          promotion: san.includes('='),
        });
      }
      lastSoundPlyRef.current = { gameId: game.id, ply: game.moves.length };
    } else if (game.moves.length < last.ply) {
      lastSoundPlyRef.current = { gameId: game.id, ply: game.moves.length };
    }
    if (game.status === 'FINISHED') {
      const finishKey = `${game.id}:${game.finishedAt}`;
      if (lastFinishRef.current !== finishKey) {
        lastFinishRef.current = finishKey;
        if (game.termination !== 'checkmate') playSound('room.event');
      }
    }
  }, [snapshot?.game]);

  async function handleJoin(event: React.FormEvent) {
    event.preventDefault();
    if (joinBusy) return;
    setJoinError(null);
    setJoinBusy(true);
    try {
      const invite = inviteFromUrl || parseInviteFromLocation();
      const joined = await joinRoomRequest(invite, joinName.trim());
      storeRoomToken(roomId, joined.token);
      setToken(joined.token);
      snapshotRef.current = joined.snapshot;
      setSnapshot(joined.snapshot);
      setPhase('room');
      playSound('room.invite');
    } catch (error) {
      setJoinError(error instanceof Error ? error.message : 'Could not join this room.');
    } finally {
      setJoinBusy(false);
    }
  }

  async function act(name: string, path: string, body?: unknown, method = 'POST'): Promise<RoomSnapshot | null> {
    if (!token) return null;
    setBusyAction(name);
    setActionError(null);
    try {
      const next = await roomApi<RoomSnapshot>(`/api/rooms/${encodeURIComponent(roomId)}/${path}`, {
        method,
        token,
        body: body ?? (method === 'POST' ? {} : undefined),
      });
      snapshotRef.current = next;
      setSnapshot(next);
      setPollError(null);
      return next;
    } catch (error) {
      if (error instanceof RoomApiError) {
        setActionError(error.message);
        if (error.code === 'STALE_POSITION' || error.code === 'GAME_FINISHED' || error.code === 'NOT_YOUR_TURN') {
          void fetchSnapshot(token).catch(() => undefined);
        }
        if (error.code === 'ILLEGAL_MOVE') playSound('move.illegal');
      } else {
        setActionError('Something went wrong. Please try again.');
      }
      return null;
    } finally {
      setBusyAction(null);
    }
  }

  async function submitMove(move: { from: string; to: string; promotion?: string }) {
    const game = snapshot?.game;
    if (!game || !token || busyAction) return;
    const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
    const clientMoveId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `move-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setBusyAction('move');
    setActionError(null);
    try {
      const next = await roomApi<RoomSnapshot & { acceptedMove?: unknown }>(
        `/api/rooms/${encodeURIComponent(roomId)}/move`,
        {
          method: 'POST',
          token,
          body: { uci, expectedPly: game.ply, expectedVersion: game.version, clientMoveId },
        },
      );
      snapshotRef.current = next;
      setSnapshot(next);
      setPollError(null);
    } catch (error) {
      if (error instanceof RoomApiError) {
        setActionError(error.message);
        if (error.code === 'ILLEGAL_MOVE') playSound('move.illegal');
        // Reconcile to authoritative snapshot on any rejected command.
        void fetchSnapshot(token).catch(() => undefined);
      } else {
        setActionError('Could not send that move. Sync and try again.');
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function copyInvite() {
    const value = inviteCopy;
    if (!value) return;
    const fullUrl = value.startsWith('http') ? value : `${window.location.origin}${value}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setNotice('Invite link copied. It works once, for one guest.');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setNotice(`Copy this invite link: ${fullUrl}`);
    }
  }

  async function openFullReview(gameId: string) {
    if (!token) return;
    setBusyAction('import-review');
    setActionError(null);
    try {
      const payload = await roomApi<{
        pgn: string;
        result: string | null;
        yourSide: 'w' | 'b';
        finishedAt: number | null;
        whiteName: string;
        blackName: string;
      }>(`/api/games/${encodeURIComponent(gameId)}`, { token });
      parsePgn(payload.pgn);
      const userKey = activeUsername ? activeUsername.toLowerCase() : 'sample';
      const stored = buildStoredGameFromPgn({
        id: `online-${gameId}`,
        pgn: payload.pgn,
        userColor: payload.yourSide,
        userKey,
        source: 'online',
        endTime: payload.finishedAt ? Math.floor(payload.finishedAt / 1000) : undefined,
      });
      await repos.putGames([stored]);
      router.push(`/review/${encodeURIComponent(stored.id)}`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not open this game in your local review.');
    } finally {
      setBusyAction(null);
    }
  }

  async function leaveRoom() {
    const next = await act('leave', 'leave');
    if (next) setLeftRoom(true);
  }

  const game = snapshot?.game ?? null;
  const mySide = snapshot?.you.side ?? 'w';
  const activeGame = Boolean(game && game.status !== 'FINISHED');
  const clockActive = Boolean(activeGame && game?.clock.untimed === false);
  const clockDisplay = useLiveClock(game?.clock, clockActive);
  const isMyTurn = Boolean(game && activeGame && game.sideToMove === mySide);
  const lastMove = useMemo(() => {
    const latest = game?.moves.at(-1);
    if (!latest) return null;
    return { from: latest.uci.slice(0, 2), to: latest.uci.slice(2, 4) };
  }, [game?.moves]);

  if (phase === 'loading') {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
        <div className="skeleton h-9 w-56 rounded-lg" />
        <div className="skeleton mt-5 aspect-square w-full max-w-lg rounded-xl" />
      </div>
    );
  }

  if (phase === 'fatal') {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16">
        <Card className="flex flex-col items-center p-7 text-center">
          <Pip state="thinking" className="h-20! w-20!" />
          <h1 className="mt-3 text-2xl font-semibold">Room unavailable</h1>
          <p className="mt-2 text-sm text-muted text-pretty">{fatalMessage}</p>
          <div className="mt-5 flex gap-2">
            <Link href="/play">
              <Button variant="primary">Play Together home</Button>
            </Link>
            <Link href="/">
              <Button variant="secondary">Back to games</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  if (phase === 'join') {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-10 sm:px-6">
        <Link href="/play" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-text">
          <ArrowLeft className="size-3.5" aria-hidden /> Play Together
        </Link>
        <Card className="mt-4 p-6">
          <div className="flex items-start gap-3">
            <Pip state="cheer" className="h-16! w-16!" />
            <div>
              <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">Private invitation</p>
              <h1 className="mt-1 font-display text-2xl font-semibold">Join as a guest</h1>
              <p className="mt-1 text-sm text-muted text-pretty">
                Pick a display name for this room. No account is created. Your camera and microphone are never requested
                here; audio and video are optional once you are inside.
              </p>
            </div>
          </div>
          <form className="mt-5 space-y-3" onSubmit={(event) => void handleJoin(event)}>
            <div>
              <Label htmlFor="guest-name">Display name</Label>
              <Input
                id="guest-name"
                data-testid="join-name"
                value={joinName}
                onChange={(event) => setJoinName(event.target.value)}
                maxLength={MULTIPLAYER_CONFIG.maxDisplayNameLength}
                autoComplete="nickname"
                placeholder="e.g. Sam"
                className="mt-1.5"
                required
              />
              <p className="mt-1 text-[11px] text-muted">2–24 characters. Shown to your opponent only.</p>
            </div>
            {joinError ? (
              <Alert tone="danger" className="text-xs">
                {joinError}
              </Alert>
            ) : null}
            <Button type="submit" variant="primary" loading={joinBusy} disabled={joinName.trim().length < 2} data-testid="join-submit">
              Join room
            </Button>
          </form>
        </Card>
      </div>
    );
  }

  if (!snapshot) return null;

  const room = snapshot.room;
  const isHost = snapshot.you.role === 'host';
  const canStart = snapshot.permissions.canStart && room.status === 'READY';
  const otherParticipant = snapshot.participants.find((p) => p.id !== snapshot.you.participantId) ?? null;
  const statusBadge = pollError ? (
    <Badge tone="warning">
      <WifiOff className="size-3" aria-hidden /> Reconnecting
    </Badge>
  ) : (
    <Badge tone="good">
      <Wifi className="size-3" aria-hidden /> Live
    </Badge>
  );

  if (leftRoom) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16">
        <Card className="flex flex-col items-center p-7 text-center">
          <Pip state="idle" className="h-20! w-20!" />
          <h1 className="mt-3 text-2xl font-semibold">You left the room</h1>
          <p className="mt-2 text-sm text-muted">
            {activeGame
              ? 'The game clock keeps running on the server. Reopen the room with your stored access if you want to continue.'
              : 'The room stays open for the host until it expires.'}
          </p>
          <div className="mt-5 flex gap-2">
            <Link href="/play">
              <Button variant="primary">Play Together</Button>
            </Link>
            <Link href="/">
              <Button variant="secondary">Back to games</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 sm:py-7" data-testid="room">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/play" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-text">
            <ArrowLeft className="size-3.5" aria-hidden /> Play Together
          </Link>
          <h1 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">Private room</h1>
          <p className="mt-1 text-xs text-muted">
            You are <span className="font-medium text-text">{snapshot.you.displayName}</span> ·{' '}
            {isHost ? 'Host' : 'Guest'} · playing {mySide === 'w' ? 'White' : 'Black'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {statusBadge}
          <Badge tone="muted">{MULTIPLAYER_CONFIG.timeControls[room.settings.timeControl].label}</Badge>
          {room.locked ? (
            <Badge tone="warning">
              <Lock className="size-3" aria-hidden /> Locked
            </Badge>
          ) : null}
        </div>
      </div>

      {pollError ? (
        <Alert tone="warning" className="mt-3 text-xs">
          {pollError}
        </Alert>
      ) : null}
      {actionError ? (
        <Alert tone="danger" className="mt-3 text-xs" data-testid="room-error">
          {actionError}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="info" className="mt-3 text-xs">
          {notice}
        </Alert>
      ) : null}

      {room.status === 'CLOSED' ? (
        <Card className="mt-5 p-6 text-center">
          <Pip state="idle" className="mx-auto h-16! w-16!" />
          <h2 className="mt-2 text-xl font-semibold">This room is closed</h2>
          <p className="mt-1 text-sm text-muted">No further moves or joins are possible. Finished games stay available to review from here.</p>
          {game?.status === 'FINISHED' ? <PostGameActions game={game} snapshot={snapshot} onOpenReview={() => void openFullReview(game.id)} busy={busyAction} /> : null}
        </Card>
      ) : null}

      {/* Lobby */}
      {room.status !== 'CLOSED' && !game ? (
        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,420px)] lg:items-start">
          <Card className="p-5" data-testid="lobby">
            <h2 className="text-lg font-semibold">Lobby</h2>
            <p className="mt-1 text-sm text-muted text-pretty">
              Invite one friend, both mark ready, then the host starts. Colours were assigned when the room was created
              and will not change.
            </p>
            <ul className="mt-4 space-y-2">
              {snapshot.participants.map((participant) => (
                <ParticipantRow
                  key={participant.id}
                  participant={participant}
                  isYou={participant.id === snapshot.you.participantId}
                  canKick={isHost && snapshot.permissions.canKick && participant.id !== snapshot.you.participantId}
                  onKick={() => {
                    void act('kick', 'kick', { participantId: participant.id });
                  }}
                />
              ))}
            </ul>
            {snapshot.participants.length < 2 ? (
              <p className="mt-3 rounded-xl border border-dashed border-border-strong bg-surface-2/40 px-3 py-2.5 text-xs text-muted">
                Waiting for your guest to open the invite link. The invite works once and expires with the room.
              </p>
            ) : null}

            {isHost ? (
              <div className="mt-4 rounded-xl border border-border bg-surface-2/50 p-3">
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  <Clipboard className="size-4 text-accent" aria-hidden /> Invite your guest
                </p>
                {inviteCopy ? (
                  <>
                    <p className="mt-1 break-all rounded-lg border border-border bg-surface px-2.5 py-2 font-mono text-[11px] text-muted">
                      {inviteCopy.startsWith('http') ? inviteCopy : `${typeof window !== 'undefined' ? window.location.origin : ''}${inviteCopy}`}
                    </p>
                    <Button variant="secondary" size="sm" className="mt-2" onClick={() => void copyInvite()} data-testid="copy-invite">
                      {copied ? <Check className="size-3.5" aria-hidden /> : <Clipboard className="size-3.5" aria-hidden />}
                      {copied ? 'Copied' : 'Copy invite link'}
                    </Button>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-muted">
                    The one-time invite link was shown when this room was created. If you lost it, create a new room.
                  </p>
                )}
              </div>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                variant={snapshot.participants.find((p) => p.id === snapshot.you.participantId)?.ready ? 'secondary' : 'primary'}
                onClick={() => void act('ready', 'ready', { ready: !snapshot.participants.find((p) => p.id === snapshot.you.participantId)?.ready })}
                loading={busyAction === 'ready'}
                data-testid="ready-button"
              >
                {snapshot.participants.find((p) => p.id === snapshot.you.participantId)?.ready ? 'Not ready' : 'Mark ready'}
              </Button>
              {isHost ? (
                <Button
                  variant="primary"
                  onClick={() => void act('start', 'start', {})}
                  disabled={!canStart}
                  loading={busyAction === 'start'}
                  data-testid="start-button"
                  title={!canStart ? 'Both players must be ready first.' : undefined}
                >
                  Start game
                </Button>
              ) : (
                <span className="text-xs text-muted">
                  {snapshot.permissions.canReady ? 'Waiting for the host to start after both players are ready.' : ''}
                </span>
              )}
              {isHost ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void act('lock', 'lock', { locked: !room.locked })}
                  disabled={busyAction === 'lock'}
                >
                  <Lock className="size-3.5" aria-hidden /> {room.locked ? 'Unlock room' : 'Lock room'}
                </Button>
              ) : null}
            </div>
          </Card>

          <div className="space-y-4">
            <Card className="p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Clock3 className="size-4 text-accent" aria-hidden /> Game settings
              </h2>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Time control</dt>
                  <dd className="font-medium">{MULTIPLAYER_CONFIG.timeControls[room.settings.timeControl].label}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Your side</dt>
                  <dd className="font-medium">{mySide === 'w' ? 'White' : 'Black'}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Colour assignment</dt>
                  <dd className="font-medium capitalize">{room.settings.colourChoice === 'random' ? 'Random (resolved)' : room.settings.colourChoice}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Clocks on disconnect</dt>
                  <dd className="font-medium">Continue running</dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-muted text-pretty">
                Clocks and results are owned by the server. If someone disconnects, the game stays live and the clock
                keeps running; reconnect with the same browser to catch up.
              </p>
            </Card>
            <MediaCallPanel
              roomId={roomId}
              token={token ?? ''}
              displayName={snapshot.you.displayName}
              initialPreference={snapshot.room.settings.mediaDefault}
            />
            <Card className="p-5">
              <h2 className="text-sm font-semibold">Privacy</h2>
              <p className="mt-1.5 text-xs text-muted text-pretty">
                Invite-only, two players, no public listing. Display names are shown only to your opponent. No recording
                happens, and no camera or microphone permission is requested until you choose to join the optional call.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="ghost" size="sm" onClick={() => void leaveRoom()} loading={busyAction === 'leave'}>
                  <LogOut className="size-3.5" aria-hidden /> Leave room
                </Button>
                {isHost ? (
                  <Button variant="danger" size="sm" onClick={() => setCloseOpen(true)}>
                    Close room
                  </Button>
                ) : null}
                {otherParticipant ? (
                  <Button variant="ghost" size="sm" onClick={() => setReportOpen(true)}>
                    <ShieldAlert className="size-3.5" aria-hidden /> Report
                  </Button>
                ) : null}
              </div>
            </Card>
          </div>
        </div>
      ) : null}

      {/* Live game */}
      {game && room.status !== 'CLOSED' ? (
        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] lg:items-start">
          <section className="mx-auto w-full max-w-[640px]" aria-label="Live game">
            {!game.clock.untimed && game.clock.pendingFirstMove && game.status !== 'FINISHED' ? (
              <p className="mb-2 text-center text-[11px] text-muted" data-testid="clock-pending-note">
                Clocks start when White makes the first move.
              </p>
            ) : null}
            <div className="mb-2 grid grid-cols-2 gap-2">
              <ClockCard
                name={mySide === 'w' ? snapshot.you.displayName : game.blackName}
                side={mySide === 'w' ? 'w' : 'b'}
                ms={mySide === 'w' ? clockDisplay.whiteMs : clockDisplay.blackMs}
                active={activeGame && game.clock.activeSide === (mySide === 'w' ? 'w' : 'b')}
                untimed={game.clock.untimed}
                label={mySide === 'w' ? 'White' : 'Black'}
              />
              <ClockCard
                name={mySide === 'w' ? game.blackName : snapshot.you.displayName}
                side={mySide === 'w' ? 'b' : 'w'}
                ms={mySide === 'w' ? clockDisplay.blackMs : clockDisplay.whiteMs}
                active={activeGame && game.clock.activeSide === (mySide === 'w' ? 'b' : 'w')}
                untimed={game.clock.untimed}
                label={mySide === 'w' ? 'Black' : 'White'}
              />
            </div>
            <Board
              fen={game.fen}
              orientation={mySide === 'w' ? 'white' : 'black'}
              lastMove={lastMove}
              interactive={
                game.status !== 'FINISHED' &&
                isMyTurn &&
                !busyAction &&
                snapshot.permissions.canMove
              }
              movableColor={mySide}
              onMove={(move) => void submitMove(move)}
              showCoordinates={settings.showCoordinates}
              boardLabel="Play Together board"
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted">
              <span aria-live="polite" data-testid="game-status">
                {game.status === 'FINISHED'
                  ? `${terminationLabel(game)} · ${game.result}`
                  : busyAction === 'move'
                    ? 'Sending move…'
                    : isMyTurn
                      ? 'Your turn'
                      : `${game.sideToMove === 'w' ? game.whiteName : game.blackName} to move`}
              </span>
              <span>
                {snapshot.participants
                  .map((p) => `${p.displayName}: ${p.presence === 'connected' ? 'online' : p.presence === 'left' ? 'left' : p.presence === 'removed' ? 'removed' : 'reconnecting'}`)
                  .join(' · ')}
              </span>
            </div>
          </section>

          <aside className="min-w-0 space-y-3">
            {game.status === 'FINISHED' ? (
              <Card className="p-4" data-testid="postgame">
                {(() => {
                  const headline = resultHeadline(game, mySide);
                  return (
                    <>
                      <Badge tone={headline.tone}>{terminationLabel(game)}</Badge>
                      <h2 className="mt-2 font-display text-2xl font-semibold">{headline.title}</h2>
                      <p className="mt-1 text-sm text-muted">
                        {game.whiteName} (White) vs {game.blackName} (Black) · {game.result}
                      </p>
                      <PostGameActions game={game} snapshot={snapshot} onOpenReview={() => void openFullReview(game.id)} busy={busyAction} />
                    </>
                  );
                })()}
              </Card>
            ) : (
              <Card className="p-4">
                <div className="flex items-center gap-3">
                  <Pip state={isMyTurn ? 'point' : 'thinking'} size={3} className="h-14! w-14!" />
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold">Move {Math.floor(game.ply / 2) + 1}</h2>
                    <p className="text-xs text-muted">
                      {game.status === 'DRAW_PENDING' && game.drawOffer
                        ? game.drawOffer.byParticipantId === snapshot.you.participantId
                          ? 'Draw offered — waiting for your opponent.'
                          : 'Your opponent offered a draw.'
                        : isMyTurn
                          ? 'Make your move on the board.'
                          : 'Waiting for your opponent’s move.'}
                    </p>
                  </div>
                </div>
                {game.status === 'DRAW_PENDING' && game.drawOffer && game.drawOffer.byParticipantId !== snapshot.you.participantId ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void act('draw-respond', 'draw/respond', { accept: true })}
                      loading={busyAction === 'draw-respond'}
                      data-testid="accept-draw"
                    >
                      Accept draw
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void act('draw-respond', 'draw/respond', { accept: false })}
                      loading={busyAction === 'draw-respond'}
                    >
                      Decline
                    </Button>
                  </div>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void act('draw-offer', 'draw', {})}
                    disabled={game.status === 'DRAW_PENDING' || Boolean(busyAction)}
                    data-testid="draw-button"
                  >
                    <Handshake className="size-3.5" aria-hidden /> Offer draw
                  </Button>
                  <Button variant="danger" size="sm" onClick={() => setResignOpen(true)} disabled={Boolean(busyAction)} data-testid="resign-button">
                    <Flag className="size-3.5" aria-hidden /> Resign
                  </Button>
                </div>
              </Card>
            )}

            <MediaCallPanel
              roomId={roomId}
              token={token ?? ''}
              displayName={snapshot.you.displayName}
              initialPreference={snapshot.room.settings.mediaDefault}
            />

            <Card className="p-4">
              <h2 className="text-sm font-semibold">Moves</h2>
              <div className="mt-2 max-h-52 overflow-auto rounded-lg border border-border bg-surface-2/40 p-2" data-testid="move-list">
                {game.moves.length === 0 ? (
                  <p className="text-xs text-muted">No moves yet. White to move.</p>
                ) : (
                  <ol className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs">
                    {game.moves.map((move, index) => (
                      <li key={move.ply}>
                        {index % 2 === 0 ? <span className="text-muted">{Math.floor(index / 2) + 1}.</span> : null}{' '}
                        <span className="text-text">{move.san}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </Card>

            <Card className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => void leaveRoom()} loading={busyAction === 'leave'}>
                  <LogOut className="size-3.5" aria-hidden /> Leave room
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void fetchSnapshot(token ?? '').catch(() => setPollError('Could not refresh.'))}>
                  <RefreshCw className="size-3.5" aria-hidden /> Sync
                </Button>
                {isHost ? (
                  <Button variant="ghost" size="sm" onClick={() => setCloseOpen(true)} disabled={activeGame}>
                    Close room
                  </Button>
                ) : null}
                {otherParticipant ? (
                  <Button variant="ghost" size="sm" onClick={() => setReportOpen(true)}>
                    <ShieldAlert className="size-3.5" aria-hidden /> Report
                  </Button>
                ) : null}
              </div>
              <p className="mt-2 text-[11px] text-muted text-pretty">
                Audio/video is a separate connection. If the call drops, the chess clock and board continue from the
                server. Rejoin the call anytime.
              </p>
            </Card>
          </aside>
        </div>
      ) : null}

      {/* Dialogs */}
      <Dialog open={resignOpen} onOpenChange={setResignOpen}>
        <DialogContent title="Resign this game?" description="Your opponent wins immediately. This cannot be undone.">
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setResignOpen(false)}>
              Keep playing
            </Button>
            <Button
              variant="danger"
              data-testid="resign-confirm"
              loading={busyAction === 'resign'}
              onClick={async () => {
                const next = await act('resign', 'resign', { confirm: true });
                if (next) setResignOpen(false);
              }}
            >
              Resign
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={closeOpen} onOpenChange={setCloseOpen}>
        <DialogContent title="Close this room?" description="Future joins and moves stop. Finished games remain available to you.">
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCloseOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busyAction === 'close'}
              onClick={async () => {
                const next = await act('close', 'close', { confirm: true });
                if (next) setCloseOpen(false);
              }}
            >
              Close room
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent title="Report a participant" description="Reports are kept minimal and never listed publicly.">
          <div className="space-y-3">
            <div>
              <Label htmlFor="report-category">Category</Label>
              <Select
                id="report-category"
                className="mt-1.5 w-full"
                value={reportCategory}
                onChange={(event) => setReportCategory(event.target.value)}
              >
                <option value="inappropriate_name">Inappropriate display name</option>
                <option value="harassment">Harassment</option>
                <option value="spam">Spam</option>
                <option value="other">Other</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="report-details">Details (optional)</Label>
              <textarea
                id="report-details"
                value={reportDetails}
                onChange={(event) => setReportDetails(event.target.value)}
                maxLength={MULTIPLAYER_CONFIG.maxReportDetailsLength}
                rows={3}
                className="mt-1.5 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text outline-none focus-visible:border-accent"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setReportOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={busyAction === 'report'}
                onClick={async () => {
                  if (!otherParticipant) return;
                  setBusyAction('report');
                  setActionError(null);
                  try {
                    await roomApi(`/api/rooms/${encodeURIComponent(roomId)}/report`, {
                      method: 'POST',
                      token: token ?? '',
                      body: { participantId: otherParticipant.id, category: reportCategory, details: reportDetails },
                    });
                    setReportOpen(false);
                    setReportDetails('');
                    setNotice('Report sent. Thank you for keeping rooms safe.');
                  } catch (error) {
                    setActionError(error instanceof Error ? error.message : 'Could not send the report.');
                  } finally {
                    setBusyAction(null);
                  }
                }}
              >
                Send report
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ParticipantRow({
  participant,
  isYou,
  canKick,
  onKick,
}: {
  participant: ParticipantView;
  isYou: boolean;
  canKick: boolean;
  onKick: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-2/50 px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface font-display text-sm font-semibold text-muted">
          {participant.displayName.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-text">
            {participant.displayName}
            {isYou ? <span className="text-muted"> (you)</span> : null}
          </p>
          <p className="text-[11px] text-muted">
            {participant.role === 'host' ? <Crown className="mr-1 inline size-3 text-warning" aria-hidden /> : null}
            {participant.role === 'host' ? 'Host' : 'Guest'} · {participant.side === 'w' ? 'White' : 'Black'} ·{' '}
            {participant.presence === 'connected' ? 'online' : participant.presence === 'left' ? 'left' : participant.presence === 'removed' ? 'removed' : 'reconnecting'}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Badge tone={participant.ready ? 'good' : 'muted'}>{participant.ready ? 'Ready' : 'Not ready'}</Badge>
        {canKick ? (
          <Button variant="ghost" size="sm" onClick={onKick} data-testid="kick-button" aria-label={`Remove ${participant.displayName}`}>
            <UserMinus className="size-3.5" aria-hidden /> Remove
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function ClockCard({
  name,
  ms,
  active,
  untimed,
  label,
}: {
  name: string;
  side: 'w' | 'b';
  ms: number;
  active: boolean;
  untimed: boolean;
  label: string;
}) {
  const low = !untimed && ms < 30_000;
  return (
    <div
      className={`rounded-xl border px-3 py-2 ${active ? 'border-accent/60 bg-accent-soft' : 'border-border bg-surface-2/50'}`}
      data-testid={`clock-${label.toLowerCase()}`}
      aria-label={`${label} clock: ${name}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-xs font-medium text-muted">
          {name} · {label}
        </p>
        {active ? <span className="size-2 rounded-full bg-accent" aria-label="Clock running" /> : null}
      </div>
      <p
        className={`mt-0.5 font-mono text-xl font-semibold tabular-nums sm:text-2xl ${low ? 'text-danger' : active ? 'text-text' : 'text-muted'}`}
        aria-live={active ? 'off' : undefined}
      >
        {untimed ? 'Untimed' : formatMs(ms)}
      </p>
    </div>
  );
}

function PostGameActions({
  game,
  snapshot,
  onOpenReview,
  busy,
}: {
  game: GameView;
  snapshot: RoomSnapshot;
  onOpenReview: () => void;
  busy: string | null;
}) {
  return (
    <div className="mt-3 space-y-3">
      <div className="rounded-xl border border-border bg-surface-2/40 p-2">
        <p className="text-[11px] font-medium tracking-wide text-muted uppercase">PGN</p>
        <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-muted">
          {game.pgn}
        </pre>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href={`/play/room/${encodeURIComponent(snapshot.room.id)}/review?game=${encodeURIComponent(game.id)}`}>
          <Button variant="primary" data-testid="review-together">
            Review together
          </Button>
        </Link>
        <Button variant="secondary" onClick={onOpenReview} loading={busy === 'import-review'}>
          Full review in library
        </Button>
        {snapshot.room.status !== 'CLOSED' ? (
          <Link href="/play">
            <Button variant="ghost">Play Together</Button>
          </Link>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={!snapshot.permissions.canRematch}
          data-testid="rematch-button"
          title={
            snapshot.permissions.canRematch
              ? 'Both players need to agree to a rematch.'
              : 'Rematch requested or not available.'
          }
          onClick={async () => {
            const next = await roomApi<RoomSnapshot>(`/api/rooms/${encodeURIComponent(snapshot.room.id)}/rematch`, {
              method: 'POST',
              token: getStoredRoomToken(snapshot.room.id) ?? '',
            }).catch(() => null);
            if (next) {
              // Reloading keeps rematch state simple and authoritative.
              window.location.reload();
            }
          }}
        >
          Rematch (swap colours)
        </Button>
        <span className="text-[11px] text-muted">
          Rematch votes: {game.rematchVotes.length}/2 · colours swap automatically.
        </span>
      </div>
    </div>
  );
}
