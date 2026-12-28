import { Chess } from 'chess.js';
import { ANALYSIS_CONFIG, analysisVersionFor, type AnalysisDepthSetting } from '@/lib/config';
import type { Analysis, Color, Finding, MoveReview, PositionEval, Score, StoredGame } from '@/lib/types';
import { detectMotifs } from '@/lib/motifs';
import { accuracyForMoves } from './accuracy';
import { canSacrificeForMaterial, classifyMove, sameUci } from './classify';
import { selectKeyMoments } from './moments';
import { isBookPosition } from './openings';
import { parsePgn, type ParsedGame, type ParsedMove } from './parseGame';
import { toWhiteScore, winPercent } from './winPercent';
import type { SearchResult } from '@/lib/engine/uci';

/** The slice of EngineClient the runner needs; lets tests inject a fake engine. */
export interface AnalysisEngine {
  analyze(
    fen: string,
    options: {
      multipv: number;
      nodes: number;
      signal?: AbortSignal;
      onInfo?: (info: { depth: number; nodes: number; score: Score; multipv: number }) => void;
    },
  ): Promise<SearchResult>;
}

export type AnalysisStage = 'preparing' | 'quick' | 'deep' | 'coaching' | 'done';

export interface AnalysisProgress {
  stage: AnalysisStage;
  positionsDone: number;
  totalPositions: number;
  totalMoves: number;
  deepDone: number;
  deepTotal: number;
  searchDepth?: number;
  searchNodes?: number;
  liveScore?: Score;
}

export interface RunAnalysisArgs {
  game: StoredGame;
  depth: AnalysisDepthSetting;
  engine: AnalysisEngine;
  /** Partial analysis from an earlier cancelled run. Resumed when versions match. */
  previous?: Analysis | null;
  signal?: AbortSignal;
  onProgress?: (progress: AnalysisProgress) => void;
  /** Called with a resumable partial snapshot after each saved position. */
  onPartial?: (partial: Analysis) => void;
  now?: () => number;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : '';
}

function isAbort(error: unknown): boolean {
  return errorName(error) === 'AbortError';
}

/** Terminal positions never reach the engine. Scores are stored White-view. */
export function terminalPosition(fen: string, ply: number): PositionEval | null {
  const chess = new Chess(fen);
  const legalMoves = chess.moves().length;
  const side = chess.turn();
  if (chess.isCheckmate()) {
    // The side to move is mated: mate for the other colour.
    const score: Score = { type: 'mate', value: side === 'w' ? -1 : 1 };
    return { ply, fen, lines: [{ score, pv: [] }], nodes: 0, legalMoves };
  }
  if (chess.isStalemate() || legalMoves === 0 || chess.isDraw()) {
    return { ply, fen, lines: [{ score: { type: 'cp', value: 0 }, pv: [] }], nodes: 0, legalMoves };
  }
  return null;
}

export async function evaluatePosition(args: {
  engine: AnalysisEngine;
  fen: string;
  ply: number;
  multipv: number;
  nodes: number;
  deep: boolean;
  signal?: AbortSignal;
  onInfo?: (depth: number, nodes: number, score: Score) => void;
}): Promise<PositionEval> {
  const { engine, fen, ply, multipv, nodes, deep, signal } = args;
  const terminal = terminalPosition(fen, ply);
  if (terminal) return { ...terminal, deep };

  const sideToMove: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const result = await engine.analyze(fen, {
    multipv,
    nodes,
    signal,
    onInfo: (info) => args.onInfo?.(info.depth, info.nodes, info.score),
  });
  if (result.lines.length === 0) {
    throw new Error('The engine returned no lines for this position.');
  }
  return {
    ply,
    fen,
    lines: result.lines.map((line) => ({ score: toWhiteScore(line.score, sideToMove), pv: line.pv })),
    nodes: result.nodes,
    deep,
    legalMoves: new Chess(fen).moves().length,
  };
}

interface DeepTargets {
  targets: number[];
  /** Quick-pass loss for each move, indexed by move index (ply - 1). */
  quickLosses: number[];
}

function findDeepTargets(parsed: ParsedGame, positions: PositionEval[]): DeepTargets {
  const targets = new Set<number>();
  const quickLosses: number[] = [];
  for (let i = 0; i < parsed.moves.length; i += 1) {
    const move = parsed.moves[i];
    const before = positions[i];
    const after = positions[i + 1];
    if (!before || !after || before.lines.length === 0 || after.lines.length === 0) {
      quickLosses.push(0);
      continue;
    }
    const winBefore = winPercent(before.lines[0].score, move.color);
    const winAfter = winPercent(after.lines[0].score, move.color);
    const isBest = sameUci(move.uci, before.lines[0].pv[0]);
    const loss = isBest ? 0 : Math.max(0, winBefore - winAfter);
    quickLosses.push(loss);

    if (isBookPosition(move.fenAfter)) continue;

    const possibleBrilliant =
      isBest &&
      loss < ANALYSIS_CONFIG.deepLossThreshold &&
      winAfter >= 50 &&
      canSacrificeForMaterial(move.fenAfter, move.to, 2);

    if (loss >= ANALYSIS_CONFIG.deepLossThreshold || possibleBrilliant) {
      targets.add(i);
      targets.add(i + 1);
    }
  }
  return { targets: [...targets].sort((a, b) => a - b), quickLosses };
}

