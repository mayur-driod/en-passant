import { cn } from '@/components/ui/cn';

/**
 * Brand mark: two pixel pawns side by side with a short diagonal dashed arrow —
 * the "en passant" capture slipping past. Drawn on an 8×8 pixel grid.
 */
export function LogoMark({ className, size = 32 }: { className?: string; size?: number }) {
  // Each cell is 1 unit on a 12×12 grid. "a" = amber pawn, "c" = cream pawn, "d" = dashed arrow.
  const pawnA = [
    [3, 1], [4, 1],
    [3, 2], [4, 2],
    [2, 3], [3, 3], [4, 3], [5, 3],
    [3, 4], [4, 4],
    [2, 5], [3, 5], [4, 5], [5, 5],
    [2, 6], [3, 6], [4, 6], [5, 6],
    [1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7],
  ] as const;
  const pawnB = [
    [7, 3], [8, 3],
    [7, 4], [8, 4],
    [6, 5], [7, 5], [8, 5], [9, 5],
    [7, 6], [8, 6],
    [6, 7], [7, 7], [8, 7], [9, 7],
    [6, 8], [7, 8], [8, 8], [9, 8],
    [5, 9], [6, 9], [7, 9], [8, 9], [9, 9], [10, 9],
  ] as const;
  const dashes = [
    [1, 10], [2, 9], [4, 8], [5, 7],
  ] as const;
  const arrowHead = [[0, 9], [0, 11], [2, 11]] as const;
  return (
    <svg
      viewBox="0 0 12 12"
      width={size}
      height={size}
      className={cn('shrink-0', className)}
      aria-hidden
      shapeRendering="crispEdges"
    >
      {pawnA.map(([x, y]) => (
        <rect key={`a${x}-${y}`} x={x} y={y} width="1" height="1" fill="var(--accent)" />
      ))}
      {pawnB.map(([x, y]) => (
        <rect key={`b${x}-${y}`} x={x} y={y} width="1" height="1" fill="var(--text)" />
      ))}
      {dashes.map(([x, y]) => (
        <rect key={`d${x}-${y}`} x={x} y={y} width="1" height="1" fill="var(--idea)" opacity="0.9" />
      ))}
      {arrowHead.map(([x, y]) => (
        <rect key={`h${x}-${y}`} x={x} y={y} width="1" height="1" fill="var(--idea)" />
      ))}
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <LogoMark size={28} />
      <span className="font-display text-[17px] font-semibold tracking-tight text-text">
        En&nbsp;Passant
      </span>
    </span>
  );
}
