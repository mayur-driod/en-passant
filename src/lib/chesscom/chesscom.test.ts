import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  ChesscomError,
  archivePath,
  fetchArchives,
  fetchMonth,
  fetchProfile,
  isValidArchiveUrl,
  newestArchive,
  parseArchiveUrl,
  requestChesscomJson,
} from './client';
import { mapMonthGames, resultForCode, timeClassFromRaw, userColorForGame } from './map';
import { parseRetryAfter, retryOnRateLimit } from './retry';
import { parseOrThrow, ratingsFromStats, usernameSchema, type RawGame } from './schemas';
import { parsePgn } from '@/lib/analysis/parseGame';

const PGN = '[Event "Rated Blitz game"]\n[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n[TimeControl "300"]\n\n1. e4 e5 2. Nf3 Nc6 1-0';

function rawGame(overrides: Partial<RawGame> = {}): RawGame {
  return {
    url: 'https://www.chess.com/game/live/123',
    pgn: PGN,
    time_control: '300',
    end_time: 1_700_000_000,
    rated: true,
    time_class: 'blitz',
    rules: 'chess',
    white: { username: 'Alice', rating: 812, result: 'win' },
    black: { username: 'Bob', rating: 840, result: 'resigned' },
    ...overrides,
  };
}

function response(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('Chess.com schemas and validation', () => {
  it('accepts valid usernames and rejects invalid ones', () => {
    expect(usernameSchema.parse('Alice_1')).toBe('Alice_1');
    expect(usernameSchema.parse('a-b')).toBe('a-b');
    for (const bad of ['', 'a b', 'user/name', '../x', 'a'.repeat(31), 'üser']) {
      expect(usernameSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('parses stats ratings from last or top-level rating', () => {
    const stats = parseOrThrow(
      z.looseObject({
        chess_bullet: z.looseObject({ rating: z.number().optional(), last: z.looseObject({ rating: z.number().optional() }).optional() }).optional(),
        chess_blitz: z.looseObject({ rating: z.number().optional(), last: z.looseObject({ rating: z.number().optional() }).optional() }).optional(),
      }),
      { chess_bullet: { last: { rating: 500 } }, chess_blitz: { rating: 812 } },
      'stats',
    );
    expect(ratingsFromStats(stats)).toEqual({ bullet: 500, blitz: 812 });
  });

  it('throws a readable error when the payload shape is wrong', () => {
    expect(() => parseOrThrow(z.object({ username: z.string() }), { name: 'x' }, 'profile')).toThrow(
      /unexpected profile response/,
    );
  });
});

describe('Chess.com mapping', () => {
  it('maps per-player result codes', () => {
    expect(resultForCode('win')).toBe('win');
    for (const draw of ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient', 'AGREED']) {
      expect(resultForCode(draw)).toBe('draw');
    }
    for (const loss of ['checkmated', 'timeout', 'resigned', 'abandoned', 'lose', 'kingofthehill']) {
      expect(resultForCode(loss)).toBe('loss');
    }
  });

  it('finds the user colour case-insensitively and derives time class', () => {
    expect(userColorForGame({ white: { username: 'Alice' }, black: { username: 'Bob' } }, 'alice')).toBe('w');
    expect(userColorForGame({ white: { username: 'Alice' }, black: { username: 'Bob' } }, 'BOB')).toBe('b');
    expect(userColorForGame({ white: { username: 'Alice' }, black: { username: 'Bob' } }, 'carol')).toBeNull();
    expect(timeClassFromRaw({ time_class: 'rapid', time_control: '' })).toBe('rapid');
    expect(timeClassFromRaw({ time_class: '', time_control: '180' })).toBe('blitz');
    expect(timeClassFromRaw({ time_class: 'weird', time_control: '1/86400' })).toBe('daily');
  });

  it('maps a month, skipping non-chess variants and bad games', () => {
    const result = mapMonthGames(
      [
        rawGame(),
        rawGame({ url: 'https://www.chess.com/game/live/2', rules: 'crazyhouse' }),
        rawGame({ url: 'https://www.chess.com/game/live/3', pgn: 'not a pgn at all' }),
        rawGame({ url: 'https://www.chess.com/game/live/4', white: { username: 'Carol', result: 'win' }, black: { username: 'Dave', result: 'resigned' } }),
        rawGame({
          url: 'https://www.chess.com/game/live/5',
          time_class: 'blitz',
          white: { username: 'Alice', rating: 800, result: 'agreed' },
          black: { username: 'Bob', result: 'agreed' },
        }),
      ],
      'alice',
    );
    expect(result.games).toHaveLength(2);
    expect(result.skipped).toBe(3);
    expect(result.games[0]).toMatchObject({
      id: 'https://www.chess.com/game/live/123',
      userKey: 'alice',
      userColor: 'w',
      result: 'win',
      timeClass: 'blitz',
      timeControl: '300',
      endTime: 1_700_000_000,
      source: 'chesscom',
      white: { name: 'Alice', rating: 812 },
      black: { name: 'Bob', rating: 840 },
      rated: true,
    });
    expect(result.games[0].opening).toContain('Italian Game');
    expect(result.games[1].result).toBe('draw');
    expect(result.games[1].black.rating).toBeUndefined();
    // Every mapped PGN must parse cleanly.
    for (const game of result.games) expect(() => parsePgn(game.pgn)).not.toThrow();
  });
});

describe('Chess.com client transport', () => {
  it('retries 429 responses after 2s, 4s and 8s, then succeeds', async () => {
    const delays: number[] = [];
    let attempt = 0;
    const fetchImpl = vi.fn(async () => {
      attempt += 1;
      if (attempt < 4) return response(429, { message: 'busy' });
      return response(200, { profile: true });
    }) as unknown as typeof fetch;
    const result = await requestChesscomJson('player/alice', (data) => data as { profile: boolean }, {
      fetchImpl,
      sleepImpl: async (ms) => {
        delays.push(ms);
      },
    });
    expect(result).toEqual({ profile: true });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(delays).toEqual([2000, 4000, 8000]);
    
  });

  it('gives up after three retries with a rateLimited error', async () => {
    const sleeps: number[] = [];
    const fetchImpl = vi.fn(async () => response(429, {}, { 'Retry-After': '12' })) as unknown as typeof fetch;
    await expect(
      requestChesscomJson('player/alice', (data) => data, {
        fetchImpl,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
      }),
    ).rejects.toMatchObject({ kind: 'rateLimited', status: 429, retryAfterMs: 12000 });
    expect(sleeps).toEqual([2000, 4000, 8000]);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('maps 404 to notFound without retrying', async () => {
    const fetchImpl = vi.fn(async () => response(404, {})) as unknown as typeof fetch;
    await expect(requestChesscomJson('player/nobody', (data) => data, { fetchImpl })).rejects.toMatchObject({
      kind: 'notFound',
      message: 'No Chess.com player by that name.',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('maps network failures, server errors and bad JSON', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(requestChesscomJson('player/alice', (data) => data, { fetchImpl: offline })).rejects.toMatchObject({ kind: 'network' });

    const server = vi.fn(async () => response(500, {})) as unknown as typeof fetch;
    await expect(requestChesscomJson('player/alice', (data) => data, { fetchImpl: server })).rejects.toBeInstanceOf(ChesscomError);

    const badJson = vi.fn(async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch;
    await expect(requestChesscomJson('player/alice', (data) => data, { fetchImpl: badJson })).rejects.toMatchObject({ kind: 'badResponse' });
  });

  it('aborts waiting/retry promptly', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(async () => {
      controller.abort();
      return response(429, {});
    }) as unknown as typeof fetch;
    await expect(
      requestChesscomJson('player/alice', (data) => data, {
        fetchImpl,
        signal: controller.signal,
        sleepImpl: async (_ms, signal) => {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          await new Promise((resolve) => setTimeout(resolve, 50));
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('validates profile, archives and month responses', async () => {
    const profileFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response(200, { username: 'Alice', player_id: 1 }));
    await expect(fetchProfile('Alice', { fetchImpl: profileFetch as unknown as typeof fetch })).resolves.toMatchObject({ username: 'Alice' });
    expect(profileFetch.mock.calls[0][0]).toBe('/api/chesscom/player/Alice');

    const archives = [
      'https://api.chess.com/pub/player/Alice/games/2026/11',
      'https://api.chess.com/pub/player/Alice/games/2026/12',
      'https://api.chess.com/pub/player/Alice/games/2026/13',
      'https://api.chess.com/pub/player/Bob/games/2026/12',
      'https://evil.example.com/pub/player/Alice/games/2026/12',
    ];
    const archivesFetch = vi.fn(async () => response(200, { archives })) as unknown as typeof fetch;
    await expect(fetchArchives('alice', { fetchImpl: archivesFetch })).resolves.toEqual(archives.slice(0, 2));

    const monthFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response(200, { games: [rawGame()] }));
    const month = await fetchMonth('Alice', 2026, 12, { fetchImpl: monthFetch as unknown as typeof fetch });
    expect(month).toHaveLength(1);
    expect(monthFetch.mock.calls[0][0]).toBe('/api/chesscom/player/Alice/games/2026/12');

    const badMonthFetch = vi.fn(async () => response(200, { games: 'nope' })) as unknown as typeof fetch;
    await expect(fetchMonth('Alice', 2026, 12, { fetchImpl: badMonthFetch })).rejects.toThrow(/unexpected game response/);
  });

  it('validates archive URLs and parses year/month', () => {
    expect(isValidArchiveUrl('https://api.chess.com/pub/player/Alice/games/2026/12', 'alice')).toBe(true);
    expect(isValidArchiveUrl('https://api.chess.com/pub/player/Alice/games/2026/12', 'bob')).toBe(false);
    expect(isValidArchiveUrl('https://api.chess.com/pub/player/Alice/games/2026/00', 'alice')).toBe(false);
    expect(parseArchiveUrl('https://api.chess.com/pub/player/Alice/games/2026/3')).toEqual({ year: 2026, month: 3 });
    expect(parseArchiveUrl('https://api.chess.com/pub/player/Alice/games/2026/3/')).toEqual({ year: 2026, month: 3 });
    expect(archivePath('https://api.chess.com/pub/player/Alice/games/2026/12')).toBe('player/Alice/games/2026/12');
    expect(newestArchive(['a', 'b'])).toBe('b');
    expect(newestArchive([])).toBeNull();
  });
});

describe('Retry helpers', () => {
  it('retries only when isRateLimited returns true', async () => {
    let count = 0;
    const delays: number[] = [];
    const result = await retryOnRateLimit(
      async () => {
        count += 1;
        if (count < 2) throw new ChesscomError('rateLimited', 'busy');
        return 'ok';
      },
      (error) => error instanceof ChesscomError && error.kind === 'rateLimited',
      { delaysMs: [10], onRetry: (ms) => delays.push(ms), sleepImpl: async () => undefined },
    );
    expect(result).toBe('ok');
    expect(delays).toEqual([10]);

    await expect(
      retryOnRateLimit(
        async () => {
          throw new ChesscomError('notFound', 'nope');
        },
        (error) => error instanceof ChesscomError && error.kind === 'rateLimited',
        { delaysMs: [10], sleepImpl: async () => undefined },
      ),
    ).rejects.toMatchObject({ kind: 'notFound' });
  });

  it('parses Retry-After seconds and HTTP dates', () => {
    expect(parseRetryAfter('12')).toBe(12000);
    expect(parseRetryAfter('0')).toBe(0);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
    const future = new Date(Date.now() + 5000).toUTCString();
    const parsed = parseRetryAfter(future);
    expect(parsed).toBeGreaterThanOrEqual(3000);
    expect(parsed).toBeLessThanOrEqual(6000);
  });
});
