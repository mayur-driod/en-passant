import { Chess, type Move, type Square } from 'chess.js';
import { REPLAY_CONFIG } from '@/lib/config';
import { winPercent } from '@/lib/analysis/winPercent';
import type { Analysis, Color, ReplayAttempt, ReplayStatus, StoredGame } from '@/lib/types';

export interface ReplayCandidate {
  /** Ply of the user's move that is being converted. */
  ply: number;
  /** Position before the user's move. */
  fen: string;
  color: Color;
  winPercent: number;
  bestLine: string[];
  bestSan: string;
  isKeyMoment: boolean;
  sourceSan: string;
}

export interface ReplayQualification {
  qualified: boolean;
  reason?: 'no-analysis' | 'not-user-move' | 'not-winning' | 'missing-position';
  candidate?: ReplayCandidate;
}

function sideToMove(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

function sanForFirstLine(fen: string, pv: string[]): string {
  const first = pv[0];
  if (!first) return '';
  try {
    const chess = new Chess(fen);
    const move = chess.move({
      from: first.slice(0, 2),
      to: first.slice(2, 4),
      promotion: first[4] ?? 'q',
    });
    return move.san;
  } catch {
    return first;
  }
}

/**
 * A source moment qualifies when the user is to move in a position their own
 * analysed best line already evaluates as clearly winning. This reuses the V1
 * win% maths and never invents a new evaluation.
 */
export function qualifyReplayMoment(analysis: Analysis | null, ply: number, color: Color): ReplayQualification {
  if (!analysis || analysis.status !== 'complete') return { qualified: false, reason: 'no-analysis' };
  const move = analysis.moves[ply - 1];
  if (!move) return { qualified: false, reason: 'missing-position' };
  if (move.color !== color) return { qualified: false, reason: 'not-user-move' };
  const before = analysis.positions[ply - 1];
  if (!before) return { qualified: false, reason: 'missing-position' };
  if (sideToMove(before.fen) !== color) return { qualified: false, reason: 'not-user-move' };
  const top = before.lines[0];
  if (!top) return { qualified: false, reason: 'not-winning' };
  const win = winPercent(top.score, color);
  if (win < REPLAY_CONFIG.winningWinPercent) return { qualified: false, reason: 'not-winning' };
  const bestLine = top.pv.slice();
  const candidate: ReplayCandidate = {
    ply,
    fen: before.fen,
    color,
    winPercent: win,
    bestLine,
    bestSan: sanForFirstLine(before.fen, bestLine),
    isKeyMoment: analysis.keyMoments.includes(ply),
    sourceSan: move.san,
  };
  return { qualified: true, candidate };
}

/** All user moves from a completed analysis that qualify for Replay It Out. */
export function findReplayCandidates(game: StoredGame, analysis: Analysis | null): ReplayCandidate[] {
  if (!analysis || analysis.status !== 'complete') return [];
  const plies = new Set<number>();
  for (const ply of analysis.keyMoments) plies.add(ply);
  for (const move of analysis.moves) {
    if (move.color === game.userColor && move.winBefore >= REPLAY_CONFIG.winningWinPercent) plies.add(move.ply);
  }
  const candidates: ReplayCandidate[] = [];
  for (const ply of [...plies].sort((a, b) => a - b)) {
    const result = qualifyReplayMoment(analysis, ply, game.userColor);
    if (result.qualified && result.candidate) candidates.push(result.candidate);
  }
  // Key moments first, then stronger winning chances, then game order.
  return candidates.sort((a, b) => {
    if (a.isKeyMoment !== b.isKeyMoment) return a.isKeyMoment ? -1 : 1;
    return b.winPercent - a.winPercent || a.ply - b.ply;
  });
}

export function replayAttemptId(
  sourceGameId: string,
  sourcePly: number,
  analysisVersion: number,
  userKey: string,
): string {
  return `${userKey}:${sourceGameId}:${sourcePly}:${analysisVersion}`;
}

export type ReplayLossReason = 'limit' | 'draw' | 'stalemate' | 'engine-mate' | 'resigned' | 'abandoned';

export interface ReplaySession {
  id: string;
  userKey: string;
  sourceGameId: string;
  sourcePly: number;
  initialFen: string;
  userColor: Color;
  bestLine: string[];
  analysisVersion: number;
  /** Whose turn it is while the session is active. */
  phase: 'player' | 'engine' | 'won' | 'lost';
  fen: string;
  /** UCI moves played in the practice game (player and engine). */
  moves: string[];
  /** Player moves made so far; the V1 limit is 40. */
  playerMoves: number;
  lastMove: { from: string; to: string } | null;
  lossReason?: ReplayLossReason;
  winReason?: 'checkmate' | 'promotion';
  startedAt: number;
  elapsedMs: number;
  updatedAt: number;
  completedAt?: number;
  takeaway?: string;
}

function applyUciToChess(chess: Chess, uci: string): Move | null {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  try {
    const move = chess.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      promotion: uci[4] ?? 'q',
    });
    return move ?? null;
  } catch {
    return null;
  }
}

