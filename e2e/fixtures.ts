import type { Page } from '@playwright/test';

/** Légal's Mate with "testplayer" as Black and a recent end time. */
export const MOCK_GAME_PGN = `[Event "Rated blitz game"]
[Site "https://chess.com"]
[Date "2026.12.20"]
[White "Opponent"]
[Black "testplayer"]
[Result "1-0"]
[TimeControl "300"]
[ECO "C41"]

1. e4 e5 2. Bc4 d6 3. Nf3 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5# 1-0`;

/** A short Scholar's Mate with "testplayer" as White (for library lists). */
export const SECOND_GAME_PGN = `[Event "Rated rapid game"]
[Site "https://chess.com"]
[Date "2026.11.18"]
[White "testplayer"]
[Black "Rival"]
[Result "1-0"]
[TimeControl "600"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0`;

export const LAST_MONTH_PGN = `[Event "Rated rapid game"]
[Site "https://chess.com"]
[Date "2026.11.02"]
[White "Rival"]
[Black "testplayer"]
[Result "0-1"]
[TimeControl "600"]

1. f3 e5 2. g4 Qh4# 0-1`;

export interface MockOptions {
  /** End time for the newest game (seconds). */
  endTime?: number;
  /** Return 404 for the profile (unknown player). */
  notFound?: boolean;
  /** Fail the first month request with 429 once before succeeding. */
  rateLimitOnce?: boolean;
}

/**
 * Mock the same-origin Chess.com proxy used by the library. Every request under
 * `/api/chesscom/**` is answered locally so tests never touch the network.
 */
export async function mockChesscom(page: Page, options: MockOptions = {}): Promise<void> {
  const user = 'testplayer';
  const endTime = options.endTime ?? Math.floor(Date.now() / 1000) - 3 * 86_400;
  let monthCalls = 0;
  let rateLimited = false;

  await page.route('**/api/chesscom/**', async (route) => {
    const url = route.request().url();
    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
      route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });

    if (url.endsWith(`/player/${user}`)) {
      if (options.notFound) return json({ error: 'not found' }, 404);
      return json({ username: user, name: 'Test Player', avatar: '', url: `https://www.chess.com/member/${user}` });
    }
    if (url.endsWith(`/player/${user}/stats`)) {
      return json({
        chess_blitz: { last: { rating: 1240 } },
        chess_rapid: { last: { rating: 1310 } },
      });
    }
    if (url.endsWith(`/player/${user}/games/archives`)) {
      return json({
        archives: [
          `https://api.chess.com/pub/player/${user}/games/2026/12`,
          `https://api.chess.com/pub/player/${user}/games/2026/11`,
        ],
      });
    }
    if (url.endsWith('/2026/12')) {
      monthCalls += 1;
      if (options.rateLimitOnce && monthCalls === 1) {
        rateLimited = true;
        return json({ error: 'rate limited' }, 429, { 'Retry-After': '0' });
      }
      return json({
        games: [
          {
            url: 'https://www.chess.com/game/live/1',
            pgn: MOCK_GAME_PGN,
            time_control: '300',
            end_time: endTime,
            time_class: 'blitz',
            rules: 'chess',
            white: { username: 'Opponent', rating: 1255, result: 'win' },
            black: { username: user, rating: 1240, result: 'checkmated' },
          },
        ],
      });
    }
    if (url.endsWith('/2026/11')) {
      return json({
        games: [
          {
            url: 'https://www.chess.com/game/live/2',
            pgn: SECOND_GAME_PGN,
            time_control: '600',
            end_time: endTime - 20 * 86_400,
            time_class: 'rapid',
            rules: 'chess',
            white: { username: user, rating: 1310, result: 'win' },
            black: { username: 'Rival', rating: 1290, result: 'checkmated' },
          },
          {
            url: 'https://www.chess.com/game/live/3',
            pgn: LAST_MONTH_PGN,
            time_control: '600',
            end_time: endTime - 25 * 86_400,
            time_class: 'rapid',
            rules: 'chess',
            white: { username: 'Rival', rating: 1300, result: 'checkmated' },
            black: { username: user, rating: 1315, result: 'win' },
          },
        ],
      });
    }
    void rateLimited;
    return json({ error: 'not found' }, 404);
  });
}
