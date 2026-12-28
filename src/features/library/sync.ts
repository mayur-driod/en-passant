import { CHESSCOM } from '@/lib/config';
import { repos } from '@/lib/db';
import { ChesscomError, archivePath, fetchArchives, fetchProfile, fetchStats, parseArchiveUrl, isValidArchiveUrl, type RequestOptions } from '@/lib/chesscom/client';
import { mapMonthGames } from '@/lib/chesscom/map';
import { monthSchema, parseOrThrow, ratingsFromStats } from '@/lib/chesscom/schemas';
import { sleep } from '@/lib/chesscom/retry';
import type { ArchiveRecord, ProfileRecord, StoredGame } from '@/lib/types';

export interface ArchiveMeta {
  url: string;
  year: number;
  month: number;
}

export interface Overview {
  profile: ProfileRecord;
  archives: ArchiveMeta[];
  /** True when the network failed and we fell back to what was cached in this browser. */
  savedCopy: boolean;
}

export function sortArchivesNewestFirst(urls: string[]): ArchiveMeta[] {
  return urls
    .map((url) => ({ url, parsed: parseArchiveUrl(url) }))
    .filter((entry): entry is { url: string; parsed: { year: number; month: number } } => entry.parsed !== null)
    .map((entry) => ({ url: entry.url, year: entry.parsed.year, month: entry.parsed.month }))
    .sort((a, b) => b.year - a.year || b.month - a.month);
}

export function monthLabel(year: number, month: number): string {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Fetch profile, ratings and archive list. Throws ChesscomError('notFound') for unknown players. */
export async function fetchOverview(username: string, options: RequestOptions = {}): Promise<Overview> {
  const userKey = username.toLowerCase();
  const profile = await fetchProfile(username, options);
  let ratings: ProfileRecord['ratings'];
  try {
    const stats = await fetchStats(username, options);
    ratings = ratingsFromStats(stats);
  } catch (error) {
    if (error instanceof ChesscomError && error.kind === 'notFound') throw error;
    ratings = undefined;
  }
  const rawArchives = await fetchArchives(username, options);
  const archives = sortArchivesNewestFirst(rawArchives.filter((url) => isValidArchiveUrl(url, username)));
  const record: ProfileRecord = {
    userKey,
    username: profile.username,
    displayName: profile.name,
    avatar: profile.avatar,
    url: profile.url,
    ratings,
    fetchedAt: Date.now(),
  };
  await repos.putProfile(record);
  return { profile: record, archives, savedCopy: false };
}

/** Overview from what is already stored in IndexedDB. */
export async function cachedOverview(username: string): Promise<{ profile: ProfileRecord | null; archives: ArchiveMeta[] }> {
  const userKey = username.toLowerCase();
  const [profile, games] = await Promise.all([repos.getProfile(userKey), repos.getUserGames(userKey)]);
  // Rebuild archive list from cached month records where possible.
  const archiveRecords = await repos.db.archives.toArray();
  const archives: ArchiveMeta[] = [];
  for (const record of archiveRecords) {
    if (!isValidArchiveUrl(record.url, username)) continue;
    archives.push({ url: record.url, year: record.year, month: record.month });
  }
  // Fall back to the months present in game records when no archive rows exist yet.
  if (archives.length === 0 && games.some((game) => game.source === 'chesscom')) {
    for (const game of games) {
      if (game.source !== 'chesscom') continue;
      const d = new Date(game.endTime * 1000);
      const year = d.getUTCFullYear();
      const month = d.getUTCMonth() + 1;
      const url = `${CHESSCOM.baseUrl}/player/${encodeURIComponent(username)}/games/${year}/${String(month).padStart(2, '0')}`;
      if (!archives.some((entry) => entry.url === url)) archives.push({ url, year, month });
    }
  }
  archives.sort((a, b) => b.year - a.year || b.month - a.month);
  return { profile, archives };
}

export interface MonthLoadResult {
  record: ArchiveRecord;
  /** Where the games came from. */
  source: 'network' | 'cache' | 'not-modified' | 'saved-copy';
  skipped: number;
}

async function fetchMonthResponse(
  path: string,
  cached: ArchiveRecord | null,
  options: RequestOptions,
): Promise<{ response: Response; fromNetwork: boolean }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const delays = options.retryDelaysMs ?? CHESSCOM.retryDelaysMs;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cached?.etag) headers['If-None-Match'] = cached.etag;
  if (cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified;

  let attempt = 0;
  for (;;) {
    let response: Response;
    try {
      response = await fetchImpl(`/api/chesscom/${path}`, { headers, signal: options.signal });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      return { response: new Response(null, { status: 0 }), fromNetwork: false };
    }
    if (response.status === 429 && attempt < delays.length) {
      const delay = delays[attempt];
      attempt += 1;
      options.onRetry?.(delay, attempt);
      try {
        await (options.sleepImpl ?? sleep)(delay, options.signal);
      } catch {
        throw new DOMException('Aborted', 'AbortError');
      }
      continue;
    }
    return { response, fromNetwork: true };
  }
}

