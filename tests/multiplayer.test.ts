import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyClockAfterMove,
  clockSnapshot,
  isFlagged,
  permissionsFor,
  resolveHostSide,
  roomStatusAfterReady,
  type GameRecord,
  type ParticipantRecord,
  type RoomRecord,
} from '@/lib/multiplayer/state';
import { MultiplayerService, ServiceError, type LiveKitConfig } from '@/server/multiplayer/service';

const SECRET = 'test-room-secret-0123456789abcdef';

function makeService(options: {
  dataFile?: string | null;
  secret?: string;
  livekit?: LiveKitConfig | null;
  rateLimit?: boolean;
  random?: () => number;
  clock?: { now: number };
} = {}) {
  const clock = options.clock ?? { now: 1_800_000_000_000 };
  const service = new MultiplayerService({
    dataFile: options.dataFile ?? null,
    secret: options.secret ?? SECRET,
    now: () => clock.now,
    random: options.random ?? (() => 0.1),
    livekit: options.livekit ?? null,
    rateLimit: options.rateLimit ?? false,
  });
  return { service, clock };
}

function expectServiceError(fn: () => unknown, code: string, status?: number) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    const serviceError = error as ServiceError;
    expect(serviceError.code).toBe(code);
    if (status !== undefined) expect(serviceError.status).toBe(status);
    return serviceError;
  }
  throw new Error(`Expected ServiceError ${code}`);
}

