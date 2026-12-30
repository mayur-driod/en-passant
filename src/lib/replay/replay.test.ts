import { describe, expect, it } from 'vitest';
import {
  abandonReplay,
  applyEngineReplayMove,
  applyPlayerReplayMove,
  createReplaySession,
  findReplayCandidates,
  qualifyReplayMoment,
  replayAttemptId,
  resignReplay,
  sessionFromAttempt,
  toReplayAttempt,
} from './replay';
import type { Analysis, MoveReview, PositionEval, StoredGame } from '@/lib/types';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// White has a simple mate in one: Qxf7# (Scholar's mate from after 1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6).
const MATE_FEN = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
// White can promote immediately on g8=Q+ (with king safety below).
const PROMO_FEN = '4k3/6P1/8/8/8/8/8/4K3 w - - 0 1';

function game(overrides: Partial<StoredGame> = {}): StoredGame {
  return {
    id: 'g1',
    pgn: '1. e4 *',
    white: { name: 'Alice' },
    black: { name: 'Bob' },
    userColor: 'w',
    result: 'win',
    timeClass: 'blitz',
    timeControl: '300',
    endTime: 1000,
    userKey: 'alice',
    opening: 'Test',
    source: 'chesscom',
    ...overrides,
  };
}

function move(ply: number, partial: Partial<MoveReview> = {}): MoveReview {
  return {
    ply,
    color: ply % 2 === 1 ? 'w' : 'b',
    uci: 'e2e4',
    san: 'e4',
    winBefore: 80,
    winAfter: 85,
    loss: 0,
    badge: 'best',
    findings: [],
    ...partial,
  };
}

function pos(ply: number, fen: string, scoreValue = 3): PositionEval {
  return {
    ply,
    fen,
    lines: [{ score: { type: 'mate', value: scoreValue }, pv: ['h5f7'] }],
    nodes: 1,
  };
}

function analysis(overrides: Partial<Analysis> = {}): Analysis {
  return {
    gameId: 'g1',
    version: 12,
    status: 'complete',
    positions: [pos(0, MATE_FEN, 3), pos(1, MATE_FEN, 3)],
    moves: [move(1, { uci: 'h5f7', san: 'Qxf7#', winBefore: 90 })],
    accuracy: { w: 90, b: 70 },
    keyMoments: [1],
    ...overrides,
  };
}

describe('Replay qualification', () => {
  it('qualifies a winning position before the user move and exposes the verified line', () => {
    const result = qualifyReplayMoment(analysis(), 1, 'w');
    expect(result.qualified).toBe(true);
    expect(result.candidate).toMatchObject({
      ply: 1,
      fen: MATE_FEN,
      color: 'w',
      winPercent: 100,
      bestSan: 'Qxf7#',
      isKeyMoment: true,
    });
  });

  it('rejects opponent moves, losing positions and incomplete analyses', () => {
    const a = analysis({ positions: [pos(0, START, -3), pos(1, MATE_FEN, 3)] });
    expect(qualifyReplayMoment(a, 1, 'w')).toEqual({ qualified: false, reason: 'not-winning' });
    expect(qualifyReplayMoment(analysis(), 1, 'b')).toEqual({ qualified: false, reason: 'not-user-move' });
    expect(qualifyReplayMoment(analysis({ status: 'partial' }), 1, 'w')).toEqual({ qualified: false, reason: 'no-analysis' });
    expect(qualifyReplayMoment(analysis(), 99, 'w')).toEqual({ qualified: false, reason: 'missing-position' });
  });

  it('finds all qualifying user moves with key moments first', () => {
    const a = analysis({
      keyMoments: [2],
      moves: [move(1, { winBefore: 90 }), move(2, { color: 'w', winBefore: 70 }), move(3, { color: 'b', winBefore: 99 })],
      positions: [pos(0, MATE_FEN, 3), pos(1, MATE_FEN, 2), pos(2, START, 1)],
    });
    const candidates = findReplayCandidates(game(), a);
    expect(candidates.map((c) => c.ply)).toEqual([2, 1]);
    expect(candidates[0].isKeyMoment).toBe(true);
  });
});

