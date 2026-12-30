'use client';

import dynamic from 'next/dynamic';
import { useMemo, useState, type CSSProperties } from 'react';
import { Chess, type Square } from 'chess.js';
import type { CoachArrow } from '@/lib/coach/script';
import type { XrayPiece } from '@/lib/analysis/xray';
import type { Color } from '@/lib/types';
import { cn } from '@/components/ui/cn';
import { usePrefersReducedMotion } from '@/components/use-prefers-reduced-motion';
import { BoardArrows, XrayOverlay } from './BoardArrows';

const Chessboard = dynamic(() => import('react-chessboard').then((mod) => mod.Chessboard), {
  ssr: false,
  loading: () => <div className="skeleton aspect-square w-full rounded-lg" aria-hidden />,
});

export interface BoardProps {
  fen: string;
  orientation?: 'white' | 'black';
  arrows?: CoachArrow[];
  lastMove?: { from: string; to: string } | null;
  interactive?: boolean;
  /** When set, only pieces of this colour can be moved (default: side to move). */
  movableColor?: Color;
  onMove?: (move: { from: string; to: string; promotion?: string }) => void;
  /** Called for any square click when interactive is false, or in addition to moves. */
  onSquareClick?: (square: string) => void;
  /** Squares to highlight for shared annotations. */
  annotationSquares?: string[];
  xray?: XrayPiece[];
  showCoordinates?: boolean;
  hintSquares?: { piece?: string; target?: string };
  /** A square that pulses as a hint, e.g. the piece to move. */
  pulseSquare?: string | null;
  className?: string;
  boardLabel?: string;
}

function tint(color: string, alpha: string): string {
  return `color-mix(in srgb, ${color} ${alpha}, transparent)`;
}

/**
 * The chess board: react-chessboard for pieces and dragging, plus our own SVG
 * arrow layer and threat x-ray overlay. Supports drag, click-to-move, and
 * screen-reader-friendly labels on the wrapper.
 */
