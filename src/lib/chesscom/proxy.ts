import { CHESSCOM } from '@/lib/config';

const USERNAME = /^[A-Za-z0-9_-]{1,30}$/;
const YEAR = /^\d{4}$/;
const MONTH = /^(0[1-9]|1[0-2])$/;

export type AllowedChesscomPath = { kind: 'player' | 'stats' | 'archives' | 'month'; segments: string[] };

/**
 * Only the four public, read-only endpoints the app needs are ever forwarded
 * by the proxy: profile, stats, archive list, and one YYYY/MM month.
 */
export function allowedChesscomPath(path: string[]): AllowedChesscomPath | null {
  if (path.length < 2 || path[0] !== 'player') return null;
  const username = path[1];
  if (!USERNAME.test(username)) return null;
  if (path.length === 2) {
    return { kind: 'player', segments: ['player', encodeURIComponent(username)] };
  }
  if (path.length === 3 && path[2] === 'stats') {
    return { kind: 'stats', segments: ['player', encodeURIComponent(username), 'stats'] };
  }
  if (path.length === 4 && path[2] === 'games' && path[3] === 'archives') {
    return { kind: 'archives', segments: ['player', encodeURIComponent(username), 'games', 'archives'] };
  }
  if (path.length === 5 && path[2] === 'games' && YEAR.test(path[3]) && MONTH.test(path[4])) {
    return {
      kind: 'month',
      segments: ['player', encodeURIComponent(username), 'games', path[3], path[4]],
    };
  }
  return null;
}

/** True when the path is a full URL on the Chess.com pub API (used by cache validation). */
export function isChesscomPubBase(url: string): boolean {
  return url.startsWith(`${CHESSCOM.baseUrl}/`);
}