export interface CollectFindingsArgs {
  fenBefore: string;
  fenAfter: string;
  userColor: Color;
  playedUci: string;
  badge: MoveReview['badge'];
  beforePv: string[];
  afterPv: string[];
}

/** Run the detectors for one user move using verified engine lines. */
export function collectFindings(args: CollectFindingsArgs): Finding[] {
  const { fenBefore, fenAfter, userColor, playedUci, badge, beforePv, afterPv } = args;
  const findings: Finding[] = [];
  const opponent: Color = userColor === 'w' ? 'b' : 'w';

  if (badge === 'best' || badge === 'great' || badge === 'brilliant') {
    findings.push(
      ...detectMotifs({
        fen: fenBefore,
        line: [playedUci, ...afterPv],
        actorColor: userColor,
        side: 'caughtIt',
      }),
    );
  }

  if (badge === 'inaccuracy' || badge === 'mistake' || badge === 'blunder' || badge === 'missedWin') {
    if (afterPv.length > 0) {
      findings.push(
        ...detectMotifs({
          fen: fenAfter,
          line: afterPv,
          actorColor: opponent,
          side: 'leftBehind',
        }),
      );
    }
    if (beforePv.length > 0 && !sameUci(playedUci, beforePv[0])) {
      findings.push(
        ...detectMotifs({
          fen: fenBefore,
          line: beforePv,
          actorColor: userColor,
          side: 'passedBy',
        }),
      );
    }
  }
  return findings;
}

function buildFindings(
  game: StoredGame,
  move: ParsedMove,
  badge: MoveReview['badge'],
  positions: PositionEval[],
  index: number,
): Finding[] {
  if (move.color !== game.userColor) return [];
  return collectFindings({
    fenBefore: move.fenBefore,
    fenAfter: move.fenAfter,
    userColor: game.userColor,
    playedUci: move.uci,
    badge,
    beforePv: positions[index]?.lines[0]?.pv ?? [],
    afterPv: positions[index + 1]?.lines[0]?.pv ?? [],
  });
}

export function buildMoveReviews(game: StoredGame, parsed: ParsedGame, positions: PositionEval[]): MoveReview[] {
  return parsed.moves.map((move, index) => {
    const before = positions[index];
    const after = positions[index + 1];
    const linesBefore = before.lines;
    const winBefore = winPercent(linesBefore[0].score, move.color);
    const winAfter = winPercent(after.lines[0].score, move.color);
    const classified = classifyMove({
      move,
      previousMove: parsed.moves[index - 1],
      linesBefore,
      winBefore,
      winAfter,
    });
    return {
      ply: move.ply,
      color: move.color,
      uci: move.uci,
      san: move.san,
      winBefore: Math.round(winBefore * 100) / 100,
      winAfter: Math.round(winAfter * 100) / 100,
      loss: Math.round(classified.loss * 100) / 100,
      badge: classified.badge,
      findings: buildFindings(game, move, classified.badge, positions, index),
      clockSeconds: move.clockSeconds,
      spentSeconds: move.spentSeconds,
    };
  });
}

function makePartial(args: {
  gameId: string;
  version: number;
  positions: (PositionEval | undefined)[];
  deepPlies: number[];
  deepTargets?: number[];
  pass: AnalysisStage;
  createdAt: number;
  now: number;
}): Analysis {
  return {
    gameId: args.gameId,
    version: args.version,
    status: 'partial',
    positions: args.positions.filter((position): position is PositionEval => Boolean(position)),
    moves: [],
    accuracy: { w: 0, b: 0 },
    keyMoments: [],
    pass: args.pass === 'quick' ? 'quick' : 'deep',
    deepPlies: [...args.deepPlies],
    deepTargets: args.deepTargets,
    createdAt: args.createdAt,
    updatedAt: args.now,
  };
}

/**
 * Run the two-pass analysis pipeline for one game:
 * 1. quick pass (MultiPV 2) over every position, streaming partial progress;
 * 2. deep pass (MultiPV 3) where loss ≥ 5 or a brilliant sacrifice is possible;
 * 3. classify moves, detect motifs, choose key moments and compute accuracy.
 * Returns a partial Analysis when cancelled, or a complete one.
 */