export function Board({
  fen,
  orientation = 'white',
  arrows = [],
  lastMove = null,
  interactive = false,
  movableColor,
  onMove,
  onSquareClick,
  annotationSquares,
  xray,
  showCoordinates = true,
  hintSquares,
  pulseSquare,
  className,
  boardLabel,
}: BoardProps) {
  const reduced = usePrefersReducedMotion();
  const [selected, setSelected] = useState<string | null>(null);

  const position = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return null;
    }
  }, [fen]);

  const turn: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const activeColor = movableColor ?? turn;

  const legalTargets = useMemo(() => {
    if (!selected || !position) return [];
    try {
      return position.moves({ square: selected as Square, verbose: true }).map((move) => ({
        to: move.to as string,
        capture: Boolean(move.captured),
      }));
    } catch {
      return [];
    }
  }, [position, selected]);

  const checkSquare = useMemo(() => {
    if (!position || !position.inCheck()) return null;
    const kingColor = position.turn();
    for (const row of position.board()) {
      for (const cell of row) {
        if (cell && cell.type === 'k' && cell.color === kingColor) return cell.square as string;
      }
    }
    return null;
  }, [position]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    if (lastMove) {
      styles[lastMove.from] = { ...styles[lastMove.from], backgroundColor: tint('#F2B84B', '26%') };
      styles[lastMove.to] = { ...styles[lastMove.to], backgroundColor: tint('#F2B84B', '34%') };
    }
    if (checkSquare) {
      styles[checkSquare] = {
        ...styles[checkSquare],
        backgroundImage: `radial-gradient(circle, ${tint('#EF5B5B', '70%')} 0%, ${tint('#EF5B5B', '28%')} 55%, transparent 72%)`,
      };
    }
    if (selected) {
      styles[selected] = { ...styles[selected], boxShadow: 'inset 0 0 0 4px #F2B84B' };
    }
    if (interactive) {
      for (const target of legalTargets) {
        styles[target.to] = {
          ...styles[target.to],
          backgroundImage: target.capture
            ? `radial-gradient(circle, transparent 58%, ${tint('#F2B84B', '55%')} 60%, ${tint('#F2B84B', '55%')} 72%, transparent 74%)`
            : `radial-gradient(circle, ${tint('#F2B84B', '55%')} 0%, ${tint('#F2B84B', '55%')} 16%, transparent 18%)`,
        };
      }
    }
    if (hintSquares?.piece) {
      styles[hintSquares.piece] = {
        ...styles[hintSquares.piece],
        boxShadow: 'inset 0 0 0 4px #5AA9F5',
      };
    }
    if (hintSquares?.target) {
      styles[hintSquares.target] = {
        ...styles[hintSquares.target],
        boxShadow: 'inset 0 0 0 4px #5AA9F5',
      };
    }
    if (pulseSquare) {
      styles[pulseSquare] = {
        ...styles[pulseSquare],
        boxShadow: 'inset 0 0 0 4px #5AA9F5',
        animation: reduced ? undefined : 'pulseSoft 1.2s ease-in-out infinite',
      };
    }
    for (const square of annotationSquares ?? []) {
      styles[square] = {
        ...styles[square],
        boxShadow: 'inset 0 0 0 4px #5AA9F5',
        backgroundColor: tint('#5AA9F5', '24%'),
      };
    }
    return styles;
  }, [lastMove, checkSquare, selected, interactive, legalTargets, hintSquares, pulseSquare, reduced, annotationSquares]);

  function tryMove(from: string, to: string): boolean {
    if (!position) return false;
    const piece = position.get(from as Square);
    if (!piece || piece.color !== activeColor) return false;
    if (from === to) return false;
    try {
      const next = new Chess(fen);
      const move = next.move({ from, to, promotion: 'q' });
      if (!move) return false;
      setSelected(null);
      onMove?.({ from, to, promotion: move.promotion });
      return true;
    } catch {
      return false;
    }
  }

  function handleSquareClick(square: string) {
    if (!interactive) {
      onSquareClick?.(square);
      return;
    }
    if (!position) return;
    const piece = position.get(square as Square);
    if (selected) {
      if (square === selected) {
        setSelected(null);
        return;
      }
      if (tryMove(selected, square)) return;
    }
    if (piece && piece.color === activeColor) {
      setSelected(square);
    } else {
      setSelected(null);
    }
  }

  return (
    <div
      className={cn('board-frame select-none', className)}
      role="group"
      aria-label={boardLabel ?? `Chess board, ${orientation === 'white' ? 'White' : 'Black'} at the bottom, ${turn === 'w' ? 'White' : 'Black'} to move`}
      data-testid="board"
      data-orientation={orientation}
      data-fen={fen}
      data-interactive={interactive ? 'true' : 'false'}
    >
      <div className="board-surface">
        <Chessboard
          options={{
            id: `ep-board-${boardLabel ?? 'main'}`,
            position: fen,
            boardOrientation: orientation,
            allowDragging: interactive,
            allowDrawingArrows: false,
            allowDragOffBoard: false,
            showNotation: showCoordinates,
            animationDurationInMs: reduced ? 0 : 180,
            showAnimations: !reduced,
            arrows: [],
            clearArrowsOnClick: false,
            clearArrowsOnPositionChange: false,
            darkSquareStyle: { backgroundColor: '#7A6A58' },
            lightSquareStyle: { backgroundColor: '#E8DCC3' },
            darkSquareNotationStyle: { color: '#E8DCC3', fontSize: '11px', fontWeight: 600 },
            lightSquareNotationStyle: { color: '#7A6A58', fontSize: '11px', fontWeight: 600 },
            squareStyles,
            boardStyle: { borderRadius: '8px', overflow: 'hidden' },
            canDragPiece: ({ piece, square }) => {
              if (!interactive) return false;
              const color: Color = piece.pieceType.startsWith('w') ? 'w' : 'b';
              if (color !== activeColor) return false;
              const onSquare = position?.get(square as Square);
              return Boolean(onSquare && onSquare.color === activeColor);
            },
            onPieceDrop: ({ sourceSquare, targetSquare }) => {
              if (!targetSquare) return false;
              return tryMove(sourceSquare, targetSquare);
            },
            onSquareClick: ({ square }) => handleSquareClick(square),
          }}
        />
        {xray && xray.length > 0 ? <XrayOverlay pieces={xray} orientation={orientation} /> : null}
        <BoardArrows arrows={arrows} orientation={orientation} />
      </div>
    </div>
  );
}
