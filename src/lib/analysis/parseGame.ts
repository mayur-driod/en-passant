import { Chess, DEFAULT_POSITION } from 'chess.js';
import type { Color, GameResult, StoredGame, TimeClass } from '@/lib/types';
import { UNKNOWN_OPENING, detectOpeningFromPgn } from './openings';

export type PgnErrorCode = 'empty' | 'invalid' | 'unsupported-variant';

export class PgnParseError extends Error {
  code: PgnErrorCode;
  constructor(code: PgnErrorCode, message: string) {
    super(message);
    this.name = 'PgnParseError';
    this.code = code;
  }
}

export interface ParsedMove {
  ply: number;
  color: Color;
  from: string;
  to: string;
  promotion?: string;
  piece: string;
  captured?: string;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  isCapture: boolean;
  isEnPassant: boolean;
  isCastle: boolean;
  clockSeconds?: number;
  spentSeconds?: number;
}

export interface ParsedGame {
  headers: Record<string, string>;
  moves: ParsedMove[];
  /** FEN of every position: index 0 is before the first move, index n after move n. */
  fens: string[];
  startFen: string;
  endFen: string;
  variant?: string;
}

const SUPPORTED_VARIANTS = new Set(['', 'chess', 'standard', 'from position']);

export interface TimeControlParts {
  baseSeconds: number | null;
  incrementSeconds: number;
  isDaily: boolean;
}

/** Parse "600", "600+5", "1/86400", "-" into parts. */
export function parseTimeControl(timeControl: string | undefined | null): TimeControlParts {
  const raw = (timeControl ?? '').trim();
  if (!raw || raw === '-') {
    return { baseSeconds: null, incrementSeconds: 0, isDaily: false };
  }
  if (raw.includes('/')) {
    const [movesRaw, secondsRaw] = raw.split('/');
    const moves = Number(movesRaw);
    const seconds = Number(secondsRaw);
    if (Number.isFinite(moves) && Number.isFinite(seconds) && seconds > 0) {
      return { baseSeconds: moves > 0 ? (seconds / moves) * 60 : null, incrementSeconds: 0, isDaily: true };
    }
    return { baseSeconds: null, incrementSeconds: 0, isDaily: true };
  }
  const [baseRaw, incRaw] = raw.split('+');
  const base = Number(baseRaw);
  const inc = incRaw !== undefined ? Number(incRaw) : 0;
  return {
    baseSeconds: Number.isFinite(base) && base > 0 ? base : null,
    incrementSeconds: Number.isFinite(inc) && inc > 0 ? inc : 0,
    isDaily: false,
  };
}

export function deriveTimeClass(timeControl: string | undefined | null): TimeClass {
  const parts = parseTimeControl(timeControl);
  if (parts.isDaily) return 'daily';
  if (parts.baseSeconds === null) return 'unknown';
  if (parts.baseSeconds < 180) return 'bullet';
  if (parts.baseSeconds < 600) return 'blitz';
  if (parts.baseSeconds < 3600) return 'rapid';
  return 'daily';
}