describe('multiplayer pure state and clocks', () => {
  it('resolves colour choices deterministically from the supplied random source', () => {
    expect(resolveHostSide('white', 0.99)).toBe('w');
    expect(resolveHostSide('black', 0.01)).toBe('b');
    expect(resolveHostSide('random', 0.2)).toBe('w');
    expect(resolveHostSide('random', 0.8)).toBe('b');
  });

  it('calculates timeouts and increments from server time', () => {
    const clock = {
      whiteMs: 60_000,
      blackMs: 60_000,
      incrementMs: 5_000,
      activeSide: 'w' as const,
      turnStartedAt: 1_000_000,
      untimed: false,
      version: 1,
    };
    expect(isFlagged(clock, 1_030_000)).toBe(false);
    expect(isFlagged(clock, 1_061_000)).toBe(true);
    const snap = clockSnapshot(clock, 1_030_000);
    expect(snap.whiteMs).toBe(30_000);
    expect(snap.blackMs).toBe(60_000);
    const next = applyClockAfterMove(clock, 1_010_000);
    expect(next.whiteMs).toBe(55_000);
    expect(next.blackMs).toBe(60_000);
    expect(next.activeSide).toBe('b');
    expect(next.turnStartedAt).toBe(1_010_000);
  });

  it('keeps clocks paused until White makes the first move', () => {
    const clock = {
      whiteMs: 300_000,
      blackMs: 300_000,
      incrementMs: 5_000,
      activeSide: 'w' as const,
      turnStartedAt: 1_000_000,
      untimed: false,
      pendingFirstMove: true,
      version: 1,
    };
    // Even well past the time control, nothing ticks or flags before the first move.
    expect(isFlagged(clock, 1_000_000 + 10 * 60_000)).toBe(false);
    const waiting = clockSnapshot(clock, 1_500_000);
    expect(waiting.whiteMs).toBe(300_000);
    expect(waiting.blackMs).toBe(300_000);
    expect(waiting.pendingFirstMove).toBe(true);
    const started = applyClockAfterMove(clock, 1_500_000);
    expect(started.whiteMs).toBe(300_000);
    expect(started.blackMs).toBe(300_000);
    expect(started.pendingFirstMove).toBe(false);
    expect(started.activeSide).toBe('b');
    expect(started.turnStartedAt).toBe(1_500_000);
    // Black's clock now runs and receives the increment after moving.
    expect(clockSnapshot(started, 1_510_000).blackMs).toBe(290_000);
    const blackMoved = applyClockAfterMove(started, 1_510_000);
    expect(blackMoved.blackMs).toBe(295_000);
    expect(blackMoved.whiteMs).toBe(300_000);
  });

  it('transitions room readiness only when both players are ready', () => {
    const now = 1000;
    const room: RoomRecord = {
      id: 'r1',
      inviteCodeHash: 'hash',
      inviteConsumedAt: now,
      hostParticipantId: 'h',
      status: 'WAITING',
      createdAt: now,
      expiresAt: now + 100000,
      settings: { timeControl: '5+0', colourChoice: 'white', hostSide: 'w', mediaDefault: 'off' },
      locked: false,
      version: 0,
      sequence: 0,
      currentGameId: null,
      gameIds: [],
    };
    const host: ParticipantRecord = {
      id: 'h',
      roomId: 'r1',
      displayName: 'Host',
      role: 'host',
      side: 'w',
      joinedAt: now,
      lastSeenAt: now,
      status: 'JOINED',
      tokenVersion: 1,
      ready: false,
    };
    const guest: ParticipantRecord = { ...host, id: 'g', displayName: 'Guest', role: 'guest', side: 'b' };
    expect(roomStatusAfterReady(room, [host, guest])).toBe('WAITING');
    expect(roomStatusAfterReady(room, [{ ...host, ready: true }, guest])).toBe('WAITING');
    expect(roomStatusAfterReady(room, [{ ...host, ready: true }, { ...guest, ready: true }])).toBe('READY');
  });

  it('permission matrix keeps host a room role, not chess privilege', () => {
    const now = 1000;
    const room = {
      id: 'r1',
      inviteCodeHash: 'h',
      inviteConsumedAt: null,
      hostParticipantId: 'h',
      status: 'IN_GAME' as const,
      createdAt: now,
      expiresAt: now + 100000,
      settings: { timeControl: '5+0' as const, colourChoice: 'white' as const, hostSide: 'w' as const, mediaDefault: 'off' as const },
      locked: false,
      version: 0,
      sequence: 0,
      currentGameId: 'g1',
      gameIds: ['g1'],
    };
    const game = {
      id: 'g1',
      roomId: 'r1',
      whiteParticipantId: 'h',
      blackParticipantId: 'g',
      whiteName: 'Host',
      blackName: 'Guest',
      timeControlLabel: '5+0',
      status: 'ACTIVE' as const,
      initialFen: 'start',
      currentFen: 'fen',
      pgn: '',
      sideToMove: 'b' as const,
      halfmove: 0,
      fullmove: 1,
      result: null,
      termination: null,
      version: 1,
      ply: 1,
      clock: { whiteMs: 60000, blackMs: 60000, incrementMs: 0, activeSide: 'b' as const, turnStartedAt: now, untimed: false, version: 1 },
      drawOffer: null,
      rematchVotes: [],
      createdAt: now,
      finishedAt: null,
    } satisfies GameRecord;
    const host: ParticipantRecord = {
      id: 'h',
      roomId: 'r1',
      displayName: 'Host',
      role: 'host',
      side: 'w',
      joinedAt: now,
      lastSeenAt: now,
      status: 'JOINED',
      tokenVersion: 1,
      ready: true,
    };
    const guest: ParticipantRecord = { ...host, id: 'g', displayName: 'Guest', role: 'guest', side: 'b' };
    expect(permissionsFor({ participant: host, room, game, now }).canMove).toBe(false);
    expect(permissionsFor({ participant: guest, room, game, now }).canMove).toBe(true);
    expect(permissionsFor({ participant: host, room, game, now }).canResign).toBe(true);
    expect(permissionsFor({ participant: guest, room, game, now }).canStart).toBe(false);
  });
});

