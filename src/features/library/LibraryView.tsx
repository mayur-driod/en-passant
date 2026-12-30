'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Filter,
  LineChart,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react';
import { Pip } from '@/components/pip/Pip';
import { Alert, Badge, Button, Card, Input, Select, Skeleton, type BadgeTone } from '@/components/ui/primitives';
import { cn } from '@/components/ui/cn';
import { usernameSchema } from '@/lib/chesscom/schemas';
import { ChesscomError, isValidArchiveUrl } from '@/lib/chesscom/client';
import { repos } from '@/lib/db';
import { analysisVersionFor } from '@/lib/config';
import type { Analysis, ArchiveRecord, GameResult, ProfileRecord, StoredGame, TimeClass } from '@/lib/types';
import { useSettingsStore } from '@/store/settings';
import { useUserStore } from '@/store/user';
import {
  cachedGamesFor,
  cachedOverview,
  fetchOverview,
  loadMonthGames,
  monthLabel,
  type ArchiveMeta,
} from './sync';

type LoadStage = 'loading' | 'ready' | 'error';

interface LoadError {
  kind: 'notFound' | 'rateLimited' | 'network' | 'offline' | 'badResponse' | 'unexpected';
  message: string;
}

interface Filters {
  result: string;
  color: string;
  timeClass: string;
  opening: string;
  date: string;
  status: string;
}

const EMPTY_FILTERS: Filters = { result: '', color: '', timeClass: '', opening: '', date: '', status: '' };
const FILTER_KEYS: (keyof Filters)[] = ['result', 'color', 'timeClass', 'opening', 'date', 'status'];

const RESULT_LABELS: Record<GameResult, string> = { win: 'Win', loss: 'Loss', draw: 'Draw' };
const RESULT_TONES: Record<GameResult, BadgeTone> = { win: 'good', loss: 'danger', draw: 'neutral' };
const TIME_LABELS: Record<TimeClass, string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  daily: 'Daily',
  unknown: 'Other',
};

function formatDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  return d.toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatRelative(unixSeconds: number): string {
  const diff = Date.now() - unixSeconds * 1000;
  const day = 86_400_000;
  if (diff < day) return 'Today';
  if (diff < 2 * day) return 'Yesterday';
  return formatDate(unixSeconds);
}

function errorFromUnknown(error: unknown): LoadError {
  if (error instanceof ChesscomError) {
    return { kind: error.kind, message: error.message };
  }
  return { kind: 'unexpected', message: 'Something went wrong while loading your games.' };
}

function readingFilters(params: URLSearchParams): Filters {
  return {
    result: params.get('result') ?? '',
    color: params.get('color') ?? '',
    timeClass: params.get('timeClass') ?? '',
    opening: params.get('opening') ?? '',
    date: params.get('date') ?? '',
    status: params.get('status') ?? '',
  };
}