describe('Replay state machine', () => {
  const candidate = {
    ply: 1,
    fen: MATE_FEN,
    color: 'w' as const,
    winPercent: 95,
    bestLine: ['h5f7'],
    bestSan: 'Qxf7#',
    isKeyMoment: true,
    sourceSan: 'Qxe5+',
  };

  function fresh() {
    return createReplaySession({ candidate, sourceGameId: 'g1', userKey: 'alice', analysisVersion: 12, now: 1000 });
  }

  it('wins immediately on checkmate and rejects illegal moves without changing state', () => {
    const session = fresh();
    const illegal = applyPlayerReplayMove(session, 'a1a8', { now: 1500 });
    expect(illegal.ok).toBe(false);
    if (!illegal.ok) expect(illegal.session).toBe(session);

    const mate = applyPlayerReplayMove(session, 'h5f7', { now: 1500 });
    expect(mate.ok).toBe(true);
    if (!mate.ok) return;
    expect(mate.session.phase).toBe('won');
    expect(mate.session.winReason).toBe('checkmate');
    expect(mate.session.playerMoves).toBe(1);
    expect(mate.session.elapsedMs).toBe(500);
    expect(mate.session.takeaway).toContain('Checkmate');
  });

  it('does not allow moves on the wrong turn or after completion', () => {
    const session = fresh();
    const illegalTurn = applyEngineReplayMove(session, 'e8e7');
    expect(illegalTurn.ok).toBe(false);
    const mate = applyPlayerReplayMove(session, 'h5f7');
    expect(mate.ok).toBe(true);
    if (mate.ok) {
      const after = applyPlayerReplayMove(mate.session, 'h5f7');
      expect(after.ok).toBe(false);
    }
  });

  it('handles an ordinary player move then engine reply and updates clocks', () => {
    const candidate2 = { ...candidate, fen: PROMO_FEN, bestLine: ['g7g8q'], bestSan: 'g8=Q+' };
    const session = createReplaySession({ candidate: candidate2, sourceGameId: 'g1', userKey: 'alice', analysisVersion: 12, now: 1000 });
    const played = applyPlayerReplayMove(session, 'g7g8q', { now: 1600 });
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    // Without verification a promotion does not auto-win.
    expect(played.session.phase).toBe('engine');
    expect(played.session.playerMoves).toBe(1);
    const reply = applyEngineReplayMove(played.session, 'e8d7', { now: 2200 });
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(reply.session.phase).toBe('player');
    expect(reply.session.elapsedMs).toBe(1200);
    expect(reply.session.moves).toEqual(['g7g8q', 'e8d7']);
  });

  it('counts a verified decisive promotion as a win', () => {
    const candidate2 = { ...candidate, fen: PROMO_FEN, bestLine: ['g7g8q'], bestSan: 'g8=Q+' };
    const session = createReplaySession({ candidate: candidate2, sourceGameId: 'g1', userKey: 'alice', analysisVersion: 12, now: 1000 });
    const played = applyPlayerReplayMove(session, 'g7g8q', { promotionDecisive: true });
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    expect(played.session.phase).toBe('won');
    expect(played.session.winReason).toBe('promotion');
  });

  it('loses when the 40-move player limit is reached without a win', () => {
    const longFen = '7k/8/8/8/8/8/6P1/6K1 w - - 0 1';
    const longCandidate = { ...candidate, fen: longFen };
    let session = createReplaySession({ candidate: longCandidate, sourceGameId: 'g1', userKey: 'alice', analysisVersion: 12, now: 0 });
    // Use the limit boundary directly; the pawn prevents an insufficient-material draw.
    session = { ...session, playerMoves: 39, phase: 'player', fen: longFen };
    const played = applyPlayerReplayMove(session, 'g1f2', { now: 100 });
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    expect(played.session.phase).toBe('lost');
    expect(played.session.lossReason).toBe('limit');
  });

  it('loses if the engine checkmates the player', () => {
    // After 1.f3 e5 2.g4 d5, White waits with a3 and Black has Qh4#.
    const beforeFoolsMate = 'rnbqkbnr/ppp2ppp/8/3pp3/6P1/5P2/PPPPP2P/RNBQKBNR w KQkq - 0 3';
    const session = createReplaySession({
      candidate: { ...candidate, fen: beforeFoolsMate, color: 'w' },
      sourceGameId: 'g1',
      userKey: 'alice',
      analysisVersion: 12,
    });
    const afterWhite = applyPlayerReplayMove(session, 'a2a3');
    expect(afterWhite.ok).toBe(true);
    if (!afterWhite.ok) return;
    expect(afterWhite.session.phase).toBe('engine');
    const engineMate = applyEngineReplayMove(afterWhite.session, 'd8h4');
    expect(engineMate.ok).toBe(true);
    if (!engineMate.ok) return;
    expect(engineMate.session.phase).toBe('lost');
    expect(engineMate.session.lossReason).toBe('engine-mate');
  });

  it('supports resign, abandon and restart without double-counting attempt ids', () => {
    const session = fresh();
    expect(resignReplay(session, 2000)).toMatchObject({ phase: 'lost', lossReason: 'resigned' });
    const abandoned = abandonReplay(session, 2000);
    expect(abandoned).toMatchObject({ phase: 'lost', lossReason: 'abandoned' });
    // Resigning an already finished game does not alter it.
    const finished = resignReplay(session, 2000);
    expect(resignReplay(finished, 3000)).toBe(finished);
    expect(replayAttemptId('g1', 1, 12, 'alice')).toBe('alice:g1:1:12');
    const attempt = toReplayAttempt(finished);
    expect(attempt.status).toBe('lost');
    expect(attempt.moves).toEqual([]);
    expect(sessionFromAttempt(attempt, { bestLine: [] })).toBeNull();
  });

  it('resumes an in-progress attempt to the same position', () => {
    const candidate2 = { ...candidate, fen: PROMO_FEN, bestLine: ['g7g8q'], bestSan: 'g8=Q+' };
    let session = createReplaySession({ candidate: candidate2, sourceGameId: 'g1', userKey: 'alice', analysisVersion: 12, now: 1000 });
    const played = applyPlayerReplayMove(session, 'g7g8q', { now: 1500 });
    expect(played.ok).toBe(true);
    if (!played.ok) return;
    const reply = applyEngineReplayMove(played.session, 'e8d7', { now: 2000 });
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    session = reply.session;
    const attempt = toReplayAttempt(session);
    const resumed = sessionFromAttempt(attempt, { bestLine: ['g7g8q'], now: 3000 });
    expect(resumed).not.toBeNull();
    expect(resumed?.fen).toBe(session.fen);
    expect(resumed?.moves).toEqual(session.moves);
    expect(resumed?.playerMoves).toBe(1);
    expect(resumed?.phase).toBe('player');
  });
});