function isTerminalDraw(chess: Chess): boolean {
  return chess.isStalemate() || chess.isDraw() || chess.isThreefoldRepetition();
}

export function createReplaySession(args: {
  candidate: ReplayCandidate;
  sourceGameId: string;
  userKey: string;
  analysisVersion: number;
  now?: number;
}): ReplaySession {
  const now = args.now ?? Date.now();
  return {
    id: replayAttemptId(args.sourceGameId, args.candidate.ply, args.analysisVersion, args.userKey),
    userKey: args.userKey,
    sourceGameId: args.sourceGameId,
    sourcePly: args.candidate.ply,
    initialFen: args.candidate.fen,
    userColor: args.candidate.color,
    bestLine: args.candidate.bestLine,
    analysisVersion: args.analysisVersion,
    phase: 'player',
    fen: args.candidate.fen,
    moves: [],
    playerMoves: 0,
    lastMove: null,
    startedAt: now,
    elapsedMs: 0,
    updatedAt: now,
  };
}

/** Refresh elapsed time without changing the position. */
export function touchReplayClock(session: ReplaySession, now: number = Date.now(), active = true): ReplaySession {
  if (!active || session.phase === 'won' || session.phase === 'lost') return session;
  return { ...session, elapsedMs: session.elapsedMs + Math.max(0, now - session.updatedAt), updatedAt: now };
}

export type ReplayMoveResult =
  | { ok: true; session: ReplaySession }
  | { ok: false; error: string; session: ReplaySession };

/**
 * Apply a legal player move. Checkmate wins immediately. A promotion wins only
 * when the caller has verified (usually with the engine) that the resulting
 * position is decisive. The 40-player-move limit is checked after a non-winning
 * move so a mate on move 40 still counts.
 */
export function applyPlayerReplayMove(
  session: ReplaySession,
  uci: string,
  options: { now?: number; promotionDecisive?: boolean } = {},
): ReplayMoveResult {
  if (session.phase !== 'player') return { ok: false, error: 'It is not your turn.', session };
  const now = options.now ?? Date.now();
  const chess = new Chess(session.fen);
  if (session.fen.split(' ')[1] !== session.userColor) {
    return { ok: false, error: 'The board is not ready for your move.', session };
  }
  const move = applyUciToChess(chess, uci);
  if (!move) return { ok: false, error: 'That move is not legal here.', session };
  const elapsed = session.elapsedMs + Math.max(0, now - session.updatedAt);
  const lastMove = { from: move.from, to: move.to };
  const moves = [...session.moves, `${move.from}${move.to}${move.promotion ?? ''}`];
  const playerMoves = session.playerMoves + 1;
  const base: ReplaySession = {
    ...session,
    fen: chess.fen(),
    moves,
    playerMoves,
    lastMove,
    elapsedMs: elapsed,
    updatedAt: now,
  };

  if (chess.isCheckmate()) {
    const finished: ReplaySession = {
      ...base,
      phase: 'won',
      winReason: 'checkmate',
      completedAt: now,
      takeaway: `Checkmate in ${playerMoves} ${playerMoves === 1 ? 'move' : 'moves'}. You converted the winning position.`,
    };
    return { ok: true, session: finished };
  }

  if (move.promotion && options.promotionDecisive) {
    const finished: ReplaySession = {
      ...base,
      phase: 'won',
      winReason: 'promotion',
      completedAt: now,
      takeaway: `Promotion to a decisive advantage in ${playerMoves} ${playerMoves === 1 ? 'move' : 'moves'}. You converted the winning position.`,
    };
    return { ok: true, session: finished };
  }

  if (isTerminalDraw(chess)) {
    const finished: ReplaySession = {
      ...base,
      phase: 'lost',
      lossReason: chess.isStalemate() ? 'stalemate' : 'draw',
      completedAt: now,
      takeaway: 'The game ended in a draw, so the winning advantage was not converted.',
    };
    return { ok: true, session: finished };
  }

  if (playerMoves >= REPLAY_CONFIG.maxPlayerMoves) {
    const finished: ReplaySession = {
      ...base,
      phase: 'lost',
      lossReason: 'limit',
      completedAt: now,
      takeaway: `The ${REPLAY_CONFIG.maxPlayerMoves}-move conversion limit ran out. Restart and look for forcing checks and pawn breaks first.`,
    };
    return { ok: true, session: finished };
  }

  return { ok: true, session: { ...base, phase: 'engine' } };
}