describe('multiplayer room service', () => {
  it('creates a room with a hashed invite and creates a guest-only second seat', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ep-room-'));
    const dataFile = join(dir, 'state.json');
    try {
      const clock = { now: 2_000_000 };
      const { service } = makeService({ dataFile, clock });
      const host = service.createRoom(
        { displayName: '  Alice  ', timeControl: '10+5', colourChoice: 'black', mediaDefault: 'off' },
        { clientKey: 'ip' },
      );
      expect(host.inviteCode.length).toBeGreaterThan(12);
      expect(host.snapshot.you.side).toBe('b');
      expect(host.snapshot.room.status).toBe('WAITING');
      const raw = readFileSync(dataFile, 'utf8');
      expect(raw).not.toContain(host.inviteCode);
      const guest = service.joinRoom({ inviteCode: host.inviteCode, displayName: 'Bob' });
      expect(guest.snapshot.you.side).toBe('w');
      expect(guest.snapshot.participants.map((p) => p.displayName)).toEqual(['Alice', 'Bob']);
      expect(guest.snapshot).not.toHaveProperty('token');
      // One-time invite: a second guest cannot consume it.
      expectServiceError(() => service.joinRoom({ inviteCode: host.inviteCode, displayName: 'Carol' }), 'ROOM_FULL', 409);
      // Invalid invite is generic.
      expectServiceError(() => service.joinRoom({ inviteCode: 'not-a-real-code-xyz', displayName: 'Mallory' }), 'INVITE_INVALID', 400);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('expires invites and rejects malformed display names', () => {
    const { service, clock } = makeService();
    const host = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'ip' },
    );
    clock.now += 25 * 60 * 60 * 1000;
    expectServiceError(() => service.joinRoom({ inviteCode: host.inviteCode, displayName: 'Bob' }), 'INVITE_INVALID', 400);
    expectServiceError(
      () =>
        service.createRoom(
          { displayName: 'A', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
          { clientKey: 'ip2' },
        ),
      'VALIDATION_ERROR',
    );
    expectServiceError(
      () =>
        service.createRoom(
          { displayName: 'Bad\nName', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
          { clientKey: 'ip3' },
        ),
      'VALIDATION_ERROR',
    );
  });

  it('enforces host-only start, readiness, deterministic side assignment and lobby transitions', () => {
    const clock = { now: 2_500_000 };
    const { service } = makeService({ clock, random: () => 0.9 });
    const host = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'random', mediaDefault: 'off' },
      { clientKey: 'ip' },
    );
    const guest = service.joinRoom({ inviteCode: host.inviteCode, displayName: 'Bob' });
    expect(host.snapshot.you.side).toBe('b');
    expect(guest.snapshot.you.side).toBe('w');
    expectServiceError(() => service.startGame(host.roomId, host.token), 'NOT_READY', 409);
    service.setReady(host.roomId, host.token, { ready: true });
    service.setReady(host.roomId, guest.token, { ready: true });
    expectServiceError(() => service.startGame(host.roomId, guest.token), 'FORBIDDEN', 403);
    const started = service.startGame(host.roomId, host.token);
    expect(started.room.status).toBe('IN_GAME');
    expect(started.game?.status).toBe('ACTIVE');
    expect(started.game?.whiteName).toBe('Bob');
    expect(started.game?.blackName).toBe('Alice');
    expect(started.game?.sideToMove).toBe('w');
    // Ready cannot change during a game.
    expectServiceError(() => service.setReady(host.roomId, host.token, { ready: false }), 'INVALID_STATE', 409);
  });

  it('rejects cross-room credentials and tampered or expired tokens', () => {
    const clock = { now: 3_000_000 };
    const a = makeService({ clock });
    const b = makeService({ clock });
    const roomA = a.service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const roomB = b.service.createRoom(
      { displayName: 'Bob', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'b' },
    );
    expectServiceError(() => a.service.getSnapshot(roomA.roomId, roomB.token), 'UNAUTHORIZED', 401);
    expectServiceError(() => a.service.getSnapshot(roomA.roomId, `${roomA.token}x`), 'UNAUTHORIZED', 401);
    expectServiceError(() => a.service.getSnapshot(roomB.roomId, roomA.token), 'UNAUTHORIZED', 401);
    clock.now += 13 * 60 * 60 * 1000;
    expectServiceError(() => a.service.getSnapshot(roomA.roomId, roomA.token), 'UNAUTHORIZED', 401);
  });

  it('accepts legal moves once, rejects wrong turn, illegal and stale moves, and is idempotent', () => {
    const clock = { now: 1_000_000 };
    const { service } = makeService({ clock, random: () => 0.1 });
    const created = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const joined = service.joinRoom({ inviteCode: created.inviteCode, displayName: 'Bob' });
    service.setReady(created.roomId, created.token, { ready: true });
    service.setReady(created.roomId, joined.token, { ready: true });
    service.startGame(created.roomId, created.token);
    // Guest is Black and it is White's turn.
    expectServiceError(
      () =>
        service.submitMove(created.roomId, joined.token, {
          uci: 'e7e5',
          expectedPly: 0,
          expectedVersion: 1,
          clientMoveId: 'cmd-guest-1',
        }),
      'NOT_YOUR_TURN',
      409,
    );
    // Illegal move by White.
    expectServiceError(
      () =>
        service.submitMove(created.roomId, created.token, {
          uci: 'e2e5',
          expectedPly: 0,
          expectedVersion: 1,
          clientMoveId: 'cmd-bad-move',
        }),
      'ILLEGAL_MOVE',
      422,
    );
    // Stale ply is rejected without changing state.
    expectServiceError(
      () =>
        service.submitMove(created.roomId, created.token, {
          uci: 'e2e4',
          expectedPly: 5,
          clientMoveId: 'cmd-stale',
        }),
      'STALE_POSITION',
      409,
    );
    const first = service.submitMove(created.roomId, created.token, {
      uci: 'e2e4',
      expectedPly: 0,
      expectedVersion: 1,
      clientMoveId: 'cmd-white-1',
    });
    expect(first.game?.moves).toHaveLength(1);
    expect(first.game?.moves[0].san).toBe('e4');
    expect(first.acceptedMove?.ply).toBe(1);
    expect(first.game?.ply).toBe(1);
    clock.now += 10_000;
    // Duplicate retry after 10s must not re-apply or duplicate the increment.
    const retry = service.submitMove(created.roomId, created.token, {
      uci: 'e2e4',
      expectedPly: 0,
      expectedVersion: 1,
      clientMoveId: 'cmd-white-1',
    });
    expect(retry.game?.moves).toHaveLength(1);
    expect(retry.game?.ply).toBe(1);
    expect(retry.game?.clock.whiteMs).toBe(first.game?.clock.whiteMs);
    // Late attempt with old ply is stale, not a second move.
    expectServiceError(
      () =>
        service.submitMove(created.roomId, created.token, {
          uci: 'd2d4',
          expectedPly: 0,
          clientMoveId: 'cmd-white-2',
        }),
      'STALE_POSITION',
      409,
    );
    // Black replies.
    const reply = service.submitMove(created.roomId, joined.token, {
      uci: 'e7e5',
      expectedPly: 1,
      expectedVersion: retry.game?.version,
      clientMoveId: 'cmd-black-1',
    });
    expect(reply.game?.moves.map((m) => m.san)).toEqual(['e4', 'e5']);
    expect(reply.game?.sideToMove).toBe('w');
    // Reusing a command id with another move is rejected.
    expectServiceError(
      () =>
        service.submitMove(created.roomId, created.token, {
          uci: 'g1f3',
          expectedPly: 2,
          clientMoveId: 'cmd-black-1',
        }),
      'DUPLICATE_COMMAND',
      409,
    );
  });

  it('resolves simultaneous move submissions to exactly one accepted move', () => {
    const clock = { now: 5_000_000 };
    const { service } = makeService({ clock });
    const created = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const joined = service.joinRoom({ inviteCode: created.inviteCode, displayName: 'Bob' });
    service.setReady(created.roomId, created.token, { ready: true });
    service.setReady(created.roomId, joined.token, { ready: true });
    service.startGame(created.roomId, created.token);
    const first = service.submitMove(created.roomId, created.token, {
      uci: 'e2e4',
      expectedPly: 0,
      expectedVersion: 1,
      clientMoveId: 'simultaneous-1',
    });
    expect(first.game?.ply).toBe(1);
    // A second stale command from black for the same ply is rejected after white moved.
    expectServiceError(
      () =>
        service.submitMove(created.roomId, joined.token, {
          uci: 'e7e5',
          expectedPly: 0,
          expectedVersion: 1,
          clientMoveId: 'simultaneous-2',
        }),
      'STALE_POSITION',
      409,
    );
    expect(service.getSnapshot(created.roomId, created.token).game?.moves).toHaveLength(1);
  });

  it('applies server clock timeout, rejects late moves, and supports increments', () => {
    const clock = { now: 10_000_000 };
    const { service } = makeService({ clock });
    const created = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const joined = service.joinRoom({ inviteCode: created.inviteCode, displayName: 'Bob' });
    service.setReady(created.roomId, created.token, { ready: true });
    service.setReady(created.roomId, joined.token, { ready: true });
    service.startGame(created.roomId, created.token);
    // White takes 4 seconds and gets +0; then Black takes 5:01 and flags.
    clock.now += 4_000;
    service.submitMove(created.roomId, created.token, {
      uci: 'e2e4',
      expectedPly: 0,
      expectedVersion: 1,
      clientMoveId: 'time-white-1',
    });
    clock.now += 5 * 60_000 + 1_000;
    expectServiceError(
      () =>
        service.submitMove(created.roomId, joined.token, {
          uci: 'e7e5',
          expectedPly: 1,
          clientMoveId: 'time-black-late',
        }),
      'GAME_FINISHED',
      409,
    );
    const snapshot = service.getSnapshot(created.roomId, created.token);
    expect(snapshot.game?.status).toBe('FINISHED');
    expect(snapshot.game?.result).toBe('1-0');
    expect(snapshot.game?.termination).toBe('timeout');
    expect(snapshot.room.status).toBe('POST_GAME');
    expect(snapshot.game?.moves).toHaveLength(1);
    // Finished game is immutable and PGN is persisted.
    expect(snapshot.game?.pgn).toContain('1-0');
    expect(snapshot.game?.pgn).toContain('e4');
  });

  it('pauses clocks before the first move and credits increment after later moves in 10+5', () => {
    const clock = { now: 20_000_000 };
    const { service } = makeService({ clock });
    const created = service.createRoom(
      { displayName: 'Alice', timeControl: '10+5', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const joined = service.joinRoom({ inviteCode: created.inviteCode, displayName: 'Bob' });
    service.setReady(created.roomId, created.token, { ready: true });
    service.setReady(created.roomId, joined.token, { ready: true });
    const started = service.startGame(created.roomId, created.token);
    expect(started.game?.clock.pendingFirstMove).toBe(true);
    // Waiting beyond the full time control before White moves must not flag or drain either clock.
    clock.now += 11 * 60_000;
    const waiting = service.getSnapshot(created.roomId, created.token);
    expect(waiting.game?.status).toBe('ACTIVE');
    expect(waiting.game?.clock.whiteMs).toBe(600_000);
    expect(waiting.game?.clock.blackMs).toBe(600_000);
    const after = service.submitMove(created.roomId, created.token, {
      uci: 'd2d4',
      expectedPly: 0,
      clientMoveId: 'increment-1',
    });
    expect(after.game?.clock.whiteMs).toBe(600_000);
    expect(after.game?.clock.blackMs).toBe(600_000);
    expect(after.game?.clock.activeSide).toBe('b');
    expect(after.game?.clock.pendingFirstMove).toBe(false);
    clock.now += 10_000;
    const reply = service.submitMove(created.roomId, joined.token, {
      uci: 'd7d5',
      expectedPly: 1,
      clientMoveId: 'increment-2',
    });
    expect(reply.game?.clock.whiteMs).toBe(600_000);
    expect(reply.game?.clock.blackMs).toBe(600_000 - 10_000 + 5_000);
    expect(reply.game?.clock.activeSide).toBe('w');
  });

  it('handles checkmate and stalemate/draw terminal conditions with PGN', () => {
    const clock = { now: 30_000_000 };
    const { service } = makeService({ clock });
    const created = service.createRoom(
      { displayName: 'Alice', timeControl: 'untimed', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const joined = service.joinRoom({ inviteCode: created.inviteCode, displayName: 'Bob' });
    service.setReady(created.roomId, created.token, { ready: true });
    service.setReady(created.roomId, joined.token, { ready: true });
    service.startGame(created.roomId, created.token);
    const moves: [string, 'host' | 'guest'][] = [
      ['f2f3', 'host'],
      ['e7e5', 'guest'],
      ['g2g4', 'host'],
      ['d8h4', 'guest'],
    ];
    let snapshot = service.getSnapshot(created.roomId, created.token);
    for (const [uci, who] of moves) {
      const token = who === 'host' ? created.token : joined.token;
      snapshot = service.submitMove(created.roomId, token, {
        uci,
        expectedPly: snapshot.game!.ply,
        expectedVersion: snapshot.game!.version,
        clientMoveId: `mate-${uci}`,
      });
    }
    expect(snapshot.game?.status).toBe('FINISHED');
    expect(snapshot.game?.result).toBe('0-1');
    expect(snapshot.game?.termination).toBe('checkmate');
    expect(snapshot.game?.pgn).toContain('Qh4#');
    expect(snapshot.game?.pgn).toContain('[Result "0-1"]');
    expect(snapshot.room.status).toBe('POST_GAME');
    // Cannot move after finish.
    expectServiceError(
      () =>
        service.submitMove(created.roomId, created.token, {
          uci: 'e2e4',
          expectedPly: snapshot.game!.ply,
          clientMoveId: 'after-finish',
        }),
      'GAME_FINISHED',
      409,
    );
  });

  it('supports draw offer/decline/accept and resign with confirmation', () => {
    const clock = { now: 40_000_000 };
    const { service } = makeService({ clock });
    const created = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const joined = service.joinRoom({ inviteCode: created.inviteCode, displayName: 'Bob' });
    service.setReady(created.roomId, created.token, { ready: true });
    service.setReady(created.roomId, joined.token, { ready: true });
    service.startGame(created.roomId, created.token);
    service.submitMove(created.roomId, created.token, {
      uci: 'e2e4',
      expectedPly: 0,
      clientMoveId: 'draw-move-1',
    });
    const offered = service.offerDraw(created.roomId, created.token);
    expect(offered.game?.status).toBe('DRAW_PENDING');
    expect(offered.game?.drawOffer?.bySide).toBe('w');
    // Offerer cannot accept own offer.
    expectServiceError(() => service.respondDraw(created.roomId, created.token, { accept: true }), 'FORBIDDEN', 403);
    // Expire offer.
    clock.now += 61_000;
    expectServiceError(() => service.respondDraw(created.roomId, joined.token, { accept: true }), 'NO_DRAW_OFFER', 409);
    const expired = service.getSnapshot(created.roomId, created.token);
    expect(expired.game?.status).toBe('ACTIVE');
    // New offer declined.
    service.offerDraw(created.roomId, created.token);
    const declined = service.respondDraw(created.roomId, joined.token, { accept: false });
    expect(declined.game?.status).toBe('ACTIVE');
    expect(declined.game?.drawOffer).toBeNull();
    // Accepted draw.
    service.offerDraw(created.roomId, joined.token);
    const accepted = service.respondDraw(created.roomId, created.token, { accept: true });
    expect(accepted.game?.status).toBe('FINISHED');
    expect(accepted.game?.result).toBe('1/2-1/2');
    expect(accepted.game?.termination).toBe('draw-agreed');
    // Resign requires explicit confirmation.
    expectServiceError(() => service.resign(created.roomId, joined.token, { confirm: false }), 'CONFIRMATION_REQUIRED', 400);
    expectServiceError(() => service.resign(created.roomId, joined.token, {}), 'CONFIRMATION_REQUIRED', 400);
  });

  it('confirms resignation result from the opponent perspective', () => {
    const clock = { now: 45_000_000 };
    const { service } = makeService({ clock });
    const created = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const joined = service.joinRoom({ inviteCode: created.inviteCode, displayName: 'Bob' });
    service.setReady(created.roomId, created.token, { ready: true });
    service.setReady(created.roomId, joined.token, { ready: true });
    service.startGame(created.roomId, created.token);
    const resigned = service.resign(created.roomId, created.token, { confirm: true });
    expect(resigned.game?.result).toBe('0-1');
    expect(resigned.game?.termination).toBe('resignation');
    expect(resigned.permissions.canResign).toBe(false);
  });

  it('supports rematch with swapped colours while preserving the previous game and PGN', () => {
    const clock = { now: 50_000_000 };
    const { service } = makeService({ clock });
    const created = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const joined = service.joinRoom({ inviteCode: created.inviteCode, displayName: 'Bob' });
    service.setReady(created.roomId, created.token, { ready: true });
    service.setReady(created.roomId, joined.token, { ready: true });
    const first = service.startGame(created.roomId, created.token);
    const firstGameId = first.game!.id;
    service.submitMove(created.roomId, created.token, {
      uci: 'e2e4',
      expectedPly: 0,
      clientMoveId: 'rematch-move',
    });
    service.resign(created.roomId, joined.token, { confirm: true });
    const voteOne = service.rematch(created.roomId, created.token);
    expect(voteOne.room.status).toBe('POST_GAME');
    const voteTwo = service.rematch(created.roomId, joined.token);
    expect(voteTwo.room.status).toBe('IN_GAME');
    expect(voteTwo.game?.id).not.toBe(firstGameId);
    // Previous host (White) now plays Black.
    expect(voteTwo.game?.whiteName).toBe('Bob');
    expect(voteTwo.game?.blackName).toBe('Alice');
    // Old game remains reviewable via its game endpoint.
    const oldGame = service.getGame(firstGameId, created.token);
    expect(oldGame.result).toBe('1-0');
    expect(oldGame.pgn).toContain('e4');
  });

  it('persists room and game state across service restarts with the same secret', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ep-persist-'));
    const dataFile = join(dir, 'state.json');
    try {
      const clock = { now: 60_000_000 };
      const first = makeService({ dataFile, clock, secret: SECRET });
      const host = first.service.createRoom(
        { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
        { clientKey: 'a' },
      );
      const guest = first.service.joinRoom({ inviteCode: host.inviteCode, displayName: 'Bob' });
      first.service.setReady(host.roomId, host.token, { ready: true });
      first.service.setReady(host.roomId, guest.token, { ready: true });
      first.service.startGame(host.roomId, host.token);
      first.service.submitMove(host.roomId, host.token, {
        uci: 'e2e4',
        expectedPly: 0,
        clientMoveId: 'persist-move',
      });
      const restarted = makeService({ dataFile, clock, secret: SECRET });
      const snapshot = restarted.service.getSnapshot(host.roomId, host.token);
      expect(snapshot.game?.moves[0].san).toBe('e4');
      expect(snapshot.game?.ply).toBe(1);
      const reply = restarted.service.submitMove(host.roomId, guest.token, {
        uci: 'e7e5',
        expectedPly: 1,
        clientMoveId: 'persist-reply',
      });
      expect(reply.game?.moves).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('implements leave, lock, kick, report, close and token revocation', () => {
    const clock = { now: 70_000_000 };
    const { service } = makeService({ clock });
    const host = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const guest = service.joinRoom({ inviteCode: host.inviteCode, displayName: 'Bob' });
    // Lock prevents a new guest (also invite is consumed).
    const locked = service.lockRoom(host.roomId, host.token, { locked: true });
    expect(locked.room.locked).toBe(true);
    expectServiceError(() => service.lockRoom(host.roomId, guest.token, { locked: false }), 'FORBIDDEN', 403);
    // Report is available to both, rate-limited, and validated.
    const report = service.reportParticipant(host.roomId, host.token, {
      participantId: guest.participantId,
      category: 'spam',
      details: 'Test report',
    });
    expect(report.reportId).toBeTruthy();
    expectServiceError(
      () => service.reportParticipant(host.roomId, host.token, { participantId: host.participantId, category: 'other', details: '' }),
      'VALIDATION_ERROR',
      400,
    );
    // Kick revokes the guest credential and closes future access.
    service.kickParticipant(host.roomId, host.token, { participantId: guest.participantId });
    expectServiceError(() => service.getSnapshot(host.roomId, guest.token), 'UNAUTHORIZED', 401);
    expectServiceError(() => service.closeRoom(host.roomId, host.token, {}), 'CONFIRMATION_REQUIRED', 400);
    const closed = service.closeRoom(host.roomId, host.token, { confirm: true });
    expect(closed.room.status).toBe('CLOSED');
    // Leaving is idempotent and does not end an active game.
    const host2 = service.createRoom(
      { displayName: 'Carol', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'c' },
    );
    const guest2b = service.joinRoom({ inviteCode: host2.inviteCode, displayName: 'Dave' });
    service.setReady(host2.roomId, host2.token, { ready: true });
    service.setReady(host2.roomId, guest2b.token, { ready: true });
    service.startGame(host2.roomId, host2.token);
    const left = service.leave(host2.roomId, guest2b.token);
    expect(left.game?.status).toBe('ACTIVE');
    expect(left.participants.find((p) => p.id === guest2b.participantId)?.presence).toBe('left');
  });

  it('returns an unconfigured media fallback and issues scoped LiveKit tokens when configured', async () => {
    const unconfigured = makeService();
    const host = unconfigured.service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const fallback = await unconfigured.service.mediaToken(host.roomId, host.token);
    expect(fallback.configured).toBe(false);

    const configured = makeService({
      livekit: { url: 'wss://example.livekit.invalid', apiKey: 'lkkey', apiSecret: 'lksecret-0123456789abcdef' },
    });
    const host2 = configured.service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const guest2 = configured.service.joinRoom({ inviteCode: host2.inviteCode, displayName: 'Bob' });
    const issued = await configured.service.mediaToken(host2.roomId, guest2.token);
    expect(issued.configured).toBe(true);
    if (issued.configured) {
      expect(issued.url).toBe('wss://example.livekit.invalid');
      expect(issued.roomName).toBe(`ep-${host2.roomId}`);
      expect(issued.expiresAt - configured.clock.now).toBeLessThanOrEqual(600_000);
      const payloadPart = issued.token.split('.')[1];
      const claims = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as {
        sub: string;
        video: { room: string; roomJoin: boolean; canPublish: boolean; canSubscribe: boolean };
      };
      expect(claims.sub).toBe(guest2.participantId);
      expect(claims.video.room).toBe(`ep-${host2.roomId}`);
      expect(claims.video.roomJoin).toBe(true);
      expect(claims.video.canPublish).toBe(true);
      expect(claims.video.canSubscribe).toBe(true);
      expect(JSON.stringify(claims)).not.toContain('lksecret');
    }
    // No client-supplied grants are accepted: the endpoint ignores any body.
    const issuedAgain = await configured.service.mediaToken(host2.roomId, host2.token);
    expect(issuedAgain.configured).toBe(true);
  });

  it('supports shared review session cursor sync and validated temporary annotations', () => {
    const clock = { now: 80_000_000 };
    const { service } = makeService({ clock });
    const host = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const guest = service.joinRoom({ inviteCode: host.inviteCode, displayName: 'Bob' });
    service.setReady(host.roomId, host.token, { ready: true });
    service.setReady(host.roomId, guest.token, { ready: true });
    const started = service.startGame(host.roomId, host.token);
    const gameId = started.game!.id;
    // Review is not available before the game finishes.
    expectServiceError(() => service.createReviewSession(gameId, host.token), 'INVALID_STATE', 409);
    service.submitMove(host.roomId, host.token, { uci: 'e2e4', expectedPly: 0, clientMoveId: 'review-move-1' });
    service.submitMove(host.roomId, guest.token, { uci: 'e7e5', expectedPly: 1, clientMoveId: 'review-move-2' });
    service.resign(host.roomId, host.token, { confirm: true });
    const shared = service.createReviewSession(gameId, host.token);
    expect(shared.review.cursorPly).toBe(0);
    expect(shared.review.followMode).toBe(true);
    const moved = service.updateReviewCursor(gameId, guest.token, { ply: 2, followMode: false });
    expect(moved.cursorPly).toBe(2);
    expect(moved.followMode).toBe(false);
    expect(moved.updatedBy).toBe(guest.participantId);
    expectServiceError(() => service.updateReviewCursor(gameId, guest.token, { ply: 99, followMode: true }), 'VALIDATION_ERROR', 400);
    const annotation = service.createAnnotation(gameId, host.token, {
      ply: 2,
      type: 'arrow',
      from: 'e2',
      to: 'e4',
    });
    expect(annotation.from).toBe('e2');
    expect(annotation.authorName).toBe('Alice');
    expect(annotation.expiresAt).toBe(clock.now + 5 * 60_000);
    expectServiceError(
      () => service.createAnnotation(gameId, host.token, { ply: 2, type: 'arrow', from: 'e2', to: 'e2' }),
      'VALIDATION_ERROR',
      400,
    );
    expectServiceError(
      () => service.createAnnotation(gameId, host.token, { ply: 99, type: 'note', text: 'too far' }),
      'VALIDATION_ERROR',
      400,
    );
    const note = service.createAnnotation(gameId, guest.token, { ply: 1, type: 'note', text: 'Remember the centre' });
    expect(note.type).toBe('note');
    // Guest cannot delete host's annotation.
    expectServiceError(() => service.deleteAnnotation(gameId, annotation.id, guest.token), 'FORBIDDEN', 403);
    clock.now += 5 * 60_000 + 1;
    const afterExpiry = service.getReviewSession(gameId, host.token);
    expect(afterExpiry.review.annotations).toHaveLength(0);
    // Cross-room access to the game is denied.
    const other = service.createRoom(
      { displayName: 'Carol', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'c' },
    );
    expectServiceError(() => service.getGame(gameId, other.token), 'NOT_FOUND', 404);
  });

  it('exposes ordered events and snapshot recovery with after sequence', () => {
    const clock = { now: 90_000_000 };
    const { service } = makeService({ clock });
    const host = service.createRoom(
      { displayName: 'Alice', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
      { clientKey: 'a' },
    );
    const guest = service.joinRoom({ inviteCode: host.inviteCode, displayName: 'Bob' });
    const before = service.getSnapshot(host.roomId, host.token);
    service.setReady(host.roomId, host.token, { ready: true });
    service.setReady(host.roomId, guest.token, { ready: true });
    const after = service.getSnapshot(host.roomId, host.token, { after: before.sequence });
    expect(after.events.length).toBeGreaterThan(0);
    const sequences = after.events.map((event) => event.sequence);
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
    expect(sequences.every((value) => value > before.sequence)).toBe(true);
    expect(after.sequence).toBeGreaterThan(before.sequence);
    expect(after.events.some((event) => event.type === 'room.ready.updated')).toBe(true);
  });

  it('enforces rate limits on room creation and join when enabled', () => {
    const { service } = makeService({ rateLimit: true });
    for (let i = 0; i < 12; i += 1) {
      service.createRoom(
        { displayName: `Host ${i}`, timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
        { clientKey: 'same-ip' },
      );
    }
    expectServiceError(
      () =>
        service.createRoom(
          { displayName: 'Rate Limited', timeControl: '5+0', colourChoice: 'white', mediaDefault: 'off' },
          { clientKey: 'same-ip' },
        ),
      'RATE_LIMITED',
      429,
    );
  });
});
