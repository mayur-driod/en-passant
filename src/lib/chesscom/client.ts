import { CHESSCOM } from '@/lib/config';
import { parseOrThrow, profileSchema, statsSchema, archivesSchema, monthSchema, type RawProfile, type RawStats, type RawGame } from './schemas';
import { parseRetryAfter, retryOnRateLimit } from './retry';

export type ChesscomErrorKind = 'notFound' | 'rateLimited' | 'network' | 'offline' | 'badResponse';

export class ChesscomError extends Error {
  kind: ChesscomErrorKind;
  status?: number;
  retryAfterMs?: number;
  constructor(kind: ChesscomErrorKind, message: string, options: { status?: number; retryAfterMs?: number } = {}) {
    super(message);
    this.name = 'ChesscomError';
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export interface RequestOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onRetry?: (delayMs: number, attempt: number) => void;
  retryDelaysMs?: readonly number[];
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function basePath(username: string): string {
  return `player/${encodeURIComponent(username)}`;
}

/**
 * Request a Chess.com API path through our same-origin proxy.
 * 429 responses wait 2s, 4s, 8s before the final error is shown.
 */
export async function requestChesscomJson<T>(
  path: string,
  parser: (data: unknown) => T,
  options: RequestOptions = {},
): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch;

  return retryOnRateLimit(
    async () => {
      let response: Response;
      try {
        response = await fetchImpl(`/api/chesscom/${path}`, {
          headers: { Accept: 'application/json' },
          signal: options.signal,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          throw new ChesscomError('offline', 'You are offline.');
        }
        throw new ChesscomError('network', "Couldn't reach Chess.com. Check your connection and try again.");
      }

      if (response.status === 404) {
        throw new ChesscomError('notFound', 'No Chess.com player by that name.', { status: 404 });
      }
      if (response.status === 429) {
        const retryAfterMs = parseRetryAfter(response.headers.get('Retry-After'));
        throw new ChesscomError('rateLimited', 'Chess.com is busy right now.', {
          status: 429,
          retryAfterMs,
        });
      }
      if (!response.ok) {
        throw new ChesscomError('network', `Chess.com returned an error (${response.status}).`, {
          status: response.status,
        });
      }
      let json: unknown;
      try {
        json = await response.json();
      } catch {
        throw new ChesscomError('badResponse', 'Chess.com returned an unexpected response.');
      }
      return parser(json);
    },
    (error) => error instanceof ChesscomError && error.kind === 'rateLimited',
    {
      signal: options.signal,
      onRetry: (delayMs, attempt) => options.onRetry?.(delayMs, attempt),
      ...(options.retryDelaysMs ? { delaysMs: options.retryDelaysMs } : {}),
      ...(options.sleepImpl ? { sleepImpl: options.sleepImpl } : {}),
    },
  );
}

export async function fetchProfile(username: string, options?: RequestOptions): Promise<RawProfile> {
  return requestChesscomJson(basePath(username), (data) => parseOrThrow(profileSchema, data, 'profile'), options);
}

export async function fetchStats(username: string, options?: RequestOptions): Promise<RawStats> {
  return requestChesscomJson(`${basePath(username)}/stats`, (data) => parseOrThrow(statsSchema, data, 'stats'), options);
}

export async function fetchArchives(username: string, options?: RequestOptions): Promise<string[]> {
  const data = await requestChesscomJson(
    `${basePath(username)}/games/archives`,
    (raw) => parseOrThrow(archivesSchema, raw, 'archives'),
    options,
  );
  return data.archives.filter((url) => isValidArchiveUrl(url, username));
}

export function archivePath(url: string): string {
  return url.replace(/^https?:\/\/api\.chess\.com\/pub\//, '');
}

export function parseArchiveUrl(url: string): { year: number; month: number } | null {
  const match = /\/games\/(\d{4})\/(\d{1,2})\/?$/.exec(url);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || month < 1 || month > 12) return null;
  return { year, month };
}

/** Archives returned by Chess.com must belong to this player and be a YYYY/MM month URL. */
export function isValidArchiveUrl(url: string, username: string): boolean {
  const match = /^https?:\/\/api\.chess\.com\/pub\/player\/([A-Za-z0-9_-]{1,30})\/games\/(\d{4})\/(\d{2})\/?$/.exec(url);
  if (!match) return false;
  if (match[1].toLowerCase() !== username.toLowerCase()) return false;
  const month = Number(match[3]);
  return month >= 1 && month <= 12;
}

export async function fetchMonth(username: string, year: number, month: number, options?: RequestOptions): Promise<RawGame[]> {
  const path = `${basePath(username)}/games/${String(year).padStart(4, '0')}/${String(month).padStart(2, '0')}`;
  const data = await requestChesscomJson(path, (raw) => parseOrThrow(monthSchema, raw, 'game'), options);
  return data.games;
}

/** Latest archive URL from the list (URLs are sorted oldest → newest). */
export function newestArchive(archives: string[]): string | null {
  return archives.length > 0 ? archives[archives.length - 1] : null;
}

export { CHESSCOM };