/**
 * Load one month of games, one request at a time. Uses ETag / Last-Modified
 * conditional requests; on network failure or 429 exhaustion returns the
 * cached copy when one exists (flagged so the UI can show "saved copy").
 */
export async function loadMonthGames(
  username: string,
  url: string,
  options: RequestOptions = {},
): Promise<MonthLoadResult> {
  const userKey = username.toLowerCase();
  const parsed = parseArchiveUrl(url);
  if (!parsed) throw new ChesscomError('badResponse', 'That archive link is not a month.');
  const cached = await repos.getArchive(url);
  const { response, fromNetwork } = await fetchMonthResponse(archivePath(url), cached, options);

  if (!fromNetwork) {
    if (cached) return { record: cached, source: 'saved-copy', skipped: cached.skipped };
    throw new ChesscomError('network', "Couldn't reach Chess.com. Check your connection and try again.");
  }
  if (response.status === 304 && cached) {
    return { record: cached, source: 'not-modified', skipped: cached.skipped };
  }
  if (response.status === 404) {
    if (cached) return { record: cached, source: 'saved-copy', skipped: cached.skipped };
    throw new ChesscomError('notFound', 'No Chess.com player by that name.', { status: 404 });
  }
  if (response.status === 429) {
    if (cached) return { record: cached, source: 'saved-copy', skipped: cached.skipped };
    throw new ChesscomError('rateLimited', 'Chess.com is busy right now.', { status: 429 });
  }
  if (!response.ok) {
    if (cached) return { record: cached, source: 'saved-copy', skipped: cached.skipped };
    throw new ChesscomError('network', `Chess.com returned an error (${response.status}).`, { status: response.status });
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    if (cached) return { record: cached, source: 'saved-copy', skipped: cached.skipped };
    throw new ChesscomError('badResponse', 'Chess.com returned an unexpected response.');
  }

  let rawGames;
  try {
    rawGames = parseOrThrow(monthSchema, json, 'game').games;
  } catch {
    if (cached) return { record: cached, source: 'saved-copy', skipped: cached.skipped };
    throw new ChesscomError('badResponse', 'Chess.com returned an unexpected response.');
  }
  const mapped = mapMonthGames(rawGames, userKey);
  const record: ArchiveRecord = {
    url,
    etag: response.headers.get('etag') ?? undefined,
    lastModified: response.headers.get('last-modified') ?? undefined,
    fetchedAt: Date.now(),
    games: mapped.games,
    skipped: mapped.skipped,
    year: parsed.year,
    month: parsed.month,
  };
  await repos.putArchive(record);
  await repos.putGames(mapped.games);
  return { record, source: 'network', skipped: mapped.skipped };
}

/** Games for a user, newest first, straight from IndexedDB (including the sample key). */
export async function cachedGamesFor(userKey: string): Promise<StoredGame[]> {
  return repos.getUserGames(userKey);
}
