import type { StoredGame } from '@/lib/types';
import { detectOpeningFromPgn, UNKNOWN_OPENING } from '@/lib/analysis/openings';

export const SAMPLE_GAME_ID = 'sample-legal-mate';

/**
 * Légal's Mate (Paris, 1750). You play Black and get caught by the classic
 * queen-sacrifice mate, which gives the sample short, clear key moments.
 */
export const SAMPLE_PGN = `[Event "Sample game: Legal's Mate"]
[Site "Paris, France"]
[Date "1750.??.??"]
[Round "-"]
[White "Kermur Sire de Legal"]
[Black "Saint Brie"]
[Result "1-0"]
[ECO "C41"]
[TimeControl "300"]

1. e4 e5 2. Bc4 d6 3. Nf3 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5# 1-0`;

export function buildSampleGame(endTime: number = Math.floor(Date.now() / 1000)): StoredGame {
  const opening = detectOpeningFromPgn(SAMPLE_PGN) || UNKNOWN_OPENING;
  return {
    id: SAMPLE_GAME_ID,
    pgn: SAMPLE_PGN,
    white: { name: 'Kermur Sire de Légal' },
    black: { name: 'Saint Brie' },
    userColor: 'b',
    result: 'loss',
    timeClass: 'blitz',
    timeControl: '300',
    endTime,
    userKey: 'sample',
    opening,
    source: 'sample',
  };
}
