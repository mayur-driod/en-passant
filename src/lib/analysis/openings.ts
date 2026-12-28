import { Chess, type Square } from 'chess.js';
import openingData from './openings.json';

interface OpeningEntry {
  eco: string;
  name: string;
}

const OPENING_POSITIONS: Record<string, string> = (openingData as { positions: Record<string, string> }).positions;

const parsedCache = new Map<string, OpeningEntry | null>();

export const UNKNOWN_OPENING = 'Unknown opening';

/**
 * Book positions are keyed by placement, side to move, castling rights and a
 * normalised en-passant field. We keep the en-passant square only when an
 * en-passant capture is actually legal, so transpositions line up.
 */
export function normalizeBookFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return fen.trim();
  let ep = parts[3];
  if (ep !== '-') {
    try {
      const chess = new Chess(fen);
      const hasEnPassantCapture = chess.moves({ verbose: true }).some((move) => move.isEnPassant());
      if (!hasEnPassantCapture) ep = '-';
    } catch {
      ep = '-';
    }
  }
  return [parts[0], parts[1], parts[2], ep].join(' ');
}

export function openingForPosition(fen: string): OpeningEntry | null {
  const key = normalizeBookFen(fen);
  if (parsedCache.has(key)) return parsedCache.get(key) ?? null;
  const raw = OPENING_POSITIONS[key];
  let entry: OpeningEntry | null = null;
  if (raw) {
    const separator = raw.indexOf('|');
    if (separator > 0) {
      entry = { eco: raw.slice(0, separator), name: raw.slice(separator + 1) };
    }
  }
  parsedCache.set(key, entry);
  return entry;
}

export function isBookPosition(fen: string): boolean {
  return openingForPosition(fen) !== null;
}

/**
 * Walk the game's positions and return the deepest opening name found in the
 * dataset. Falls back to an empty string when the game leaves book on move 1.
 */
export function findOpeningName(fens: string[]): string {
  let name = '';
  for (const fen of fens) {
    const entry = openingForPosition(fen);
    if (entry) name = entry.name;
  }
  return name;
}

/** Chess.com puts the opening name in the ECOUrl slug, before "...moves". */
export function openingFromEcoUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const slug = decodeURIComponent(url.split('/').filter(Boolean).pop() ?? '');
    const beforeMoves = slug.split('...')[0] ?? slug;
    const name = beforeMoves.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
    return name.length > 0 ? name : null;
  } catch {
    return null;
  }
}

export function openingFromPgnHeaders(headers: Record<string, string | null | undefined>): string | null {
  return openingFromEcoUrl(headers.ECOUrl);
}

/**
 * Parse a PGN enough to find the opening from its headers or its positions.
 * Used by the PGN importer and by seeds.
 */
export function detectOpeningFromPgn(pgn: string): string {
  const headerMatch = pgn.match(/\[ECOUrl\s+"([^"]+)"\]/);
  if (headerMatch) {
    const fromUrl = openingFromEcoUrl(headerMatch[1]);
    if (fromUrl) return fromUrl;
  }
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    const history = chess.history({ verbose: true });
    const replay = new Chess();
    const fens = [replay.fen()];
    for (const move of history) {
      replay.move({ from: move.from as Square, to: move.to as Square, promotion: move.promotion });
      fens.push(replay.fen());
    }
    return findOpeningName(fens) || UNKNOWN_OPENING;
  } catch {
    return UNKNOWN_OPENING;
  }
}