/** Parse "[%clk 0:01:01.3]" into seconds. */
export function parseClockComment(comment: string): number | null {
  const match = comment.match(/\[%clk\s+(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (![hours, minutes, seconds].every(Number.isFinite)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

export function isUnsupportedVariant(variant: string | undefined | null): boolean {
  return !SUPPORTED_VARIANTS.has((variant ?? '').trim().toLowerCase());
}

/**
 * Parse a standard-chess PGN into positions, UCI moves and clock times.
 * Throws PgnParseError with a code the UI can explain.
 */
export function parsePgn(pgn: string, options: { timeControl?: string } = {}): ParsedGame {
  const trimmed = pgn.trim();
  if (!trimmed) throw new PgnParseError('empty', 'Paste a PGN to import a game.');

  const chess = new Chess();
  try {
    chess.loadPgn(trimmed);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown PGN error';
    throw new PgnParseError('invalid', `That PGN could not be read (${message}).`);
  }

  const headers = chess.getHeaders();
  const variant = headers.Variant;
  if (isUnsupportedVariant(variant)) {
    throw new PgnParseError(
      'unsupported-variant',
      `Only standard chess is supported. This game uses the "${variant}" variant.`,
    );
  }

  let history;
  try {
    history = chess.history({ verbose: true });
  } catch {
    throw new PgnParseError('invalid', 'That PGN contains an illegal move.');
  }

  const timeControlRaw = options.timeControl || headers.TimeControl;
  const tc = parseTimeControl(timeControlRaw);
  const clocksByFen = new Map<string, number[]>();
  for (const entry of chess.getComments()) {
    const seconds = parseClockComment(entry.comment);
    if (seconds === null) continue;
    const queue = clocksByFen.get(entry.fen) ?? [];
    queue.push(seconds);
    clocksByFen.set(entry.fen, queue);
  }

  const lastRemaining: Record<Color, number | null> = { w: null, b: null };
  const moves: ParsedMove[] = history.map((move, index) => {
    const ply = index + 1;
    const color = move.color;
    const clockSeconds = clocksByFen.get(move.after)?.shift();
    let spentSeconds: number | undefined;
    if (clockSeconds !== undefined) {
      const previous = lastRemaining[color] ?? (tc.isDaily ? null : tc.baseSeconds);
      if (previous !== null) {
        spentSeconds = Math.max(0, previous - clockSeconds + tc.incrementSeconds);
      }
      lastRemaining[color] = clockSeconds;
    }
    const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
    return {
      ply,
      color,
      from: move.from,
      to: move.to,
      promotion: move.promotion,
      piece: move.piece,
      captured: move.captured,
      san: move.san,
      uci,
      fenBefore: move.before,
      fenAfter: move.after,
      isCapture: move.isCapture(),
      isEnPassant: move.isEnPassant(),
      isCastle: move.isKingsideCastle() || move.isQueensideCastle(),
      clockSeconds,
      spentSeconds: spentSeconds !== undefined ? Math.round(spentSeconds * 10) / 10 : undefined,
    };
  });

  const startFen = moves[0]?.fenBefore ?? headers.FEN ?? DEFAULT_POSITION;
  const endFen = moves.at(-1)?.fenAfter ?? startFen;
  const fens = [startFen, ...moves.map((move) => move.fenAfter)];

  return { headers, moves, fens, startFen, endFen, variant };
}

export function normaliseResultCode(code: string | undefined | null): GameResult | 'unknown' {
  const value = (code ?? '').trim().toLowerCase();
  if (value === 'win') return 'win';
  if (['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(value)) {
    return 'draw';
  }
  if (!value) return 'unknown';
  return 'loss';
}

export function resultFromPerspective(resultCode: string | undefined | null, color: Color): GameResult {
  const whiteResult = normaliseResultCode(resultCode);
  if (whiteResult === 'unknown') return 'draw';
  if (whiteResult === 'draw') return 'draw';
  if (color === 'w') return whiteResult;
  return whiteResult === 'win' ? 'loss' : 'win';
}

export function resultFromHeaders(headers: Record<string, string>, color: Color): GameResult {
  const result = headers.Result;
  if (result === '1/2-1/2') return 'draw';
  if (result === '1-0') return color === 'w' ? 'win' : 'loss';
  if (result === '0-1') return color === 'b' ? 'win' : 'loss';
  return 'draw';
}

function headerNumber(value: string | undefined): number | undefined {
  const n = Number(value);
  return value && Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

function headerDateToUnix(headers: Record<string, string>): number {
  const date = headers.EndDate || headers.UTCDate || headers.Date || '';
  const match = date.match(/(\d{4})\.(\d{2})\.(\d{2})/);
  if (match) {
    const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return Math.floor(Date.now() / 1000);
}

/** Build a library record from a pasted PGN. Metadata comes only from PGN headers. */
export function buildStoredGameFromPgn(args: {
  id: string;
  pgn: string;
  userColor: Color;
  userKey: string;
  source?: 'pgn' | 'sample' | 'online';
  endTime?: number;
}): StoredGame {
  const parsed = parsePgn(args.pgn);
  const { headers } = parsed;
  const timeControl = headers.TimeControl || '-';
  const opening = detectOpeningFromPgn(args.pgn) || UNKNOWN_OPENING;
  return {
    id: args.id,
    pgn: args.pgn,
    userKey: args.userKey,
    white: { name: headers.White || 'White', rating: headerNumber(headers.WhiteElo) },
    black: { name: headers.Black || 'Black', rating: headerNumber(headers.BlackElo) },
    userColor: args.userColor,
    result: resultFromHeaders(headers, args.userColor),
    timeClass: deriveTimeClass(timeControl),
    timeControl,
    endTime: args.endTime ?? headerDateToUnix(headers),
    opening,
    source: args.source ?? 'pgn',
  };
}

/**
 * Convert a UCI move to SAN from a FEN. Returns null if the move is illegal.
 */
export function uciToSan(fen: string, uci: string): string | null {
  try {
    const chess = new Chess(fen);
    const move = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    return move ? move.san : null;
  } catch {
    return null;
  }
}

/**
 * Build a ParsedMove from a FEN and a legal UCI move. Returns null when the
 * move is illegal. Useful for on-demand move scoring outside a full PGN.
 */
export function parsedMoveFromUci(fen: string, uci: string, ply = 1): ParsedMove | null {
  try {
    const chess = new Chess(fen);
    const move = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    if (!move) return null;
    const before = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    return {
      ply,
      color: before === 'b' ? 'b' : 'w',
      from: move.from,
      to: move.to,
      promotion: move.promotion,
      piece: move.piece,
      captured: move.captured,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion ?? ''}`,
      fenBefore: fen,
      fenAfter: move.after,
      isCapture: move.isCapture(),
      isEnPassant: move.isEnPassant(),
      isCastle: move.isKingsideCastle() || move.isQueensideCastle(),
    };
  } catch {
    return null;
  }
}

/** Apply a UCI move to a FEN. Returns null if illegal. */
export function applyUci(fen: string, uci: string): { fen: string; san: string } | null {
  try {
    const chess = new Chess(fen);
    const move = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    if (!move) return null;
    return { fen: chess.fen(), san: move.san };
  } catch {
    return null;
  }
}

export function isSimpleRecapture(previous: ParsedMove | undefined, current: ParsedMove): boolean {
  if (!previous || !current.isCapture) return false;
  return previous.isCapture && previous.to === current.to;
}