/** Apply the engine's reply. If it mates or draws, the conversion failed. */
export function applyEngineReplayMove(
  session: ReplaySession,
  uci: string,
  options: { now?: number } = {},
): ReplayMoveResult {
  if (session.phase !== 'engine') return { ok: false, error: 'It is not the engine’s turn.', session };
  const now = options.now ?? Date.now();
  const chess = new Chess(session.fen);
  const move = applyUciToChess(chess, uci);
  if (!move) return { ok: false, error: 'The engine returned an illegal move.', session };
  const elapsed = session.elapsedMs + Math.max(0, now - session.updatedAt);
  const lastMove = { from: move.from, to: move.to };
  const moves = [...session.moves, `${move.from}${move.to}${move.promotion ?? ''}`];
  const base: ReplaySession = {
    ...session,
    fen: chess.fen(),
    moves,
    lastMove,
    elapsedMs: elapsed,
    updatedAt: now,
  };

  if (chess.isCheckmate()) {
    return {
      ok: true,
      session: {
        ...base,
        phase: 'lost',
        lossReason: 'engine-mate',
        completedAt: now,
        takeaway: 'The engine found a mating attack after a slip. Restart and check forcing replies before committing.',
      },
    };
  }
  if (isTerminalDraw(chess)) {
    return {
      ok: true,
      session: {
        ...base,
        phase: 'lost',
        lossReason: chess.isStalemate() ? 'stalemate' : 'draw',
        completedAt: now,
        takeaway: 'The game ended in a draw, so the winning advantage was not converted.',
      },
    };
  }
  return { ok: true, session: { ...base, phase: 'player' } };
}

export function resignReplay(session: ReplaySession, now: number = Date.now()): ReplaySession {
  if (session.phase === 'won' || session.phase === 'lost') return session;
  return {
    ...session,
    phase: 'lost',
    lossReason: 'resigned',
    elapsedMs: session.elapsedMs + Math.max(0, now - session.updatedAt),
    updatedAt: now,
    completedAt: now,
    takeaway: 'You ended the attempt early. Restart when you are ready to convert the position.',
  };
}

export function abandonReplay(session: ReplaySession, now: number = Date.now()): ReplaySession {
  if (session.phase === 'won' || session.phase === 'lost') return session;
  return {
    ...session,
    phase: 'lost',
    lossReason: 'abandoned',
    elapsedMs: session.elapsedMs + Math.max(0, now - session.updatedAt),
    updatedAt: now,
    completedAt: now,
    takeaway: 'You left before converting the position. The source game is unchanged.',
  };
}

export function replayStatus(session: ReplaySession): ReplayStatus {
  if (session.phase === 'won') return 'won';
  if (session.phase === 'lost') return 'lost';
  return 'in_progress';
}

/** Convert a session into a persisted attempt record. Terminal status never changes. */
export function toReplayAttempt(session: ReplaySession): ReplayAttempt {
  return {
    id: session.id,
    userKey: session.userKey,
    sourceGameId: session.sourceGameId,
    sourcePly: session.sourcePly,
    initialFen: session.initialFen,
    userColor: session.userColor,
    bestLine: session.bestLine,
    status: replayStatus(session),
    moves: session.moves,
    elapsedMs: session.elapsedMs,
    analysisVersion: session.analysisVersion,
    startedAt: session.startedAt,
    updatedAt: session.updatedAt,
    completedAt: session.completedAt,
    takeaway: session.takeaway,
  };
}

/** Resume an in-progress attempt only; completed attempts stay complete on reload. */
export function sessionFromAttempt(attempt: ReplayAttempt, fallback: { bestLine: string[]; now?: number }): ReplaySession | null {
  if (attempt.status !== 'in_progress') return null;
  const now = fallback.now ?? Date.now();
  const chess = new Chess(attempt.initialFen);
  let lastMove: { from: string; to: string } | null = null;
  let playerMoves = 0;
  for (const uci of attempt.moves) {
    const move = applyUciToChess(chess, uci);
    if (!move) return null;
    lastMove = { from: move.from, to: move.to };
    if (move.color === attempt.userColor) playerMoves += 1;
  }
  const side = chess.fen().split(' ')[1] === 'b' ? 'b' : 'w';
  const phase: ReplaySession['phase'] = side === attempt.userColor ? 'player' : 'engine';
  return {
    id: attempt.id,
    userKey: attempt.userKey,
    sourceGameId: attempt.sourceGameId,
    sourcePly: attempt.sourcePly,
    initialFen: attempt.initialFen,
    userColor: attempt.userColor,
    bestLine: fallback.bestLine,
    analysisVersion: attempt.analysisVersion,
    phase,
    fen: chess.fen(),
    moves: attempt.moves.slice(),
    playerMoves,
    lastMove,
    startedAt: attempt.startedAt,
    elapsedMs: attempt.elapsedMs,
    updatedAt: now,
  };
}

/** Best-effort final FEN from a session (used for accessibility labels). */
export function replaySideToMove(session: ReplaySession): Color {
  return session.fen.split(' ')[1] === 'b' ? 'b' : 'w';
}
