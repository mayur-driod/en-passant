import type { Color, GameResult, StoredGame, TimeClass } from '@/lib/types';
import { detectOpeningFromPgn, UNKNOWN_OPENING } from '@/lib/analysis/openings';
import { deriveTimeClass, parsePgn } from '@/lib/analysis/parseGame';
import type { RawGame } from './schemas';

const DRAW_CODES = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

/** Map a Chess.com per-player result code to the user's result. */
export function resultForCode(code: string): GameResult {
  const normalised = code.trim().toLowerCase();
  if (normalised === 'win') return 'win';
  if (DRAW_CODES.has(normalised)) return 'draw';
  return 'loss';
}

export function userColorForGame(
  raw: { white: { username?: string }; black: { username?: string } },
  userKey: string,
): Color | null {
  const key = userKey.toLowerCase();
  const white = (raw.white.username ?? '').toLowerCase();
  const black = (raw.black.username ?? '').toLowerCase();
  if (white === key) return 'w';
  if (black === key) return 'b';
  return null;
}

export function timeClassFromRaw(raw: Pick<RawGame, 'time_class' | 'time_control'>): TimeClass {
  const declared = (raw.time_class ?? '').toLowerCase();
  if (declared === 'bullet' || declared === 'blitz' || declared === 'rapid' || declared === 'daily') {
    return declared;
  }
  return deriveTimeClass(raw.time_control);
}

export interface MapMonthResult {
  games: StoredGame[];
  skipped: number;
}

/**
 * Validate and map one Chess.com month payload to StoredGame records.
 * Bad games are skipped and counted rather than failing the whole month.
 */
export function mapMonthGames(rawGames: RawGame[], userKey: string): MapMonthResult {
  const key = userKey.toLowerCase();
  const games: StoredGame[] = [];
  let skipped = 0;

  for (const raw of rawGames) {
    try {
      const rules = (raw.rules ?? 'chess').toLowerCase();
      if (rules !== 'chess') {
        skipped += 1;
        continue;
      }
      if (!raw.pgn || raw.pgn.trim().length === 0) {
        skipped += 1;
        continue;
      }
      const userColor = userColorForGame(raw, key);
      if (!userColor) {
        skipped += 1;
        continue;
      }
      parsePgn(raw.pgn, { timeControl: raw.time_control });
      const opening = detectOpeningFromPgn(raw.pgn) || UNKNOWN_OPENING;
      const ratingFor = (side: RawGame['white']) => (typeof side.rating === 'number' ? side.rating : undefined);
      const resultCode = userColor === 'w' ? raw.white.result : raw.black.result;
      games.push({
        id: raw.url,
        pgn: raw.pgn,
        white: {
          name: raw.white.username,
          ...(ratingFor(raw.white) !== undefined ? { rating: ratingFor(raw.white) } : {}),
        },
        black: {
          name: raw.black.username,
          ...(ratingFor(raw.black) !== undefined ? { rating: ratingFor(raw.black) } : {}),
        },
        userColor,
        result: resultForCode(resultCode),
        timeClass: timeClassFromRaw(raw),
        timeControl: raw.time_control,
        endTime: raw.end_time,
        userKey: key,
        opening,
        source: 'chesscom',
        url: raw.url,
        ...(raw.rated !== undefined ? { rated: raw.rated } : {}),
      });
    } catch {
      skipped += 1;
    }
  }

  return { games, skipped };
}
