'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  LogIn,
  RefreshCw,
  Star,
  UserRound,
} from 'lucide-react';
import { Pip } from '@/components/pip/Pip';
import { Alert, Badge, Button, Card, Skeleton, type BadgeTone } from '@/components/ui/primitives';
import { cn } from '@/components/ui/cn';
import { repos } from '@/lib/db';
import type { Analysis, GameResult, GameSource, StoredGame } from '@/lib/types';
import { useUserStore } from '@/store/user';
import { AccountSyncStatus } from './AccountSyncStatus';

const RESULT_LABELS: Record<GameResult, string> = { win: 'Win', loss: 'Loss', draw: 'Draw' };
const RESULT_TONES: Record<GameResult, BadgeTone> = { win: 'good', loss: 'danger', draw: 'neutral' };
const SOURCE_LABELS: Record<GameSource, string> = {
  chesscom: 'Chess.com',
  pgn: 'Pasted PGN',
  online: 'Play Together',
  sample: 'Sample',
};

function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString('en', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function AccountLibraryView() {
  const { data: session, status } = useSession();
  const activeUsername = useUserStore((state) => state.username);
  const [games, setGames] = useState<StoredGame[]>([]);
  const [analyses, setAnalyses] = useState<Map<string, Analysis>>(new Map());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await repos.getAllGames();
      const visible = all.filter((game) => game.source !== 'sample');
      const map = await repos.getAnalysesForGames(visible.map((game) => game.id));
      setGames(visible);
      setAnalyses(map);
      setLoadError(null);
    } catch {
      setLoadError('Could not read your games from this browser. Check that site storage is enabled and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onLibraryChanged = () => void load();
    window.addEventListener('ep:library-changed', onLibraryChanged);
    return () => window.removeEventListener('ep:library-changed', onLibraryChanged);
  }, [load]);

  const signedIn = status === 'authenticated';
  const displayName = session?.user?.username ?? session?.user?.name ?? session?.user?.email ?? 'your account';
  const totalGames = games.length;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10" data-testid="account-library">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">Your library</p>
          <h1 className="mt-2 font-display text-3xl font-semibold text-balance sm:text-4xl">
            {signedIn ? 'Your saved games' : 'Games saved on this device'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted text-pretty">
            {signedIn
              ? 'Pasted PGNs, Play Together results and their reviews sync with your account, so you can pick them up on another device.'
              : 'Without an account, games stay in this browser. Sign in to keep them with your account and open them on another device.'}
          </p>
        </div>
        <Pip state={signedIn ? 'cheer' : 'idle'} className="hidden h-20! w-20! sm:block" />
      </div>

      {/* Account / sync card */}
      <Card className="mt-6 overflow-hidden">
        {status === 'loading' ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-72" />
          </div>
        ) : signedIn ? (
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="flex size-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <UserRound className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">Signed in as {displayName}</p>
                  <p className="truncate text-xs text-muted">{session?.user?.email ?? 'Account library'}</p>
                </div>
              </div>
              <div className="mt-4">
                <AccountSyncStatus />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                <Cloud className="size-5" aria-hidden />
              </span>
              <div>
                <h2 className="text-base font-semibold text-text">Save your games to an account</h2>
                <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
                  Signing in is optional. It syncs your library, analyses and Passbook across devices while keeping every
                  local-first feature available without it.
                </p>
              </div>
            </div>
            <Link href="/login?callbackUrl=%2Faccount" data-testid="account-signin" className="shrink-0">
              <Button variant="primary">
                <LogIn className="size-4" aria-hidden />
                Sign in to sync
              </Button>
            </Link>
          </div>
        )}
      </Card>

      {loadError ? (
        <Alert
          tone="danger"
          className="mt-4"
          title="Could not load saved games"
          action={
            <Button size="sm" variant="outline" onClick={() => void load()}>
              <RefreshCw className="size-3.5" aria-hidden />
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      ) : null}

      {/* Game list */}
      <div className="mt-7 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{signedIn ? 'All saved games' : 'On this device'}</h2>
          <p className="mt-0.5 text-xs text-muted" aria-live="polite">
            {loading
              ? 'Reading your library…'
              : `${totalGames} ${totalGames === 1 ? 'game' : 'games'} · open any game to review or analyse it`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/import">
            <Button variant="secondary" size="sm">
              <ClipboardPaste className="size-3.5" aria-hidden />
              Paste a PGN
            </Button>
          </Link>
          {activeUsername ? (
            <Link href={`/u/${encodeURIComponent(activeUsername)}`}>
              <Button variant="ghost" size="sm">
                Chess.com games
                <ArrowRight className="size-3.5" aria-hidden />
              </Button>
            </Link>
          ) : null}
        </div>
      </div>

      {loading ? (
        <div className="mt-4 space-y-2.5" role="status" aria-label="Loading saved games">
          {[0, 1, 2].map((row) => (
            <div key={row} className="card flex items-center gap-4 p-4">
              <Skeleton className="size-10 rounded-xl" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="h-3 w-3/5" />
              </div>
              <Skeleton className="h-7 w-16 rounded-full" />
            </div>
          ))}
        </div>
      ) : games.length === 0 ? (
        <Card className="mt-4 flex flex-col items-center px-6 py-12 text-center">
          <Pip state="idle" className="h-24! w-24!" />
          <h2 className="mt-3 text-xl font-semibold">No saved games yet</h2>
          <p className="mt-1.5 max-w-md text-sm text-muted text-pretty">
            Paste a PGN or play a Play Together room and finish a game. {signedIn ? 'It will appear here and sync to your account.' : 'It will appear here in this browser.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href="/import">
              <Button variant="primary">
                <ClipboardPaste className="size-4" aria-hidden />
                Paste a PGN
              </Button>
            </Link>
            <Link href="/play">
              <Button variant="secondary">Play Together</Button>
            </Link>
          </div>
        </Card>
      ) : (
        <ul className="mt-4 space-y-2" aria-label="Saved games" data-testid="account-game-list">
          {games.map((game) => {
            const analysis = analyses.get(game.id);
            const reviewed = analysis?.status === 'complete';
            const opponent = game.userColor === 'w' ? game.black : game.white;
            const accentBar = game.result === 'win' ? 'bg-good' : game.result === 'loss' ? 'bg-danger' : 'bg-muted/60';
            return (
              <li key={game.id} data-testid="account-game">
                <Link
                  href={`/review/${encodeURIComponent(game.id)}`}
                  className="card group relative flex items-center gap-3 overflow-hidden p-3 pl-4 transition-[border-color,background-color] duration-150 hover:border-border-strong hover:bg-surface-2/60 sm:gap-4 sm:p-4 sm:pl-5"
                >
                  <span className={cn('absolute inset-y-0 left-0 w-1', accentBar)} aria-hidden />
                  <span
                    className={cn(
                      'inline-flex size-8 shrink-0 items-center justify-center rounded-lg border text-[11px] font-semibold',
                      game.userColor === 'w'
                        ? 'border-border-strong bg-[#ECEAE3] text-[#1D1F27]'
                        : 'border-border-strong bg-[#12141C] text-[#ECEAE3]',
                    )}
                    title={game.userColor === 'w' ? 'You played White' : 'You played Black'}
                  >
                    {game.userColor === 'w' ? 'W' : 'B'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="truncate font-medium text-text">vs {opponent.name || 'Opponent'}</span>
                      <span className="text-[11px] text-muted">{game.source === 'online' ? `${game.white.name} vs ${game.black.name}` : ''}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <CalendarDays className="size-3" aria-hidden />
                        {formatDate(game.endTime)}
                      </span>
                      <span className="max-w-[15rem] truncate" title={game.opening}>
                        {game.opening}
                      </span>
                      <span className="rounded border border-border px-1.5 py-px text-[10px] tracking-wide uppercase">
                        {SOURCE_LABELS[game.source]}
                      </span>
                    </div>
                  </div>
                  <div className="hidden shrink-0 items-center gap-2 md:flex">
                    {reviewed && analysis ? (
                      <Badge
                        tone={
                          analysis.accuracy[game.userColor] >= 80
                            ? 'good'
                            : analysis.accuracy[game.userColor] >= 60
                              ? 'accent'
                              : 'warning'
                        }
                      >
                        <Star className="size-3" aria-hidden />
                        {analysis.accuracy[game.userColor].toFixed(1)}%
                      </Badge>
                    ) : (
                      <Badge tone="muted">Not reviewed</Badge>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge tone={RESULT_TONES[game.result]} pixel>
                      {RESULT_LABELS[game.result]}
                    </Badge>
                    <ChevronRight className="size-4 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-text" aria-hidden />
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
