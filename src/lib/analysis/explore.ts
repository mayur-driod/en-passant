import type { CoachScript } from '@/lib/coach/script';
import { buildCoachScript } from '@/lib/coach/script';
import type { Badge, Color, Finding, MoveReview, Score } from '@/lib/types';
import { classifyMove } from './classify';
import { applyUci, parsedMoveFromUci, uciToSan, type ParsedMove } from './parseGame';
import { collectFindings, evaluatePosition, type AnalysisEngine } from './runner';
import { winPercent } from './winPercent';

export interface ExploreAlternativeArgs {
  fenBefore: string;
  playedUci: string;
  /** Mover's colour. */
  color: Color;
  /** Lines for the position before the move (White-view, best first). */
  linesBefore: { score: Score; pv: string[] }[];
  previousMove?: ParsedMove;
  engine: AnalysisEngine;
  nodes: number;
  multipv: number;
  signal?: AbortSignal;
  onInfo?: (info: { depth: number; nodes: number; score: Score }) => void;
}

export interface ReplyStep {
  uci: string;
  san: string;
  fen: string;
}

export interface AlternativeResult {
  /** The move the player tried instead. */
  playedUci: string;
  playedSan: string;
  /** Position after the tried move. */
  fenAfter: string;
  bestUci: string | null;
  bestSan: string;
  winBefore: number;
  winAfter: number;
  loss: number;
  badge: Badge;
  findings: Finding[];
  /** Opponent's best reply and follow-up, up to 4 plies, starting from fenAfter. */
  reply: ReplyStep[];
  /** Verified coach script for the alternative, ready for Pip's bubbles. */
  script: CoachScript;
  review: MoveReview;
  linesAfter: { score: Score; pv: string[] }[];
}

/**
 * F7 "Why not my move?": analyse any legal alternative with a deep search,
 * show the win% change and up to 4 plies of the opponent's reply.
 * Returns null when the move is illegal or the before-position has no line.
 */
export async function exploreAlternative(args: ExploreAlternativeArgs): Promise<AlternativeResult | null> {
  const { fenBefore, playedUci, color, linesBefore, engine, nodes, multipv, signal } = args;
  const parsed = parsedMoveFromUci(fenBefore, playedUci, 1);
  if (!parsed || linesBefore.length === 0) return null;

  const afterPos = await evaluatePosition({
    engine,
    fen: parsed.fenAfter,
    ply: 1,
    multipv,
    nodes,
    deep: true,
    signal,
    onInfo: (depth, searchNodes, liveScore) => args.onInfo?.({ depth, nodes: searchNodes, score: liveScore }),
  });

  const winBefore = winPercent(linesBefore[0].score, color);
  const winAfter = winPercent(afterPos.lines[0].score, color);
  const classified = classifyMove({
    move: parsed,
    previousMove: args.previousMove,
    linesBefore,
    winBefore,
    winAfter,
  });
  const beforePv = linesBefore[0]?.pv ?? [];
  const afterPv = afterPos.lines[0]?.pv ?? [];
  const findings = collectFindings({
    fenBefore,
    fenAfter: parsed.fenAfter,
    userColor: color,
    playedUci,
    badge: classified.badge,
    beforePv,
    afterPv,
  });

  const review: MoveReview = {
    ply: 1,
    color,
    uci: parsed.uci,
    san: parsed.san,
    winBefore: Math.round(winBefore * 100) / 100,
    winAfter: Math.round(winAfter * 100) / 100,
    loss: Math.round(classified.loss * 100) / 100,
    badge: classified.badge,
    findings,
  };

  const beforePos = { ply: 0, fen: fenBefore, lines: linesBefore, nodes: 0 };
  const after = { ...afterPos, ply: 1, fen: parsed.fenAfter };
  const script = buildCoachScript({ move: review, positions: [beforePos, after], tone: 'gentle' });

  // Up to four plies of the reply, each with the FEN after it is played.
  const reply: ReplyStep[] = [];
  let fen = parsed.fenAfter;
  for (const uci of afterPv.slice(0, 4)) {
    const applied = applyUci(fen, uci);
    if (!applied) break;
    reply.push({ uci, san: applied.san, fen: applied.fen });
    fen = applied.fen;
  }

  const bestUci = linesBefore[0]?.pv[0] ?? null;
  return {
    playedUci: parsed.uci,
    playedSan: parsed.san,
    fenAfter: parsed.fenAfter,
    bestUci,
    bestSan: bestUci ? uciToSan(fenBefore, bestUci) ?? bestUci : parsed.san,
    winBefore: review.winBefore,
    winAfter: review.winAfter,
    loss: review.loss,
    badge: review.badge,
    findings,
    reply,
    script,
    review,
    linesAfter: afterPos.lines,
  };
}