export async function runAnalysis(args: RunAnalysisArgs): Promise<Analysis> {
  const { game, depth, engine, signal, onProgress, onPartial } = args;
  const now = args.now ?? (() => Date.now());
  const version = analysisVersionFor(depth);
  const profile = ANALYSIS_CONFIG.profiles[depth];
  const parsed = parsePgn(game.pgn, { timeControl: game.timeControl });
  const totalPositions = parsed.moves.length + 1;
  const totalMoves = parsed.moves.length;
  const createdAt = args.previous?.version === version && args.previous.createdAt ? args.previous.createdAt : now();

  const positions: (PositionEval | undefined)[] = new Array(totalPositions);
  const deepDone = new Set<number>();
  const canResume = args.previous?.status === 'partial' && args.previous.version === version;

  if (canResume && args.previous) {
    // Only trust a contiguous prefix that matches the current FENs.
    for (let ply = 0; ply < totalPositions; ply += 1) {
      const existing = args.previous.positions[ply];
      if (!existing || existing.fen !== parsed.fens[ply]) break;
      positions[ply] = existing;
      if (existing.deep) deepDone.add(ply);
    }
  }

  let stage: AnalysisStage = 'quick';
  let deepTotal = 0;
  let positionsDone = 0;
  let deepTargets: number[] | null = canResume ? args.previous?.deepTargets ?? null : null;
  if (deepTargets) deepTotal = deepTargets.length;

  const emitProgress = (extra: Partial<AnalysisProgress> = {}) => {
    onProgress?.({
      stage,
      positionsDone,
      totalPositions,
      totalMoves,
      deepDone: deepDone.size,
      deepTotal,
      ...extra,
    });
  };
  const emitPartial = () => {
    onPartial?.(
      makePartial({
        gameId: game.id,
        version,
        positions,
        deepPlies: [...deepDone],
        deepTargets: deepTargets ?? undefined,
        pass: stage,
        createdAt,
        now: now(),
      }),
    );
  };

  onProgress?.({
    stage: 'preparing',
    positionsDone: 0,
    totalPositions,
    totalMoves,
    deepDone: 0,
    deepTotal: 0,
  });

  if (signal?.aborted) {
    return makePartial({
      gameId: game.id,
      version,
      positions,
      deepPlies: [...deepDone],
      deepTargets: deepTargets ?? undefined,
      pass: stage,
      createdAt,
      now: now(),
    });
  }

  try {
    // ── Quick pass ──────────────────────────────────────────────────────────
    stage = 'quick';
    let completedSinceSave = 0;
    for (let ply = 0; ply < totalPositions; ply += 1) {
      if (positions[ply]) continue;
      positions[ply] = await evaluatePosition({
        engine,
        fen: parsed.fens[ply],
        ply,
        multipv: profile.quick.multipv,
        nodes: profile.quick.nodes,
        deep: false,
        signal,
        onInfo: (searchDepth, searchNodes, liveScore) =>
          emitProgress({ searchDepth, searchNodes, liveScore }),
      });
      positionsDone = positions.filter(Boolean).length;
      emitProgress({});
      completedSinceSave += 1;
      if (completedSinceSave >= 3) {
        completedSinceSave = 0;
        emitPartial();
      }
    }
    positionsDone = positions.filter(Boolean).length;
    emitPartial();

    const completePositions = positions as PositionEval[];
    if (!deepTargets) {
      deepTargets = findDeepTargets(parsed, completePositions).targets;
    }
    const targets = deepTargets;
    deepTotal = targets.length;

    // ── Deep pass ───────────────────────────────────────────────────────────
    stage = 'deep';
    for (const ply of targets) {
      if (deepDone.has(ply) && positions[ply]?.deep) continue;
      positions[ply] = await evaluatePosition({
        engine,
        fen: parsed.fens[ply],
        ply,
        multipv: profile.deep.multipv,
        nodes: profile.deep.nodes,
        deep: true,
        signal,
        onInfo: (searchDepth, searchNodes, liveScore) =>
          emitProgress({ searchDepth, searchNodes, liveScore }),
      });
      deepDone.add(ply);
      emitProgress({});
      emitPartial();
    }

    // ── Classify, detect and choose key moments ─────────────────────────────
    stage = 'coaching';
    emitProgress({});
    const finalPositions = positions as PositionEval[];
    const moves = buildMoveReviews(game, parsed, finalPositions);
    const accuracy = accuracyForMoves(moves);
    const keyMoments = selectKeyMoments(moves, game.userColor);
    const analysis: Analysis = {
      gameId: game.id,
      version,
      status: 'complete',
      positions: finalPositions,
      moves,
      accuracy,
      keyMoments,
      createdAt,
      updatedAt: now(),
    };
    onProgress?.({
      stage: 'done',
      positionsDone: totalPositions,
      totalPositions,
      totalMoves,
      deepDone: deepDone.size,
      deepTotal,
    });
    return analysis;
  } catch (error) {
    const partial = makePartial({
      gameId: game.id,
      version,
      positions,
      deepPlies: [...deepDone],
      deepTargets: deepTargets ?? undefined,
      pass: stage,
      createdAt,
      now: now(),
    });
    onPartial?.(partial);
    if (isAbort(error)) return partial;
    throw error;
  }
}
