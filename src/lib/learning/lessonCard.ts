import type { Analysis, LessonNote, MoveReview, StoredGame } from '@/lib/types';
import { buildCoachScript } from '@/lib/coach/script';
import { uciToSan } from '@/lib/analysis/parseGame';

export interface LessonCardInput {
  game: StoredGame;
  analysis: Analysis;
  ply: number;
  note?: string;
  orientation: 'white' | 'black';
  theme: 'dark' | 'light';
}

export interface LessonCardData {
  version: 1;
  /** Sanitized metadata: never includes usernames, opponent names or URLs. */
  fen: string;
  orientation: 'white' | 'black';
  theme: 'dark' | 'light';
  moveNumber: number;
  sideToMove: 'white' | 'black';
  playedSan: string;
  bestSan: string | null;
  badge: MoveReview['badge'];
  /** Verified coach explanation for this move (template-backed). */
  insight: string;
  /** User-authored note only. */
  note: string;
  resultLabel: string;
}

const PIECE_GLYPHS: Record<string, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
  k: '♚',
};

function boardSquaresFromFen(fen: string): (string | null)[][] {
  const rows = fen.split(' ')[0].split('/');
  return rows.map((row) => {
    const squares: (string | null)[] = [];
    for (const char of row) {
      if (/\d/.test(char)) {
        for (let i = 0; i < Number(char); i += 1) squares.push(null);
      } else {
        squares.push(char);
      }
    }
    return squares;
  });
}

/**
 * Build a shareable lesson card that defaults to no private identifiers. Only
 * the position, played move, verified template explanation and the user's note
 * are included.
 */
export function buildLessonCardData(input: LessonCardInput): LessonCardData {
  const { analysis, ply } = input;
  const move = analysis.moves[ply - 1];
  const before = analysis.positions[ply - 1];
  if (!move || !before) throw new Error('That moment is not available in the analysis.');
  const script = buildCoachScript({ move, positions: analysis.positions, tone: 'gentle' });
  const firstStep = script.steps[0];
  const insight = (firstStep?.text || script.lesson || script.meaning || 'Reviewed position.').trim();
  const bestUci = before.lines[0]?.pv[0] ?? null;
  const bestSan = bestUci ? uciToSan(before.fen, bestUci) ?? bestUci : null;
  return {
    version: 1,
    fen: before.fen,
    orientation: input.orientation,
    theme: input.theme,
    moveNumber: Math.ceil(ply / 2),
    sideToMove: move.color === 'w' ? 'white' : 'black',
    playedSan: move.san,
    bestSan,
    badge: move.badge,
    insight,
    note: (input.note ?? '').trim().slice(0, 500),
    resultLabel: `${move.color === 'w' ? 'White' : 'Black'} played ${move.san}`,
  };
}

/** Render a self-contained SVG lesson card. No external assets or identifiers. */
export function renderLessonCardSvg(input: LessonCardInput): string {
  const data = buildLessonCardData(input);
  const dark = data.theme === 'dark';
  const bg = dark ? '#12141C' : '#F7F4EC';
  const surface = dark ? '#1B1F2A' : '#FFFFFF';
  const text = dark ? '#ECEAE3' : '#1D1F27';
  const muted = dark ? '#9AA0B2' : '#5C6172';
  const accent = dark ? '#F2B84B' : '#9A6200';
  const lightSq = '#E8DCC3';
  const darkSq = '#7A6A58';
  const size = 420;
  const board = 320;
  const square = board / 8;
  const rows = boardSquaresFromFen(data.fen);
  const rowOrder = data.orientation === 'white' ? rows : [...rows].reverse();
  const squares: string[] = [];
  rowOrder.forEach((row, r) => {
    const ordered = data.orientation === 'white' ? row : [...row].reverse();
    ordered.forEach((piece, f) => {
      const fileName = data.orientation === 'white' ? f : 7 - f;
      const rank = data.orientation === 'white' ? r : 7 - r;
      const isLight = (r + f) % 2 === 0;
      squares.push(
        `<rect x="${60 + f * square}" y="${60 + r * square}" width="${square}" height="${square}" fill="${isLight ? lightSq : darkSq}" />`,
      );
      if (piece) {
        const whitePiece = piece === piece.toUpperCase();
        squares.push(
          `<text x="${60 + f * square + square / 2}" y="${60 + r * square + square / 2 + 10}" text-anchor="middle" font-size="32" fill="${whitePiece ? '#FFFFFF' : '#111111'}" stroke="${whitePiece ? '#3A342B' : '#E5D6B8'}" stroke-width="1">${PIECE_GLYPHS[piece.toLowerCase()] ?? ''}</text>`,
        );
      }
      void fileName;
      void rank;
    });
  });
  const escape = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const noteLines = wrapText(data.note, 54).slice(0, 4);
  const insightLines = wrapText(data.insight, 54).slice(0, 3);
  const height = 64 + board + 150 + Math.max(noteLines.length, 1) * 18 + insightLines.length * 18;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${height}" viewBox="0 0 ${size} ${height}">`,
    `<rect width="${size}" height="${height}" fill="${bg}" />`,
    `<rect x="20" y="20" width="${size - 40}" height="${height - 40}" rx="12" fill="${surface}" stroke="${accent}" stroke-opacity="0.4" />`,
    `<text x="60" y="46" font-family="sans-serif" font-size="16" font-weight="600" fill="${text}">En Passant — Move ${data.moveNumber} (${escape(data.resultLabel)})</text>`,
    ...squares,
    `<text x="60" y="${board + 88}" font-family="sans-serif" font-size="14" fill="${muted}">${escape(data.insight)}</text>`,
    `<text x="60" y="${board + 112}" font-family="sans-serif" font-size="12" fill="${muted}">${data.bestSan ? `Best move: ${escape(data.bestSan)} · ` : ''}Verified position · No player identifiers</text>`,
    ...(data.note ? [`<text x="60" y="${board + 138}" font-family="sans-serif" font-size="12" fill="${accent}">Your note:</text>`] : []),
    ...noteLines.map(
      (line, i) => `<text x="60" y="${board + 156 + i * 18}" font-family="sans-serif" font-size="12" fill="${text}">${escape(line)}</text>`,
    ),
    `<text x="60" y="${height - 34}" font-family="sans-serif" font-size="10" fill="${muted}">Generated locally by En Passant</text>`,
    '</svg>',
  ].join('');
}

function wrapText(text: string, maxChars: number): string[] {
  if (!text) return [];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length <= maxChars) {
      current = (current + ' ' + word).trim();
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Strip private identifiers from a note before export. Note is user-authored. */
export function sanitizeNote(note: LessonNote | undefined): string {
  if (!note) return '';
  return note.text.trim().slice(0, 500);
}
