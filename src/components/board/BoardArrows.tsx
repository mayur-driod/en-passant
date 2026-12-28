'use client';

import type { CoachArrow } from '@/lib/coach/script';
import type { XrayPiece } from '@/lib/analysis/xray';

const FILES = 'abcdefgh';

function fileIndex(square: string): number {
  return FILES.indexOf(square[0]);
}

function rankIndex(square: string): number {
  return Number(square[1]) - 1;
}

/** Centre of a square in an 8×8 viewBox (0,0 top-left), respecting orientation. */
export function squareCenter(square: string, orientation: 'white' | 'black'): { x: number; y: number } {
  const file = fileIndex(square);
  const rank = rankIndex(square);
  if (file < 0 || rank < 0 || Number.isNaN(rank)) return { x: 0.5, y: 0.5 };
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return { x: col + 0.5, y: row + 0.5 };
}

const ARROW_STYLES: Record<
  CoachArrow['kind'],
  { color: string; width: number; dash?: string; cap: 'round' | 'butt'; head: number; opacity: number }
> = {
  best: { color: '#4CC38A', width: 0.15, cap: 'round', head: 0.36, opacity: 0.95 },
  played: { color: '#EF5B5B', width: 0.085, cap: 'round', head: 0.28, opacity: 0.95 },
  threat: { color: '#5AA9F5', width: 0.105, dash: '0.24 0.17', cap: 'butt', head: 0.3, opacity: 0.95 },
  alternative: { color: '#F5A524', width: 0.095, dash: '0.02 0.17', cap: 'round', head: 0.3, opacity: 0.95 },
};

/**
 * Custom SVG arrow layer for the board. Arrows use colour + line style so they
 * still read for colour-blind players, and there are never more than 3 at once.
 */
export function BoardArrows({
  arrows,
  orientation,
}: {
  arrows: CoachArrow[];
  orientation: 'white' | 'black';
}) {
  const visible = arrows.slice(0, 3);
  return (
    <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden data-testid="board-arrows" data-arrow-count={visible.length}>
      {visible.map((arrow, index) => {
        if (arrow.from.length < 2 || arrow.to.length < 2 || arrow.from === arrow.to) return null;
        const style = ARROW_STYLES[arrow.kind];
        const from = squareCenter(arrow.from, orientation);
        const to = squareCenter(arrow.to, orientation);
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const length = Math.hypot(dx, dy) || 1;
        const ux = dx / length;
        const uy = dy / length;
        const startTrim = Math.min(0.24, length * 0.2);
        const sx = from.x + ux * startTrim;
        const sy = from.y + uy * startTrim;
        const headBaseX = to.x - ux * style.head;
        const headBaseY = to.y - uy * style.head;
        const lineEndX = to.x - ux * (style.head * 0.82);
        const lineEndY = to.y - uy * (style.head * 0.82);
        const halfHead = style.head * 0.52;
        const perpX = -uy;
        const perpY = ux;
        const p1 = `${to.x},${to.y}`;
        const p2 = `${headBaseX + perpX * halfHead},${headBaseY + perpY * halfHead}`;
        const p3 = `${headBaseX - perpX * halfHead},${headBaseY - perpY * halfHead}`;
        return (
          <g key={`${arrow.kind}-${arrow.from}-${arrow.to}-${index}`} opacity={style.opacity} data-arrow-kind={arrow.kind} data-arrow={`${arrow.from}${arrow.to}`}>
            <line
              x1={sx}
              y1={sy}
              x2={lineEndX}
              y2={lineEndY}
              stroke={style.color}
              strokeWidth={style.width}
              strokeLinecap={style.cap}
              strokeDasharray={style.dash}
              style={{ filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.35))' }}
            />
            <polygon points={`${p1} ${p2} ${p3}`} fill={style.color} />
          </g>
        );
      })}
    </svg>
  );
}

const XRAY_COLORS: Record<XrayPiece['kind'], string> = {
  danger: '#EF5B5B',
  good: '#4CC38A',
  contested: '#F5A524',
};

/** Threat x-ray overlay grid: red = your threatened pieces, green = theirs, amber = contested. */
export function XrayOverlay({
  pieces,
  orientation,
}: {
  pieces: XrayPiece[];
  orientation: 'white' | 'black';
}) {
  const bySquare = new Map(pieces.map((piece) => [piece.square, piece]));
  const cells: { square: string; piece?: XrayPiece }[] = [];
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const file = orientation === 'white' ? col : 7 - col;
      const rank = orientation === 'white' ? 7 - row : row;
      const square = `${FILES[file]}${rank + 1}`;
      cells.push({ square, piece: bySquare.get(square) });
    }
  }
  return (
    <div className="board-xray" aria-hidden data-testid="xray-overlay">
      {cells.map(({ square, piece }) =>
        piece ? (
          <div key={square} className="xray-cell" data-xray={piece.kind} data-square={square}>
            <span className="xray-dot" style={{ color: XRAY_COLORS[piece.kind] }} />
          </div>
        ) : (
          <div key={square} />
        ),
      )}
    </div>
  );
}