export function LibraryView({ username: rawUsername }: { username: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const setUser = useUserStore((state) => state.setUser);
  const depth = useSettingsStore((state) => state.settings.depth);
  const parsedUsername = usernameSchema.safeParse(rawUsername);
  const username = parsedUsername.success ? parsedUsername.data : '';
  const userKey = username.toLowerCase();

  const [stage, setStage] = useState<LoadStage>('loading');
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [archives, setArchives] = useState<ArchiveMeta[]>([]);
  const [games, setGames] = useState<StoredGame[]>([]);
  const [analyses, setAnalyses] = useState<Map<string, Analysis>>(new Map());
  const [loadedUrls, setLoadedUrls] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState(0);
  const [savedCopy, setSavedCopy] = useState(false);
  const [error, setError] = useState<LoadError | null>(null);
  const [rateLimitWait, setRateLimitWait] = useState<{ attempt: number; delayMs: number } | null>(null);
  const [monthBusy, setMonthBusy] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const runRef = useRef(0);
  const monthBusyRef = useRef(false);
  const loadedRef = useRef<Set<string>>(new Set());

  const urlFilters = useMemo(() => readingFilters(new URLSearchParams(searchParams?.toString() ?? '')), [searchParams]);
  const [filters, setFilters] = useState<Filters>(() => readingFilters(new URLSearchParams(searchParams?.toString() ?? '')));
  const pendingQueryRef = useRef<string | null>(null);

  // Keep the URL and the controls in sync for back/forward navigation and shared links.
  useEffect(() => {
    setFilters(urlFilters);
  }, [urlFilters]);

  // Filters are kept locally so two quick changes compose into one query instead of
  // clobbering each other while the router is still catching up.
  const updateFilters = useCallback((patch: Partial<Filters>) => {
    setFilters((previous) => {
      const next = { ...previous, ...patch };
      const params = new URLSearchParams();
      for (const key of FILTER_KEYS) {
        if (next[key]) params.set(key, next[key]);
      }
      pendingQueryRef.current = params.toString();
      return next;
    });
  }, []);

  useEffect(() => {
    const query = pendingQueryRef.current;
    if (query === null) return;
    pendingQueryRef.current = null;
    router.replace(query ? `?${query}` : '?', { scroll: false });
  }, [filters, router]);

  const refreshAnalyses = useCallback(async (list: StoredGame[]) => {
    if (list.length === 0) {
      setAnalyses(new Map());
      return;
    }
    try {
      const map = await repos.getAnalysesForGames(list.map((game) => game.id));
      setAnalyses(map);
    } catch {
      // Review status is a nice-to-have; never block the library on it.
    }
  }, []);

  const mergeGames = useCallback((incoming: StoredGame[], existing: StoredGame[]) => {
    const map = new Map(existing.map((game) => [game.id, game]));
    for (const game of incoming) map.set(game.id, game);
    return [...map.values()].sort((a, b) => b.endTime - a.endTime || a.id.localeCompare(b.id));
  }, []);

  const loadOneMonth = useCallback(
    async (meta: ArchiveMeta, runId: number) => {
      if (monthBusyRef.current) return;
      monthBusyRef.current = true;
      setMonthBusy(meta.url);
      try {
        const result = await loadMonthGames(username, meta.url, {
          onRetry: (delayMs, attempt) => {
            if (runRef.current === runId) setRateLimitWait({ attempt, delayMs });
          },
        });
        if (runRef.current !== runId) return;
        setRateLimitWait(null);
        loadedRef.current.add(meta.url);
        setLoadedUrls(new Set(loadedRef.current));
        setSkipped((value) => value + result.skipped);
        if (result.source === 'saved-copy') setSavedCopy(true);
        setGames((current) => mergeGames(result.record.games, current));
        return result.record;
      } catch (err) {
        if (runRef.current !== runId) return;
        setRateLimitWait(null);
        throw err;
      } finally {
        monthBusyRef.current = false;
        if (runRef.current === runId) setMonthBusy(null);
      }
    },
    [mergeGames, username],
  );

  // Main load: cached first, then profile + newest month.
  useEffect(() => {
    if (!username) {
      setStage('error');
      setError({ kind: 'unexpected', message: 'That username does not look valid.' });
      return;
    }
    const runId = runRef.current + 1;
    runRef.current = runId;
    monthBusyRef.current = false;
    loadedRef.current = new Set();
    setUser(username);
    setStage('loading');
    setError(null);
    setRateLimitWait(null);
    setSavedCopy(false);
    setSkipped(0);
    setLoadedUrls(new Set());
    setProfile(null);
    setArchives([]);
    setGames([]);
    setAnalyses(new Map());

    let cancelled = false;
    (async () => {
      // 1. Cached data paints immediately on repeat visits.
      try {
        const [cached, cachedGames] = await Promise.all([cachedOverview(username), cachedGamesFor(userKey)]);
        if (runRef.current !== runId) return;
        if (cached.profile) setProfile(cached.profile);
        if (cachedGames.length > 0) {
          const chessGames = cachedGames.filter((game) => game.source === 'chesscom');
          setGames(chessGames);
          void refreshAnalyses(chessGames);
        }
        const archiveRows = (await repos.db.archives.toArray()).filter((row) => isValidArchiveUrl(row.url, username));
        if (runRef.current !== runId) return;
        for (const row of archiveRows) loadedRef.current.add(row.url);
        if (archiveRows.length > 0) {
          setLoadedUrls(new Set(loadedRef.current));
          setSkipped(archiveRows.reduce((sum, row: ArchiveRecord) => sum + row.skipped, 0));
        }
        if (cached.archives.length > 0) {
          setArchives((current) => (current.length > 0 ? current : cached.archives));
          if (cachedGames.length > 0) setStage('ready');
        }
      } catch {
        // Ignore IndexedDB read errors and continue with the network.
      }

      // 2. Network overview.
      let overview;
      try {
        overview = await fetchOverview(username, {
          onRetry: (delayMs, attempt) => {
            if (runRef.current === runId) setRateLimitWait({ attempt, delayMs });
          },
        });
      } catch (err) {
        if (runRef.current !== runId || cancelled) return;
        setRateLimitWait(null);
        const loadError = errorFromUnknown(err);
        setError(loadError);
        // Keep cached games visible with a "saved copy" note.
        let hasCached = false;
        try {
          const cached = await cachedGamesFor(userKey);
          hasCached = cached.some((game) => game.source === 'chesscom');
        } catch {
          hasCached = false;
        }
        if (runRef.current !== runId) return;
        if (hasCached) {
          setSavedCopy(true);
          setStage('ready');
        } else {
          setStage('error');
        }
        return;
      }
      if (runRef.current !== runId) return;
      setRateLimitWait(null);
      setProfile(overview.profile);
      setArchives(overview.archives);
      if (overview.archives.length === 0) {
        setStage('ready');
        return;
      }
      // 3. Newest month first, one request at a time.
      try {
        await loadOneMonth(overview.archives[0], runId);
      } catch (err) {
        if (runRef.current !== runId) return;
        setError(errorFromUnknown(err));
        // Show cached games if the month fetch failed but cache exists.
        try {
          const cached = await cachedGamesFor(userKey);
          if (runRef.current === runId && cached.some((game) => game.source === 'chesscom')) setSavedCopy(true);
        } catch {
          // ignore
        }
      }
      if (runRef.current === runId) {
        setLoadedUrls(new Set(loadedRef.current));
        setStage('ready');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [username, userKey, reloadTick, loadOneMonth, refreshAnalyses, setUser]);

  // Pick up games or analyses that arrived from account sync (e.g. another device).
  useEffect(() => {
    const onLibraryChanged = () => {
      if (!userKey) return;
      void (async () => {
        try {
          const cachedGames = await cachedGamesFor(userKey);
          const chessGames = cachedGames.filter((game) => game.source === 'chesscom');
          if (chessGames.length > 0) {
            setGames((current) => mergeGames(chessGames, current));
            void refreshAnalyses(chessGames);
          }
        } catch {
          // A sync refresh is best-effort; keep the current list.
        }
      })();
    };
    window.addEventListener('ep:library-changed', onLibraryChanged);
    return () => window.removeEventListener('ep:library-changed', onLibraryChanged);
  }, [userKey, mergeGames, refreshAnalyses]);

  // Refresh review status whenever the game list or depth changes.
  useEffect(() => {
    if (games.length === 0) return;
    let active = true;
    (async () => {
      try {
        const map = await repos.getAnalysesForGames(games.map((game) => game.id));
        if (active) setAnalyses(map);
      } catch {
        // ignore
      }
    })();
    return () => {
      active = false;
    };
  }, [games, reloadTick]);

  const nextArchive = useMemo(() => archives.find((meta) => !loadedUrls.has(meta.url)) ?? null, [archives, loadedUrls]);
  const allLoaded = archives.length > 0 && nextArchive === null;

  async function handleLoadOlder() {
    if (!nextArchive) return;
    const runId = runRef.current;
    setError(null);
    try {
      await loadOneMonth(nextArchive, runId);
    } catch (err) {
      if (runRef.current === runId) setError(errorFromUnknown(err));
    }
  }

  const openingOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const game of games) counts.set(game.opening, (counts.get(game.opening) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [games]);

  const [now] = useState<number>(() => Date.now());

  const filteredGames = useMemo(() => {
    const dateLimits: Record<string, number> = {
      '7': 7 * 86_400_000,
      '30': 30 * 86_400_000,
      '90': 90 * 86_400_000,
      '365': 365 * 86_400_000,
    };
    const limit = filters.date ? dateLimits[filters.date] : undefined;
    return games.filter((game) => {
      if (filters.result && game.result !== filters.result) return false;
      if (filters.color && game.userColor !== filters.color) return false;
      if (filters.timeClass && game.timeClass !== filters.timeClass) return false;
      if (filters.opening && game.opening !== filters.opening) return false;
      if (limit && now - game.endTime * 1000 > limit) return false;
      if (filters.status) {
        const analysis = analyses.get(game.id);
        const reviewed = analysis?.status === 'complete';
        if (filters.status === 'reviewed' && !reviewed) return false;
        if (filters.status === 'unreviewed' && reviewed) return false;
      }
      return true;
    });
  }, [games, filters, analyses, now]);

  const activeFilterCount = FILTER_KEYS.filter((key) => filters[key]).length;
  const version = analysisVersionFor(depth);

  if (!parsedUsername.success) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16">
        <Card className="p-6 text-center">
          <Pip state="wince" className="mx-auto h-20! w-20!" />
          <h1 className="mt-3 text-2xl font-semibold">That username doesn&apos;t look right</h1>
          <p className="mt-2 text-sm text-muted">
            Chess.com usernames are 1&ndash;30 letters, numbers, hyphens or underscores.
          </p>
          <Link href="/" className="mt-5 inline-block">
            <Button variant="primary">Try another username</Button>
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Player header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3.5">
          {profile?.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={profile.avatar}
              alt=""
              className="size-12 shrink-0 rounded-full border border-border bg-surface-2 object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <span className="font-pixel inline-flex size-12 shrink-0 items-center justify-center rounded-full border border-border bg-surface-2 text-xl text-accent">
              {username.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-semibold sm:text-3xl">{profile?.username ?? username}</h1>
              {profile ? <Badge tone="muted">Chess.com</Badge> : null}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
              {profile?.ratings
                ? (['bullet', 'blitz', 'rapid', 'daily'] as const)
                    .filter((key) => profile.ratings?.[key] !== undefined)
                    .map((key) => (
                      <span key={key} className="font-mono text-xs">
                        <span className="text-muted capitalize">{key}</span>{' '}
                        <span className="text-text">{profile.ratings?.[key]}</span>
                      </span>
                    ))
                : null}
              <span>
                {games.length} {games.length === 1 ? 'game' : 'games'} loaded
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setReloadTick((tick) => tick + 1)} loading={stage === 'loading'}>
            <RefreshCw className="size-4" aria-hidden />
            Refresh
          </Button>
          <Link href="/import">
            <Button variant="secondary" size="sm">
              <ClipboardPaste className="size-4" aria-hidden />
              Paste PGN
            </Button>
          </Link>
          <Link href={`/u/${encodeURIComponent(username)}/insights`}>
            <Button variant="secondary" size="sm">
              <LineChart className="size-4" aria-hidden />
              Insights
            </Button>
          </Link>
        </div>
      </div>

      {/* Banners */}
      <div className="mt-5 space-y-3">
        {savedCopy ? (
          <Alert tone="warning" title="Saved copy" action={<Button size="sm" variant="outline" onClick={() => setReloadTick((t) => t + 1)}>Try again</Button>}>
            Chess.com couldn&apos;t be reached, so you&apos;re seeing games saved in this browser.
          </Alert>
        ) : null}
        {rateLimitWait ? (
          <Alert tone="warning" title="Chess.com is busy">
            Waiting {Math.round(rateLimitWait.delayMs / 1000)}s before retry {rateLimitWait.attempt} of 3&hellip;
          </Alert>
        ) : null}
        {error && stage === 'ready' ? (
          <Alert
            tone={error.kind === 'notFound' ? 'warning' : 'danger'}
            title={error.kind === 'notFound' ? 'Player not found' : 'Could not load games'}
            action={
              error.kind === 'notFound' ? (
                <Link href="/">
                  <Button size="sm" variant="outline">Change username</Button>
                </Link>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setReloadTick((t) => t + 1)}>
                  Retry
                </Button>
              )
            }
          >
            {error.kind === 'notFound'
              ? 'No Chess.com player by that name. You can still browse the saved copy below.'
              : error.message}
          </Alert>
        ) : null}
        {skipped > 0 ? (
          <p className="text-xs text-muted">
            {skipped} {skipped === 1 ? 'game was' : 'games were'} skipped (not standard chess or missing moves).
          </p>
        ) : null}
      </div>

      {/* Full-page error */}
      {stage === 'error' && error ? (
        <Card className="mt-6 flex flex-col items-center p-8 text-center">
          {error.kind === 'notFound' ? (
            <>
              <Pip state="thinking" className="h-24! w-24!" />
              <h2 className="mt-4 text-2xl font-semibold">No Chess.com player by that name.</h2>
              <p className="mt-2 max-w-md text-sm text-muted">
                Check the spelling of <span className="font-mono text-text">{username}</span>. Usernames are not
                your display name &mdash; use the handle from your profile URL.
              </p>
              <form
                className="mt-5 flex w-full max-w-sm gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const value = usernameSchema.safeParse(String(data.get('username') ?? ''));
                  if (value.success) router.push(`/u/${encodeURIComponent(value.data)}`);
                  else setError({ kind: 'notFound', message: 'Use 1–30 letters, numbers, hyphens or underscores.' });
                }}
              >
                <Input name="username" defaultValue={username} aria-label="Chess.com username" autoCapitalize="none" spellCheck={false} />
                <Button type="submit" variant="primary" className="shrink-0">Look up</Button>
              </form>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-sm">
                <Link href="/" className="text-muted underline-offset-2 hover:text-text hover:underline">Back to home</Link>
                <Link href="/import" className="text-accent underline-offset-2 hover:underline">Paste a PGN instead</Link>
              </div>
            </>
          ) : error.kind === 'rateLimited' ? (
            <>
              <Pip state="wince" className="h-24! w-24!" />
              <h2 className="mt-4 text-2xl font-semibold">Chess.com is busy right now.</h2>
              <p className="mt-2 max-w-md text-sm text-muted">
                We waited 2, 4 and 8 seconds and it was still rate limiting. Give it a minute, then try again.
              </p>
              <Button variant="primary" className="mt-5" onClick={() => setReloadTick((t) => t + 1)}>
                <RefreshCw className="size-4" aria-hidden />
                Retry
              </Button>
            </>
          ) : (
            <>
              <Pip state="wince" className="h-24! w-24!" />
              <h2 className="mt-4 text-2xl font-semibold">Couldn&apos;t load your games</h2>
              <p className="mt-2 max-w-md text-sm text-muted">{error.message}</p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <Button variant="primary" onClick={() => setReloadTick((t) => t + 1)}>
                  <RefreshCw className="size-4" aria-hidden />
                  Retry
                </Button>
                <Link href="/import">
                  <Button variant="secondary">Paste a PGN instead</Button>
                </Link>
              </div>
            </>
          )}
        </Card>
      ) : null}

      {stage !== 'error' ? (
        <>
          {/* Filters */}
          <div className="card mt-6 p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Filter className="size-4 text-accent" aria-hidden />
                Filters
                {activeFilterCount > 0 ? <Badge tone="accent">{activeFilterCount} active</Badge> : null}
              </div>
              {activeFilterCount > 0 ? (
                <Button variant="ghost" size="sm" onClick={() => updateFilters(EMPTY_FILTERS)}>
                  <X className="size-3.5" aria-hidden />
                  Clear filters
                </Button>
              ) : null}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium tracking-wide text-muted uppercase">Result</span>
                <Select value={filters.result} onChange={(event) => updateFilters({ result: event.target.value })} aria-label="Filter by result">
                  <option value="">All results</option>
                  <option value="win">Win</option>
                  <option value="draw">Draw</option>
                  <option value="loss">Loss</option>
                </Select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium tracking-wide text-muted uppercase">Colour</span>
                <Select value={filters.color} onChange={(event) => updateFilters({ color: event.target.value })} aria-label="Filter by colour">
                  <option value="">Both colours</option>
                  <option value="w">White</option>
                  <option value="b">Black</option>
                </Select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium tracking-wide text-muted uppercase">Time class</span>
                <Select value={filters.timeClass} onChange={(event) => updateFilters({ timeClass: event.target.value })} aria-label="Filter by time class">
                  <option value="">All time controls</option>
                  <option value="bullet">Bullet</option>
                  <option value="blitz">Blitz</option>
                  <option value="rapid">Rapid</option>
                  <option value="daily">Daily</option>
                  <option value="unknown">Other</option>
                </Select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium tracking-wide text-muted uppercase">Opening</span>
                <Select value={filters.opening} onChange={(event) => updateFilters({ opening: event.target.value })} aria-label="Filter by opening">
                  <option value="">All openings</option>
                  {openingOptions.map(([opening, count]) => (
                    <option key={opening} value={opening}>
                      {opening} ({count})
                    </option>
                  ))}
                </Select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium tracking-wide text-muted uppercase">Date</span>
                <Select value={filters.date} onChange={(event) => updateFilters({ date: event.target.value })} aria-label="Filter by date">
                  <option value="">Any time</option>
                  <option value="7">Last 7 days</option>
                  <option value="30">Last 30 days</option>
                  <option value="90">Last 90 days</option>
                  <option value="365">Last year</option>
                </Select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium tracking-wide text-muted uppercase">Review status</span>
                <Select value={filters.status} onChange={(event) => updateFilters({ status: event.target.value })} aria-label="Filter by review status">
                  <option value="">Any status</option>
                  <option value="reviewed">Reviewed</option>
                  <option value="unreviewed">Not reviewed</option>
                </Select>
              </label>
            </div>
          </div>

          {/* Loading skeleton */}
          {stage === 'loading' && games.length === 0 ? (
            <div className="mt-5 space-y-2.5" aria-label="Loading games" role="status">
              {[0, 1, 2, 3, 4].map((row) => (
                <div key={row} className="card flex items-center gap-4 p-4">
                  <Skeleton className="size-10 rounded-xl" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-3.5 w-2/5" />
                    <Skeleton className="h-3 w-3/5" />
                  </div>
                  <Skeleton className="h-7 w-16 rounded-full" />
                  <Skeleton className="hidden h-9 w-20 sm:block" />
                </div>
              ))}
              <p className="pt-2 text-center text-xs text-muted">Fetching your newest month from Chess.com&hellip;</p>
            </div>
          ) : null}

          {/* Empty states */}
          {stage === 'ready' && games.length === 0 ? (
            <Card className="mt-5 flex flex-col items-center px-6 py-12 text-center">
              <Pip state="idle" className="h-28! w-28!" />
              <h2 className="mt-4 text-2xl font-semibold">No standard games here yet</h2>
              <p className="mt-2 max-w-md text-sm text-muted text-pretty">
                {archives.length === 0
                  ? `${username} has no Chess.com games on record. If you just played, paste the PGN instead — it works for any site.`
                  : 'No standard chess games were found for this player yet. Games from today can take a little while to appear on Chess.com.'}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <Link href="/import">
                  <Button variant="primary">
                    <ClipboardPaste className="size-4" aria-hidden />
                    Paste a PGN
                  </Button>
                </Link>
                <Link href="/review/sample-legal-mate">
                  <Button variant="secondary">Try a sample game</Button>
                </Link>
              </div>
            </Card>
          ) : null}

          {/* Game list */}
          {games.length > 0 ? (
            <>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted" aria-live="polite">
                  Showing <span className="font-medium text-text">{filteredGames.length}</span> of {games.length}{' '}
                  loaded {games.length === 1 ? 'game' : 'games'}
                </p>
                <div className="flex items-center gap-2 text-xs text-muted">
                  <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-[#ECEAE3] ring-1 ring-border-strong" aria-hidden /> White</span>
                  <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-[#12141C] ring-1 ring-border-strong" aria-hidden /> Black</span>
                </div>
              </div>

              {filteredGames.length === 0 ? (
                <Card className="mt-3 flex flex-col items-center px-6 py-10 text-center">
                  <Search className="size-6 text-muted" aria-hidden />
                  <h2 className="mt-3 text-lg font-semibold">No games match these filters</h2>
                  <p className="mt-1 text-sm text-muted">Try clearing a filter or loading an older month.</p>
                  <Button variant="secondary" size="sm" className="mt-4" onClick={() => updateFilters(EMPTY_FILTERS)}>
                    Clear filters
                  </Button>
                </Card>
              ) : (
                <ul className="mt-3 space-y-2" aria-label="Games">
                  {filteredGames.map((game) => {
                    const analysis = analyses.get(game.id);
                    const reviewed = analysis?.status === 'complete';
                    const outOfDate = reviewed && analysis?.version !== version;
                    const opponent = game.userColor === 'w' ? game.black : game.white;
                    const accentBar = game.result === 'win' ? 'bg-good' : game.result === 'loss' ? 'bg-danger' : 'bg-muted/60';
                    return (
                      <li key={game.id}>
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
                              <span className="truncate font-medium text-text">
                                vs {opponent.name || 'Opponent'}
                              </span>
                              {opponent.rating ? (
                                <span className="font-mono text-xs text-muted">({opponent.rating})</span>
                              ) : null}
                              <span className="font-mono text-xs text-muted sm:hidden">{formatRelative(game.endTime)}</span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted">
                              <span className="hidden items-center gap-1 font-mono sm:inline-flex">
                                <CalendarDays className="size-3" aria-hidden />
                                {formatRelative(game.endTime)}
                              </span>
                              <span className="truncate max-w-[16rem] sm:max-w-[22rem]" title={game.opening}>
                                {game.opening}
                              </span>
                              <span className="rounded border border-border px-1.5 py-px text-[10px] tracking-wide uppercase">
                                {TIME_LABELS[game.timeClass]}
                              </span>
                            </div>
                          </div>
                          <div className="hidden shrink-0 items-center gap-2 md:flex">
                            {reviewed && analysis ? (
                              <Badge tone={analysis.accuracy[game.userColor] >= 80 ? 'good' : analysis.accuracy[game.userColor] >= 60 ? 'accent' : 'warning'}>
                                <Star className="size-3" aria-hidden />
                                {analysis.accuracy[game.userColor].toFixed(1)}% · {analysis.keyMoments.length} key
                                {outOfDate ? ' · refresh' : ''}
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

              {/* Older months */}
              <div className="mt-6 flex flex-col items-center gap-2">
                {nextArchive ? (
                  <>
                    <Button variant="secondary" onClick={handleLoadOlder} loading={monthBusy === nextArchive.url} disabled={monthBusy !== null}>
                      <ChevronDown className="size-4" aria-hidden />
                      Load older &mdash; {monthLabel(nextArchive.year, nextArchive.month)}
                    </Button>
                    <p className="text-xs text-muted">
                      {loadedUrls.size} of {archives.length} months loaded. One request at a time keeps Chess.com happy.
                    </p>
                  </>
                ) : allLoaded ? (
                  <p className="inline-flex items-center gap-1.5 text-xs text-muted">
                    <AlertTriangle className="size-3.5" aria-hidden />
                    All {archives.length} {archives.length === 1 ? 'month' : 'months'} loaded
                  </p>
                ) : monthBusy ? (
                  <p className="text-xs text-muted">Loading {monthLabel(archives.find((a) => a.url === monthBusy)?.year ?? 2026, archives.find((a) => a.url === monthBusy)?.month ?? 1)}&hellip;</p>
                ) : null}
              </div>
            </>
          ) : null}

          {stage === 'loading' && games.length > 0 ? (
            <p className="mt-4 text-center text-xs text-muted" role="status">
              Checking Chess.com for newer games&hellip;
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
