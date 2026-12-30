import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Chess } from 'chess.js';
import { AccessToken } from 'livekit-server-sdk';
import { MULTIPLAYER_CONFIG, type TimeControlPreset } from '@/lib/config';
import {
  annotationInputSchema,
  apiErrorCodeSchema,
  closeSchema,
  createRoomSchema,
  displayNameSchema,
  drawRespondSchema,
  joinRoomSchema,
  kickSchema,
  lockSchema,
  moveSchema,
  readySchema,
  reportSchema,
  resignSchema,
  reviewCursorSchema,
  type AnnotationInput,
  type ApiErrorCode,
  type CreateRoomInput,
  type JoinRoomInput,
  type MoveInput,
  type ReportInput,
  type Side,
} from '@/lib/multiplayer/schema';
import {
  applyClockAfterMove,
  canJoinRoom,
  clockAfterTimeout,
  clockSnapshot,
  emptyState,
  isAnnotationExpired,
  isFlagged,
  oppositeSide,
  permissionsFor,
  presenceFor,
  resolveHostSide,
  roomStatusAfterReady,
  type AnnotationRecord,
  type ClockSnapshot,
  type GameRecord,
  type MoveRecord,
  type ParticipantRecord,
  type PersistedState,
  type ReviewSessionRecord,
  type RoomEventRecord,
  type RoomRecord,
} from '@/lib/multiplayer/state';

interface InputSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: { issues: { message?: string }[] } };
}

function parseInput<T>(schema: InputSchema<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ServiceError('VALIDATION_ERROR', first?.message ?? 'The request was not valid.', 400);
  }
  return parsed.data;
}

export class ServiceError extends Error {
  code: ApiErrorCode;
  status: number;
  retryable: boolean;
  constructor(code: ApiErrorCode, message: string, status = 400, retryable = false) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export interface LiveKitConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
}

export interface ServiceOptions {
  dataFile?: string | null;
  secret: string;
  now?: () => number;
  random?: () => number;
  livekit?: LiveKitConfig | null;
  /** Disable rate limiting in tests that intentionally exercise many requests. */
  rateLimit?: boolean;
}

interface TokenPayload {
  pid: string;
  rid: string;
  ver: number;
  exp: number;
}

export interface MoveView {
  ply: number;
  uci: string;
  san: string;
  fenAfter: string;
  color: Side;
  movedBy: string;
  createdAt: number;
}

export interface GameView {
  id: string;
  roomId: string;
  status: GameRecord['status'];
  initialFen: string;
  fen: string;
  pgn: string;
  sideToMove: Side;
  ply: number;
  version: number;
  result: string | null;
  termination: string | null;
  whiteName: string;
  blackName: string;
  whiteParticipantId: string;
  blackParticipantId: string;
  timeControlLabel: string;
  clock: ClockSnapshot;
  moves: MoveView[];
  drawOffer: { bySide: Side; byParticipantId: string; expiresAt: number } | null;
  rematchVotes: string[];
  createdAt: number;
  finishedAt: number | null;
}

export interface AnnotationView extends Omit<AnnotationRecord, 'roomId'> {
  authorName: string;
}

export interface ReviewView {
  gameId: string;
  roomId: string;
  cursorPly: number;
  followMode: boolean;
  updatedBy: string | null;
  updatedAt: number;
  version: number;
  annotations: AnnotationView[];
}

export interface ParticipantView {
  id: string;
  displayName: string;
  role: ParticipantRecord['role'];
  side: Side;
  ready: boolean;
  status: ParticipantRecord['status'];
  presence: ReturnType<typeof presenceFor>;
  joinedAt: number;
}

export interface RoomSnapshot {
  room: {
    id: string;
    status: RoomRecord['status'];
    version: number;
    createdAt: number;
    expiresAt: number;
    locked: boolean;
    settings: RoomRecord['settings'];
    hostParticipantId: string;
  };
  participants: ParticipantView[];
  you: { participantId: string; role: ParticipantRecord['role']; side: Side; displayName: string };
  game: GameView | null;
  games: { id: string; result: string | null; termination: string | null; finishedAt: number | null }[];
  review: ReviewView | null;
  permissions: ReturnType<typeof permissionsFor>;
  sequence: number;
  events: RoomEventView[];
  serverTimestamp: number;
}

export interface RoomEventView {
  id: string;
  roomId: string;
  sequence: number;
  type: string;
  schemaVersion: number;
  payload: Record<string, unknown>;
  createdAt: number;
  gameId?: string;
}

interface RateEntry {
  timestamps: number[];
}

const START_FEN = new Chess().fen();

function hashInvite(code: string): string {
  return createHmac('sha256', 'en-passant-invite-v1').update(code).digest('hex');
}

function parseSquare(uci: string): { from: string; to: string; promotion?: string } {
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.length > 4 ? uci.slice(4, 5) : undefined,
  };
}

function isoDateParts(ms: number): { date: string; time: string } {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`,
  };
}

export class MultiplayerService {
  private state: PersistedState;
  private readonly dataFile: string | null;
  private readonly secret: string;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly livekit: LiveKitConfig | null;
  private readonly rateLimitsEnabled: boolean;
  private readonly rateEntries = new Map<string, RateEntry>();

  constructor(options: ServiceOptions) {
    this.dataFile = options.dataFile ?? null;
    this.secret = options.secret;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? Math.random;
    this.livekit = options.livekit ?? null;
    this.rateLimitsEnabled = options.rateLimit ?? true;
    this.state = this.load();
  }

  /** Replace the in-memory state for a database-backed request. The state
   * is a one-room slice; PostgreSQL owns persistence and row locking. */
  replaceState(state: PersistedState): void {
    this.state = state;
  }

  /** Capture the one-room state after a database-backed request. */
  snapshotState(): PersistedState {
    return this.state;
  }

  private load(): PersistedState {
    if (!this.dataFile || !existsSync(/*turbopackIgnore: true*/ this.dataFile)) return emptyState();
    try {
      const parsed = JSON.parse(readFileSync(this.dataFile, 'utf8')) as Partial<PersistedState>;
      return { ...emptyState(), ...parsed };
    } catch {
      return emptyState();
    }
  }

  private save(): void {
    if (!this.dataFile) return;
    const dir = dirname(this.dataFile);
    if (!existsSync(/*turbopackIgnore: true*/ dir)) mkdirSync(dir, { recursive: true });
    const tmp = `${this.dataFile}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state), 'utf8');
    renameSync(tmp, this.dataFile);
  }

  private checkRateLimit(bucket: keyof typeof MULTIPLAYER_CONFIG.rateLimits, key: string): void {
    if (!this.rateLimitsEnabled) return;
    const config = MULTIPLAYER_CONFIG.rateLimits[bucket];
    const now = this.now();
    const composite = `${bucket}:${key}`;
    const entry = this.rateEntries.get(composite) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => now - ts < config.windowMs);
    if (entry.timestamps.length >= config.limit) {
      this.rateEntries.set(composite, entry);
      throw new ServiceError('RATE_LIMITED', 'Too many requests. Wait a moment and try again.', 429, true);
    }
    entry.timestamps.push(now);
    this.rateEntries.set(composite, entry);
  }

  // ── Credentials ────────────────────────────────────────────────────────────
  private signToken(participant: ParticipantRecord, now: number): string {
    const payload: TokenPayload = {
      pid: participant.id,
      rid: participant.roomId,
      ver: participant.tokenVersion,
      exp: now + MULTIPLAYER_CONFIG.credentialTtlMinutes * 60_000,
    };
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.secret).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  private decodeToken(token: string | null | undefined, now: number): TokenPayload {
    if (!token || typeof token !== 'string') {
      throw new ServiceError('UNAUTHORIZED', 'Sign in to this room with a valid invite.', 401);
    }
    const [body, sig] = token.split('.');
    if (!body || !sig) {
      throw new ServiceError('UNAUTHORIZED', 'Your room access is invalid.', 401);
    }
    const expected = createHmac('sha256', this.secret).update(body).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new ServiceError('UNAUTHORIZED', 'Your room access is invalid.', 401);
    }
    let payload: TokenPayload;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    } catch {
      throw new ServiceError('UNAUTHORIZED', 'Your room access is invalid.', 401);
    }
    if (!payload.pid || !payload.rid || typeof payload.ver !== 'number' || typeof payload.exp !== 'number') {
      throw new ServiceError('UNAUTHORIZED', 'Your room access is invalid.', 401);
    }
    if (payload.exp <= now) {
      throw new ServiceError('UNAUTHORIZED', 'Your room access has expired. Create a new room or ask for a fresh invite.', 401);
    }
    return payload;
  }

  private authenticate(roomId: string, token: string | null | undefined): { participant: ParticipantRecord; room: RoomRecord } {
    const now = this.now();
    const payload = this.decodeToken(token, now);
    if (payload.rid !== roomId) {
      throw new ServiceError('UNAUTHORIZED', 'This credential is not valid for this room.', 401);
    }
    const participant = this.state.participants[payload.pid];
    const room = this.state.rooms[roomId];
    if (!participant || !room || participant.roomId !== roomId) {
      throw new ServiceError('UNAUTHORIZED', 'This credential is not valid for this room.', 401);
    }
    if (participant.tokenVersion !== payload.ver) {
      throw new ServiceError('UNAUTHORIZED', 'This access has been revoked.', 401);
    }
    return { participant, room };
  }

  private authenticateGame(
    gameId: string,
    token: string | null | undefined,
  ): { participant: ParticipantRecord; room: RoomRecord; game: GameRecord } {
    const now = this.now();
    const payload = this.decodeToken(token, now);
    const room = this.state.rooms[payload.rid];
    const participant = this.state.participants[payload.pid];
    const game = this.state.games[gameId];
    if (!room || !participant || !game || game.roomId !== room.id || participant.roomId !== room.id) {
      throw new ServiceError('NOT_FOUND', 'That game was not found in your room.', 404);
    }
    if (participant.tokenVersion !== payload.ver) {
      throw new ServiceError('UNAUTHORIZED', 'This access has been revoked.', 401);
    }
    return { participant, room, game };
  }

  // ── Events and snapshots ───────────────────────────────────────────────────
  private appendEvent(
    room: RoomRecord,
    type: string,
    payload: Record<string, unknown>,
    now: number,
    gameId?: string,
  ): RoomEventRecord {
    room.sequence += 1;
    room.version += 1;
    const event: RoomEventRecord = {
      id: `${room.id}:${room.sequence}`,
      roomId: room.id,
      sequence: room.sequence,
      type,
      schemaVersion: MULTIPLAYER_CONFIG.protocolVersion,
      payload,
      createdAt: now,
      ...(gameId ? { gameId } : {}),
    };
    const list = this.state.events[room.id] ?? [];
    list.push(event);
    if (list.length > 1000) list.splice(0, list.length - 1000);
    this.state.events[room.id] = list;
    return event;
  }

  private participantsInRoom(roomId: string): ParticipantRecord[] {
    return Object.values(this.state.participants)
      .filter((p) => p.roomId === roomId)
      .sort((a, b) => a.joinedAt - b.joinedAt);
  }

  private movesForGame(gameId: string): MoveRecord[] {
    return (this.state.moves[gameId] ?? []).slice().sort((a, b) => a.ply - b.ply);
  }

  private buildPgn(game: GameRecord, moves: MoveRecord[], resultOverride: string | null): string {
    const chess = new Chess(game.initialFen);
    const parts = isoDateParts(game.createdAt);
    chess.setHeader('Event', 'En Passant Play Together');
    chess.setHeader('Site', 'En Passant');
    chess.setHeader('Date', parts.date);
    chess.setHeader('UTCDate', parts.date);
    chess.setHeader('UTCTime', parts.time);
    chess.setHeader('Round', '1');
    chess.setHeader('White', game.whiteName);
    chess.setHeader('Black', game.blackName);
    chess.setHeader('Result', resultOverride ?? '*');
    chess.setHeader('TimeControl', game.timeControlLabel === 'Untimed' ? '-' : game.timeControlLabel);
    for (const move of moves) {
      try {
        const parsed = parseSquare(move.uci);
        chess.move({ from: parsed.from, to: parsed.to, promotion: parsed.promotion });
      } catch {
        // Stored moves were validated when accepted; stop at the first unreadable record.
        break;
      }
    }
    return chess.pgn();
  }

  private mapMove(move: MoveRecord): MoveView {
    return {
      ply: move.ply,
      uci: move.uci,
      san: move.san,
      fenAfter: move.fenAfter,
      color: move.color,
      movedBy: move.movedBy,
      createdAt: move.createdAt,
    };
  }

  private gameView(game: GameRecord, now: number): GameView {
    return {
      id: game.id,
      roomId: game.roomId,
      status: game.status,
      initialFen: game.initialFen,
      fen: game.currentFen,
      pgn: game.pgn,
      sideToMove: game.sideToMove,
      ply: game.ply,
      version: game.version,
      result: game.result,
      termination: game.termination,
      whiteName: game.whiteName,
      blackName: game.blackName,
      whiteParticipantId: game.whiteParticipantId,
      blackParticipantId: game.blackParticipantId,
      timeControlLabel: game.timeControlLabel,
      clock: clockSnapshot(game.clock, now),
      moves: this.movesForGame(game.id).map((move) => this.mapMove(move)),
      drawOffer: game.drawOffer ? { ...game.drawOffer } : null,
      rematchVotes: [...game.rematchVotes],
      createdAt: game.createdAt,
      finishedAt: game.finishedAt,
    };
  }

  private reviewView(gameId: string, now: number): ReviewView | null {
    const game = this.state.games[gameId];
    if (!game) return null;
    const review = this.state.reviews[gameId] ?? {
      gameId,
      roomId: game.roomId,
      cursorPly: 0,
      followMode: true,
      updatedBy: '',
      updatedAt: game.createdAt,
      version: 0,
    };
    const participants = this.participantsInRoom(game.roomId);
    const annotations = (this.state.annotations[gameId] ?? [])
      .filter((annotation) => !isAnnotationExpired(annotation, now))
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((annotation) => ({
        ...annotation,
        authorName:
          participants.find((p) => p.id === annotation.authorParticipantId)?.displayName ?? 'Player',
      }));
    return {
      gameId,
      roomId: review.roomId,
      cursorPly: review.cursorPly,
      followMode: review.followMode,
      updatedBy: review.updatedBy || null,
      updatedAt: review.updatedAt,
      version: review.version,
      annotations,
    };
  }

  private buildSnapshot(
    participant: ParticipantRecord,
    room: RoomRecord,
    now: number,
    options: { after?: number } = {},
  ): RoomSnapshot {
    const game = room.currentGameId ? this.state.games[room.currentGameId] ?? null : null;
    const participants = this.participantsInRoom(room.id).map<ParticipantView>((p) => ({
      id: p.id,
      displayName: p.displayName,
      role: p.role,
      side: p.side,
      ready: p.ready,
      status: p.status,
      presence: presenceFor(p, now),
      joinedAt: p.joinedAt,
    }));
    const allEvents = this.state.events[room.id] ?? [];
    const events =
      options.after !== undefined
        ? allEvents.filter((event) => event.sequence > options.after!)
        : allEvents.slice(-50);
    const mapped: RoomEventView[] = events.map((event) => ({
      id: event.id,
      roomId: event.roomId,
      sequence: event.sequence,
      type: event.type,
      schemaVersion: event.schemaVersion,
      payload: event.payload,
      createdAt: event.createdAt,
      ...(event.gameId ? { gameId: event.gameId } : {}),
    }));
    return {
      room: {
        id: room.id,
        status: room.status,
        version: room.version,
        createdAt: room.createdAt,
        expiresAt: room.expiresAt,
        locked: room.locked,
        settings: { ...room.settings },
        hostParticipantId: room.hostParticipantId,
      },
      participants,
      you: {
        participantId: participant.id,
        role: participant.role,
        side: participant.side,
        displayName: participant.displayName,
      },
      game: game ? this.gameView(game, now) : null,
      games: room.gameIds
        .map((id) => this.state.games[id])
        .filter((item): item is GameRecord => Boolean(item))
        .map((item) => ({
          id: item.id,
          result: item.result,
          termination: item.termination,
          finishedAt: item.finishedAt,
        })),
      review: room.currentGameId ? this.reviewView(room.currentGameId, now) : null,
      permissions: permissionsFor({ participant, room, game, now }),
      sequence: room.sequence,
      events: mapped,
      serverTimestamp: now,
    };
  }

  /**
   * Apply lazy server-authoritative timeouts and expiry. Returns true if state changed.
   * Never trusts a client clock or remaining-time value.
   */
  private reconcileRoom(room: RoomRecord, now: number): boolean {
    let changed = false;
    const finishGame = (
      game: GameRecord,
      result: string,
      termination: string,
      payloadExtra: Record<string, unknown> = {},
    ) => {
      game.status = 'FINISHED';
      game.result = result;
      game.termination = termination;
      game.finishedAt = now;
      game.drawOffer = null;
      game.version += 1;
      game.pgn = this.buildPgn(game, this.movesForGame(game.id), result);
      room.status = 'POST_GAME';
      this.appendEvent(
        room,
        'game.finished',
        {
          gameId: game.id,
          result,
          termination,
          pgn: game.pgn,
          ...payloadExtra,
        },
        now,
        game.id,
      );
      changed = true;
    };

    if (room.status !== 'CLOSED' && now > room.expiresAt) {
      room.status = 'CLOSED';
      this.appendEvent(room, 'room.closed', { reason: 'expired' }, now);
      changed = true;
      const current = room.currentGameId ? this.state.games[room.currentGameId] : null;
      if (current && current.status !== 'FINISHED') {
        current.status = 'FINISHED';
        current.termination = 'room_expired';
        current.result = '*';
        current.finishedAt = now;
        current.drawOffer = null;
        current.pgn = this.buildPgn(current, this.movesForGame(current.id), null);
        current.version += 1;
      }
      return changed;
    }

    const game = room.currentGameId ? this.state.games[room.currentGameId] : null;
    if (!game || game.status === 'FINISHED') return changed;
    if (room.status !== 'IN_GAME' && room.status !== 'POST_GAME') return changed;

    if (game.clock.untimed === false && isFlagged(game.clock, now)) {
      const flaggedSide = game.clock.activeSide;
      const winner: Side = oppositeSide(flaggedSide);
      const result = winner === 'w' ? '1-0' : '0-1';
      game.clock = clockAfterTimeout(game.clock, now);
      finishGame(game, result, 'timeout', {
        winnerSide: winner,
        loserSide: flaggedSide,
        clocks: clockSnapshot(game.clock, now),
      });
      return changed;
    }

    if (game.status === 'DRAW_PENDING' && game.drawOffer && game.drawOffer.expiresAt <= now) {
      game.drawOffer = null;
      game.status = 'ACTIVE';
      game.version += 1;
      this.appendEvent(room, 'game.draw.expired', { gameId: game.id }, now, game.id);
      changed = true;
    }
    return changed;
  }

  private reconcileAndSave(room: RoomRecord, now: number): void {
    if (this.reconcileRoom(room, now)) this.save();
  }

  // ── Room endpoints ─────────────────────────────────────────────────────────
  createRoom(raw: CreateRoomInput, ctx: { clientKey?: string } = {}): {
    roomId: string;
    inviteCode: string;
    inviteUrl: string;
    token: string;
    participantId: string;
    expiresAt: number;
    snapshot: RoomSnapshot;
  } {
    const input = parseInput(createRoomSchema, raw);
    this.checkRateLimit('createRoom', ctx.clientKey ?? 'anonymous');
    const now = this.now();
    const roomId = randomUUID();
    const inviteCode = randomBytes(MULTIPLAYER_CONFIG.inviteCodeBytes).toString('base64url');
    const hostSide = resolveHostSide(input.colourChoice, this.random());
    const room: RoomRecord = {
      id: roomId,
      inviteCodeHash: hashInvite(inviteCode),
      inviteConsumedAt: null,
      hostParticipantId: '',
      status: 'WAITING',
      createdAt: now,
      expiresAt: now + MULTIPLAYER_CONFIG.roomExpiryHours * 60 * 60 * 1000,
      settings: {
        timeControl: input.timeControl,
        colourChoice: input.colourChoice,
        hostSide,
        mediaDefault: input.mediaDefault,
      },
      locked: false,
      version: 0,
      sequence: 0,
      currentGameId: null,
      gameIds: [],
    };
    const host: ParticipantRecord = {
      id: randomUUID(),
      roomId,
      displayName: input.displayName,
      role: 'host',
      side: hostSide,
      joinedAt: now,
      lastSeenAt: now,
      status: 'JOINED',
      tokenVersion: 1,
      ready: false,
    };
    room.hostParticipantId = host.id;
    this.state.rooms[roomId] = room;
    this.state.participants[host.id] = host;
    this.state.events[roomId] = [];
    this.appendEvent(
      room,
      'room.created',
      { hostParticipantId: host.id, timeControl: input.timeControl, mediaDefault: input.mediaDefault },
      now,
    );
    this.save();
    const token = this.signToken(host, now);
    return {
      roomId,
      inviteCode,
      inviteUrl: `/play/room/${roomId}?invite=${encodeURIComponent(inviteCode)}`,
      token,
      participantId: host.id,
      expiresAt: room.expiresAt,
      snapshot: this.buildSnapshot(host, room, now),
    };
  }

  joinRoom(raw: JoinRoomInput, ctx: { clientKey?: string } = {}): {
    roomId: string;
    participantId: string;
    token: string;
    snapshot: RoomSnapshot;
  } {
    const input = parseInput(joinRoomSchema, raw);
    this.checkRateLimit('joinRoom', ctx.clientKey ?? 'anonymous');
    const now = this.now();
    const hash = hashInvite(input.inviteCode);
    const room = Object.values(this.state.rooms).find((item) => item.inviteCodeHash === hash);
    if (!room) {
      throw new ServiceError('INVITE_INVALID', 'That invite is invalid or has expired.', 400);
    }
    const participants = this.participantsInRoom(room.id);
    const status = canJoinRoom(room, participants, now);
    if (status === 'expired') {
      throw new ServiceError('INVITE_INVALID', 'That invite is invalid or has expired.', 400);
    }
    if (status === 'closed') {
      throw new ServiceError('ROOM_CLOSED', 'That room is closed.', 409);
    }
    if (status === 'locked') {
      throw new ServiceError('ROOM_LOCKED', 'The host has locked this room.', 403);
    }
    if (status === 'full' || status === 'used') {
      throw new ServiceError('ROOM_FULL', 'That room already has two players.', 409);
    }
    const host = this.state.participants[room.hostParticipantId];
    if (!host) {
      throw new ServiceError('INVITE_INVALID', 'That invite is invalid or has expired.', 400);
    }
    const guest: ParticipantRecord = {
      id: randomUUID(),
      roomId: room.id,
      displayName: input.displayName,
      role: 'guest',
      side: oppositeSide(room.settings.hostSide),
      joinedAt: now,
      lastSeenAt: now,
      status: 'JOINED',
      tokenVersion: 1,
      ready: false,
    };
    this.state.participants[guest.id] = guest;
    room.inviteConsumedAt = now;
    room.status = 'WAITING';
    this.appendEvent(
      room,
      'room.participant.joined',
      { participantId: guest.id, role: 'guest', side: guest.side },
      now,
    );
    this.save();
    const token = this.signToken(guest, now);
    return {
      roomId: room.id,
      participantId: guest.id,
      token,
      snapshot: this.buildSnapshot(guest, room, now),
    };
  }

  getSnapshot(roomId: string, token: string | null | undefined, options: { after?: number } = {}): RoomSnapshot {
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.reconcileAndSave(room, now);
    // Update presence lease without emitting an event; avoid disk churn on rapid polling.
    if (now - participant.lastSeenAt >= 1000) {
      participant.lastSeenAt = now;
      if (participant.status !== 'LEFT' && participant.status !== 'REMOVED') this.save();
    }
    return this.buildSnapshot(participant, room, now, options);
  }

  setReady(roomId: string, token: string | null | undefined, raw: { ready?: boolean }): RoomSnapshot {
    const input = parseInput(readySchema, raw);
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.reconcileAndSave(room, now);
    if (room.status === 'CLOSED') throw new ServiceError('ROOM_CLOSED', 'This room is closed.', 409);
    if (room.status === 'IN_GAME' || room.status === 'POST_GAME') {
      throw new ServiceError('INVALID_STATE', 'Readiness can only change in the lobby.', 409);
    }
    if (participant.status === 'LEFT' || participant.status === 'REMOVED') {
      throw new ServiceError('FORBIDDEN', 'You are no longer in this room.', 403);
    }
    if (participant.ready === input.ready && room.status === roomStatusAfterReady(room, this.participantsInRoom(roomId))) {
      participant.lastSeenAt = now;
      return this.buildSnapshot(participant, room, now);
    }
    participant.ready = input.ready;
    participant.status = input.ready ? 'READY' : 'JOINED';
    participant.lastSeenAt = now;
    room.status = roomStatusAfterReady(room, this.participantsInRoom(roomId));
    this.appendEvent(
      room,
      'room.ready.updated',
      { participantId: participant.id, ready: input.ready, roomStatus: room.status },
      now,
    );
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  startGame(roomId: string, token: string | null | undefined, raw: unknown = {}): RoomSnapshot {
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    void raw;
    this.reconcileAndSave(room, now);
    if (room.status === 'CLOSED') throw new ServiceError('ROOM_CLOSED', 'This room is closed.', 409);
    if (participant.role !== 'host' || participant.id !== room.hostParticipantId) {
      throw new ServiceError('FORBIDDEN', 'Only the host can start the game.', 403);
    }
    if (room.status === 'IN_GAME' || (room.currentGameId && this.state.games[room.currentGameId]?.status !== 'FINISHED')) {
      throw new ServiceError('INVALID_STATE', 'A game is already in progress.', 409);
    }
    const participants = this.participantsInRoom(roomId).filter((p) => p.status !== 'LEFT' && p.status !== 'REMOVED');
    const host = participants.find((p) => p.id === room.hostParticipantId);
    const guest = participants.find((p) => p.role === 'guest');
    if (!host || !guest) {
      throw new ServiceError('NOT_READY', 'Both players must be in the room before the game can start.', 409);
    }
    if (!host.ready || !guest.ready || room.status !== 'READY') {
      throw new ServiceError('NOT_READY', 'Both players must be ready before the host starts.', 409);
    }
    const game = this.createGameRecord(room, host, guest, room.settings.hostSide, now);
    room.currentGameId = game.id;
    room.gameIds.push(game.id);
    room.status = 'IN_GAME';
    this.appendEvent(
      room,
      'game.started',
      {
        gameId: game.id,
        initialFen: game.initialFen,
        whiteParticipantId: game.whiteParticipantId,
        blackParticipantId: game.blackParticipantId,
        clock: clockSnapshot(game.clock, now),
      },
      now,
      game.id,
    );
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  private createGameRecord(
    room: RoomRecord,
    host: ParticipantRecord,
    guest: ParticipantRecord,
    hostSide: Side,
    now: number,
    swapColours = false,
  ): GameRecord {
    const hostEffective: Side = swapColours ? oppositeSide(hostSide) : hostSide;
    const guestEffective: Side = oppositeSide(hostEffective);
    // Keep participant.side synchronised with the active game for move authorization.
    host.side = hostEffective;
    guest.side = guestEffective;
    const tc = MULTIPLAYER_CONFIG.timeControls[room.settings.timeControl as TimeControlPreset];
    const whiteParticipant = hostEffective === 'w' ? host : guest;
    const blackParticipant = hostEffective === 'b' ? host : guest;
    const id = randomUUID();
    const base: Omit<GameRecord, 'pgn'> = {
      id,
      roomId: room.id,
      whiteParticipantId: whiteParticipant.id,
      blackParticipantId: blackParticipant.id,
      whiteName: whiteParticipant.displayName,
      blackName: blackParticipant.displayName,
      timeControlLabel: tc.label,
      status: 'ACTIVE',
      initialFen: START_FEN,
      currentFen: START_FEN,
      sideToMove: 'w',
      halfmove: 0,
      fullmove: 1,
      result: null,
      termination: null,
      version: 1,
      ply: 0,
      clock: {
        whiteMs: tc.baseMs,
        blackMs: tc.baseMs,
        incrementMs: tc.incrementMs,
        activeSide: 'w',
        turnStartedAt: now,
        untimed: tc.untimed,
        pendingFirstMove: !tc.untimed,
        version: 1,
      },
      drawOffer: null,
      rematchVotes: [],
      createdAt: now,
      finishedAt: null,
    };
    const game: GameRecord = { ...base, pgn: '' };
    game.pgn = this.buildPgn(game, [], null);
    this.state.games[id] = game;
    this.state.moves[id] = [];
    return game;
  }

  // ── Chess moves and game actions ───────────────────────────────────────────
  submitMove(
    roomId: string,
    token: string | null | undefined,
    raw: MoveInput,
  ): RoomSnapshot & { acceptedMove?: MoveView } {
    const input = parseInput(moveSchema, raw);
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.checkRateLimit('move', participant.id);
    if (room.status === 'CLOSED') throw new ServiceError('ROOM_CLOSED', 'This room is closed.', 409);
    const game = room.currentGameId ? this.state.games[room.currentGameId] : null;
    if (!game) throw new ServiceError('GAME_NOT_STARTED', 'The game has not started yet.', 409);

    // Idempotent retry: return the prior acknowledgement without re-applying the move.
    const existing = this.movesForGame(game.id).find((move) => move.clientMoveId === input.clientMoveId);
    if (existing) {
      if (existing.movedBy !== participant.id) {
        throw new ServiceError('DUPLICATE_COMMAND', 'That command id was already used for another move.', 409);
      }
      return { ...this.buildSnapshot(participant, room, now), acceptedMove: this.mapMove(existing) };
    }

    this.reconcileAndSave(room, now);
    if ((room.status as string) === 'CLOSED') throw new ServiceError('ROOM_CLOSED', 'This room is closed.', 409);
    if (game.status === 'FINISHED') {
      throw new ServiceError('GAME_FINISHED', 'This game has finished.', 409);
    }
    if (game.status !== 'ACTIVE' && game.status !== 'DRAW_PENDING') {
      throw new ServiceError('INVALID_STATE', 'The game is not accepting moves.', 409);
    }
    const isPlayer = participant.id === game.whiteParticipantId || participant.id === game.blackParticipantId;
    if (!isPlayer) throw new ServiceError('FORBIDDEN', 'Only the two players can move.', 403);
    if (input.expectedPly !== game.ply || (input.expectedVersion !== undefined && input.expectedVersion !== game.version)) {
      throw new ServiceError('STALE_POSITION', 'The position changed. Sync and try again.', 409, true);
    }
    if (game.sideToMove !== participant.side) {
      throw new ServiceError('NOT_YOUR_TURN', 'It is not your turn.', 409);
    }
    const chess = new Chess(game.currentFen);
    let applied;
    try {
      const parsed = parseSquare(input.uci);
      applied = chess.move({ from: parsed.from, to: parsed.to, promotion: parsed.promotion });
    } catch {
      applied = null;
    }
    if (!applied) {
      throw new ServiceError('ILLEGAL_MOVE', 'That move is not legal in this position.', 422);
    }
    const nextClock = applyClockAfterMove(game.clock, now);
    let result: string | null = null;
    let termination: string | null = null;
    if (chess.isCheckmate()) {
      result = chess.turn() === 'w' ? '0-1' : '1-0';
      termination = 'checkmate';
    } else if (chess.isStalemate()) {
      result = '1/2-1/2';
      termination = 'stalemate';
    } else if (chess.isInsufficientMaterial()) {
      result = '1/2-1/2';
      termination = 'insufficient-material';
    } else if (chess.isThreefoldRepetition()) {
      result = '1/2-1/2';
      termination = 'threefold-repetition';
    } else if (chess.isDrawByFiftyMoves()) {
      result = '1/2-1/2';
      termination = 'fifty-move';
    } else if (chess.isDraw()) {
      result = '1/2-1/2';
      termination = 'draw';
    }
    const fenAfter = chess.fen();
    const fields = fenAfter.split(' ');
    const record: MoveRecord = {
      id: randomUUID(),
      gameId: game.id,
      ply: game.ply + 1,
      uci: `${applied.from}${applied.to}${applied.promotion ?? ''}`,
      san: applied.san,
      fenBefore: game.currentFen,
      fenAfter,
      movedBy: participant.id,
      color: participant.side,
      clientMoveId: input.clientMoveId,
      createdAt: now,
    };
    const list = this.state.moves[game.id] ?? [];
    list.push(record);
    this.state.moves[game.id] = list;
    game.currentFen = fenAfter;
    game.sideToMove = chess.turn();
    game.halfmove = Number(fields[4] ?? 0);
    game.fullmove = Number(fields[5] ?? 1);
    game.ply += 1;
    game.version += 1;
    game.clock = nextClock;
    game.drawOffer = null;
    game.status = result ? 'FINISHED' : 'ACTIVE';
    game.result = result;
    game.termination = termination;
    game.pgn = this.buildPgn(game, list, result);
    if (result) {
      game.finishedAt = now;
      room.status = 'POST_GAME';
    }
    this.appendEvent(
      room,
      'game.move.accepted',
      {
        gameId: game.id,
        ply: record.ply,
        uci: record.uci,
        san: record.san,
        fenAfter,
        nextSide: game.sideToMove,
        clocks: clockSnapshot(game.clock, now),
        gameVersion: game.version,
        clientMoveId: input.clientMoveId,
      },
      now,
      game.id,
    );
    if (result && termination) {
      this.appendEvent(
        room,
        'game.finished',
        {
          gameId: game.id,
          result,
          termination,
          winnerSide: result === '1-0' ? 'w' : result === '0-1' ? 'b' : null,
          pgn: game.pgn,
          clocks: clockSnapshot(game.clock, now),
        },
        now,
        game.id,
      );
    }
    this.save();
    return { ...this.buildSnapshot(participant, room, now), acceptedMove: this.mapMove(record) };
  }

  offerDraw(roomId: string, token: string | null | undefined): RoomSnapshot {
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.reconcileAndSave(room, now);
    if (room.status === 'CLOSED') throw new ServiceError('ROOM_CLOSED', 'This room is closed.', 409);
    const game = room.currentGameId ? this.state.games[room.currentGameId] : null;
    if (!game || (game.status !== 'ACTIVE' && game.status !== 'DRAW_PENDING')) {
      throw new ServiceError('INVALID_STATE', 'A draw cannot be offered right now.', 409);
    }
    const isPlayer = participant.id === game.whiteParticipantId || participant.id === game.blackParticipantId;
    if (!isPlayer) throw new ServiceError('FORBIDDEN', 'Only the players can offer a draw.', 403);
    if (game.drawOffer) {
      throw new ServiceError('INVALID_STATE', 'A draw offer is already pending.', 409);
    }
    game.drawOffer = {
      bySide: participant.side,
      byParticipantId: participant.id,
      expiresAt: now + MULTIPLAYER_CONFIG.drawOfferTtlMs,
    };
    game.status = 'DRAW_PENDING';
    game.version += 1;
    this.appendEvent(
      room,
      'game.draw.offered',
      { gameId: game.id, offeringSide: participant.side, expiresAt: game.drawOffer.expiresAt },
      now,
      game.id,
    );
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  respondDraw(roomId: string, token: string | null | undefined, raw: { accept: boolean }): RoomSnapshot {
    const input = parseInput(drawRespondSchema, raw);
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.reconcileAndSave(room, now);
    const game = room.currentGameId ? this.state.games[room.currentGameId] : null;
    if (!game || game.status !== 'DRAW_PENDING' || !game.drawOffer) {
      throw new ServiceError('NO_DRAW_OFFER', 'There is no active draw offer.', 409);
    }
    if (game.drawOffer.expiresAt <= now) {
      throw new ServiceError('NO_DRAW_OFFER', 'That draw offer has expired.', 409);
    }
    const isOpponent = participant.id !== game.drawOffer.byParticipantId;
    if (!isOpponent) throw new ServiceError('FORBIDDEN', 'The offering player cannot respond to their own offer.', 403);
    if (participant.id !== game.whiteParticipantId && participant.id !== game.blackParticipantId) {
      throw new ServiceError('FORBIDDEN', 'Only the players can respond to a draw offer.', 403);
    }
    if (input.accept) {
      game.drawOffer = null;
      game.status = 'FINISHED';
      game.result = '1/2-1/2';
      game.termination = 'draw-agreed';
      game.finishedAt = now;
      game.version += 1;
      game.pgn = this.buildPgn(game, this.movesForGame(game.id), game.result);
      room.status = 'POST_GAME';
      this.appendEvent(
        room,
        'game.finished',
        { gameId: game.id, result: game.result, termination: game.termination, pgn: game.pgn },
        now,
        game.id,
      );
    } else {
      game.drawOffer = null;
      game.status = 'ACTIVE';
      game.version += 1;
      this.appendEvent(room, 'game.draw.declined', { gameId: game.id }, now, game.id);
    }
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  resign(roomId: string, token: string | null | undefined, raw: { confirm?: boolean }): RoomSnapshot {
    const input = resignSchema.safeParse(raw);
    if (!input.success) {
      throw new ServiceError('CONFIRMATION_REQUIRED', 'Confirm that you want to resign.', 400);
    }
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.reconcileAndSave(room, now);
    if (room.status === 'CLOSED') throw new ServiceError('ROOM_CLOSED', 'This room is closed.', 409);
    const game = room.currentGameId ? this.state.games[room.currentGameId] : null;
    if (!game || game.status === 'FINISHED') {
      throw new ServiceError('GAME_FINISHED', 'There is no active game to resign.', 409);
    }
    const isWhite = participant.id === game.whiteParticipantId;
    const isBlack = participant.id === game.blackParticipantId;
    if (!isWhite && !isBlack) throw new ServiceError('FORBIDDEN', 'Only the players can resign.', 403);
    const winner: Side = isWhite ? 'b' : 'w';
    game.status = 'FINISHED';
    game.result = winner === 'w' ? '1-0' : '0-1';
    game.termination = 'resignation';
    game.finishedAt = now;
    game.drawOffer = null;
    game.version += 1;
    game.pgn = this.buildPgn(game, this.movesForGame(game.id), game.result);
    room.status = 'POST_GAME';
    this.appendEvent(
      room,
      'game.finished',
      {
        gameId: game.id,
        result: game.result,
        termination: 'resignation',
        winnerSide: winner,
        resignedBy: participant.id,
        pgn: game.pgn,
      },
      now,
      game.id,
    );
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  rematch(roomId: string, token: string | null | undefined): RoomSnapshot {
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.reconcileAndSave(room, now);
    if (room.status === 'CLOSED') throw new ServiceError('ROOM_CLOSED', 'This room is closed.', 409);
    const game = room.currentGameId ? this.state.games[room.currentGameId] : null;
    if (!game || game.status !== 'FINISHED' || room.status !== 'POST_GAME') {
      throw new ServiceError('INVALID_STATE', 'A rematch is only available after a finished game.', 409);
    }
    if (!game.rematchVotes.includes(participant.id)) {
      game.rematchVotes.push(participant.id);
      this.appendEvent(room, 'room.rematch.voted', { gameId: game.id, participantId: participant.id }, now, game.id);
    }
    const allPlayers = this.participantsInRoom(roomId).filter(
      (p) =>
        (p.id === game.whiteParticipantId || p.id === game.blackParticipantId) &&
        p.status !== 'LEFT' &&
        p.status !== 'REMOVED',
    );
    if (allPlayers.length === 2 && allPlayers.every((p) => game.rematchVotes.includes(p.id))) {
      const hostParticipant = this.state.participants[room.hostParticipantId];
      const guestParticipant = this.participantsInRoom(roomId).find((p) => p.role === 'guest' && p.id !== room.hostParticipantId);
      if (!hostParticipant || !guestParticipant) {
        throw new ServiceError('NOT_READY', 'Both players are needed for a rematch.', 409);
      }
      const previousHostSide: Side =
        game.whiteParticipantId === hostParticipant.id
          ? 'w'
          : game.blackParticipantId === hostParticipant.id
            ? 'b'
            : room.settings.hostSide;
      game.rematchVotes = [];
      const next = this.createGameRecord(room, hostParticipant, guestParticipant, previousHostSide, now, true);
      room.currentGameId = next.id;
      room.gameIds.push(next.id);
      room.status = 'IN_GAME';
      hostParticipant.ready = true;
      guestParticipant.ready = true;
      this.appendEvent(
        room,
        'game.rematch.started',
        { gameId: next.id, hostSide: hostParticipant.side, guestSide: guestParticipant.side },
        now,
        next.id,
      );
    }
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  // ── Presence, lifecycle and moderation ─────────────────────────────────────
  leave(roomId: string, token: string | null | undefined): RoomSnapshot {
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    if (participant.status === 'LEFT') return this.buildSnapshot(participant, room, now);
    participant.status = 'LEFT';
    participant.ready = false;
    participant.lastSeenAt = now;
    if (room.status === 'WAITING' || room.status === 'READY') {
      room.status = roomStatusAfterReady(room, this.participantsInRoom(roomId));
    }
    this.appendEvent(
      room,
      'room.presence.updated',
      { participantId: participant.id, presence: 'left' },
      now,
    );
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  closeRoom(roomId: string, token: string | null | undefined, raw: { confirm?: boolean }): RoomSnapshot {
    const input = closeSchema.safeParse(raw);
    if (!input.success) {
      throw new ServiceError('CONFIRMATION_REQUIRED', 'Confirm that you want to close the room.', 400);
    }
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.reconcileAndSave(room, now);
    if (participant.role !== 'host' || participant.id !== room.hostParticipantId) {
      throw new ServiceError('FORBIDDEN', 'Only the host can close the room.', 403);
    }
    if (room.status === 'CLOSED') return this.buildSnapshot(participant, room, now);
    const game = room.currentGameId ? this.state.games[room.currentGameId] : null;
    if (game && game.status !== 'FINISHED') {
      throw new ServiceError('INVALID_STATE', 'Finish or resign the active game before closing the room.', 409);
    }
    room.status = 'CLOSED';
    room.locked = true;
    this.appendEvent(room, 'room.closed', { reason: 'host', hostParticipantId: participant.id }, now);
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  lockRoom(roomId: string, token: string | null | undefined, raw: { locked: boolean }): RoomSnapshot {
    const input = parseInput(lockSchema, raw);
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    if (participant.role !== 'host' || participant.id !== room.hostParticipantId) {
      throw new ServiceError('FORBIDDEN', 'Only the host can lock the room.', 403);
    }
    if (room.status === 'CLOSED') throw new ServiceError('ROOM_CLOSED', 'This room is closed.', 409);
    room.locked = input.locked;
    this.appendEvent(room, 'room.locked.updated', { locked: input.locked }, now);
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  kickParticipant(roomId: string, token: string | null | undefined, raw: { participantId: string }): RoomSnapshot {
    const input = parseInput(kickSchema, raw);
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    if (participant.role !== 'host' || participant.id !== room.hostParticipantId) {
      throw new ServiceError('FORBIDDEN', 'Only the host can remove a participant.', 403);
    }
    if (room.status === 'IN_GAME') {
      throw new ServiceError('INVALID_STATE', 'Participants cannot be removed during an active game.', 409);
    }
    const target = this.state.participants[input.participantId];
    if (!target || target.roomId !== roomId) {
      throw new ServiceError('NOT_FOUND', 'That participant is not in this room.', 404);
    }
    if (target.id === room.hostParticipantId) {
      throw new ServiceError('FORBIDDEN', 'The host cannot remove themselves.', 403);
    }
    target.status = 'REMOVED';
    target.ready = false;
    target.tokenVersion += 1;
    if (room.status === 'WAITING' || room.status === 'READY') {
      room.status = roomStatusAfterReady(room, this.participantsInRoom(roomId));
    }
    this.appendEvent(
      room,
      'room.participant.removed',
      { participantId: target.id, removedBy: participant.id },
      now,
    );
    this.save();
    return this.buildSnapshot(participant, room, now);
  }

  reportParticipant(roomId: string, token: string | null | undefined, raw: ReportInput): { reportId: string } {
    const input = parseInput(reportSchema, raw);
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.checkRateLimit('report', participant.id);
    const target = this.state.participants[input.participantId];
    if (!target || target.roomId !== roomId) {
      throw new ServiceError('NOT_FOUND', 'That participant is not in this room.', 404);
    }
    if (target.id === participant.id) {
      throw new ServiceError('VALIDATION_ERROR', 'You cannot report yourself.', 400);
    }
    const reportId = randomUUID();
    this.state.reports.push({
      id: reportId,
      roomId,
      reporterParticipantId: participant.id,
      reportedParticipantId: target.id,
      category: input.category,
      details: input.details,
      createdAt: now,
      status: 'open',
    });
    this.appendEvent(
      room,
      'room.report.created',
      { reportId, category: input.category },
      now,
    );
    this.save();
    return { reportId };
  }

  async mediaToken(
    roomId: string,
    token: string | null | undefined,
  ): Promise<
    | {
        configured: true;
        url: string;
        token: string;
        roomName: string;
        expiresAt: number;
        canPublish: boolean;
        canSubscribe: boolean;
      }
    | { configured: false; reason: string }
  > {
    const now = this.now();
    const { participant, room } = this.authenticate(roomId, token);
    this.checkRateLimit('mediaToken', participant.id);
    if (participant.status === 'LEFT' || participant.status === 'REMOVED' || room.status === 'CLOSED') {
      throw new ServiceError('FORBIDDEN', 'You cannot join media for this room.', 403);
    }
    if (!this.livekit) {
      return {
        configured: false,
        reason: 'Audio and video are not configured on this server. Chess works normally without them.',
      };
    }
    const ttlSeconds = MULTIPLAYER_CONFIG.mediaTokenTtlSeconds;
    const roomName = `ep-${room.id}`;
    const access = new AccessToken(this.livekit.apiKey, this.livekit.apiSecret, {
      identity: participant.id,
      name: participant.displayName,
      ttl: ttlSeconds,
    });
    access.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    const jwt = await access.toJwt();
    return {
      configured: true,
      url: this.livekit.url,
      token: jwt,
      roomName,
      expiresAt: now + ttlSeconds * 1000,
      canPublish: true,
      canSubscribe: true,
    };
  }

  // ── Persisted game + shared review ─────────────────────────────────────────
  getGame(
    gameId: string,
    token: string | null | undefined,
  ): {
    gameId: string;
    roomId: string;
    pgn: string;
    result: string | null;
    termination: string | null;
    initialFen: string;
    whiteName: string;
    blackName: string;
    timeControlLabel: string;
    yourSide: Side;
    createdAt: number;
    finishedAt: number | null;
    moves: MoveView[];
  } {
    const now = this.now();
    const { participant, room, game } = this.authenticateGame(gameId, token);
    this.reconcileAndSave(room, now);
    if (game.status !== 'FINISHED') {
      throw new ServiceError('INVALID_STATE', 'The game is not finished yet.', 409);
    }
    const yourSide: Side =
      participant.id === game.whiteParticipantId ? 'w' : participant.id === game.blackParticipantId ? 'b' : 'w';
    return {
      gameId: game.id,
      roomId: game.roomId,
      pgn: game.pgn,
      result: game.result,
      termination: game.termination,
      initialFen: game.initialFen,
      whiteName: game.whiteName,
      blackName: game.blackName,
      timeControlLabel: game.timeControlLabel,
      yourSide,
      createdAt: game.createdAt,
      finishedAt: game.finishedAt,
      moves: this.movesForGame(gameId).map((move) => this.mapMove(move)),
    };
  }

  createReviewSession(
    gameId: string,
    token: string | null | undefined,
  ): {
    game: ReturnType<MultiplayerService['getGame']>;
    review: ReviewView;
  } {
    const now = this.now();
    const { participant, room, game } = this.authenticateGame(gameId, token);
    this.reconcileAndSave(room, now);
    if (game.status !== 'FINISHED') {
      throw new ServiceError('INVALID_STATE', 'Shared review opens after the game finishes.', 409);
    }
    if (!this.state.reviews[gameId]) {
      const review: ReviewSessionRecord = {
        gameId,
        roomId: room.id,
        cursorPly: 0,
        followMode: true,
        updatedBy: participant.id,
        updatedAt: now,
        version: 1,
      };
      this.state.reviews[gameId] = review;
      if (!this.state.annotations[gameId]) this.state.annotations[gameId] = [];
      this.appendEvent(room, 'review.session.created', { gameId }, now, gameId);
      this.save();
    }
    const review = this.reviewView(gameId, now);
    if (!review) throw new ServiceError('NOT_FOUND', 'That review session was not found.', 404);
    return { game: this.getGame(gameId, token), review };
  }

  getReviewSession(
    gameId: string,
    token: string | null | undefined,
  ): {
    game: ReturnType<MultiplayerService['getGame']>;
    review: ReviewView;
  } {
    const now = this.now();
    const { room, game } = this.authenticateGame(gameId, token);
    this.reconcileAndSave(room, now);
    if (game.status !== 'FINISHED') {
      throw new ServiceError('INVALID_STATE', 'Shared review opens after the game finishes.', 409);
    }
    const review = this.reviewView(gameId, now);
    if (!review) throw new ServiceError('NOT_FOUND', 'That review session was not found.', 404);
    return { game: this.getGame(gameId, token), review };
  }

  updateReviewCursor(
    gameId: string,
    token: string | null | undefined,
    raw: { ply: number; followMode: boolean },
  ): ReviewView {
    const input = parseInput(reviewCursorSchema, raw);
    const now = this.now();
    const { participant, room, game } = this.authenticateGame(gameId, token);
    this.reconcileAndSave(room, now);
    if (game.status !== 'FINISHED') {
      throw new ServiceError('INVALID_STATE', 'Shared review opens after the game finishes.', 409);
    }
    if (input.ply > game.ply) {
      throw new ServiceError('VALIDATION_ERROR', 'That position is not in this game.', 400);
    }
    const existing = this.state.reviews[gameId];
    const review: ReviewSessionRecord = existing ?? {
      gameId,
      roomId: room.id,
      cursorPly: 0,
      followMode: true,
      updatedBy: participant.id,
      updatedAt: now,
      version: 0,
    };
    review.cursorPly = input.ply;
    review.followMode = input.followMode;
    review.updatedBy = participant.id;
    review.updatedAt = now;
    review.version += 1;
    this.state.reviews[gameId] = review;
    if (!this.state.annotations[gameId]) this.state.annotations[gameId] = [];
    this.appendEvent(
      room,
      'review.cursor.updated',
      { gameId, ply: input.ply, actor: participant.id, followMode: input.followMode },
      now,
      gameId,
    );
    this.save();
    const view = this.reviewView(gameId, now);
    if (!view) throw new ServiceError('NOT_FOUND', 'That review session was not found.', 404);
    return view;
  }

  createAnnotation(gameId: string, token: string | null | undefined, raw: AnnotationInput): AnnotationView {
    const input = parseInput<AnnotationInput>(annotationInputSchema, raw);
    const now = this.now();
    const { participant, room, game } = this.authenticateGame(gameId, token);
    this.reconcileAndSave(room, now);
    if (game.status !== 'FINISHED') {
      throw new ServiceError('INVALID_STATE', 'Annotations are available in post-game review.', 409);
    }
    if (participant.status === 'LEFT' || participant.status === 'REMOVED') {
      throw new ServiceError('FORBIDDEN', 'You are no longer in this room.', 403);
    }
    if (input.ply > game.ply) {
      throw new ServiceError('VALIDATION_ERROR', 'That position is not in this game.', 400);
    }
    const annotations = this.state.annotations[gameId] ?? [];
    const record: AnnotationRecord = {
      id: randomUUID(),
      gameId,
      roomId: room.id,
      ply: input.ply,
      authorParticipantId: participant.id,
      type: input.type,
      ...(input.from ? { from: input.from } : {}),
      ...(input.to ? { to: input.to } : {}),
      ...(input.square ? { square: input.square } : {}),
      ...(input.text ? { text: input.text } : {}),
      createdAt: now,
      expiresAt: now + MULTIPLAYER_CONFIG.annotationTtlMs,
    };
    annotations.push(record);
    this.state.annotations[gameId] = annotations;
    this.appendEvent(
      room,
      'annotation.created',
      {
        gameId,
        annotationId: record.id,
        ply: record.ply,
        type: record.type,
        from: record.from,
        to: record.to,
        square: record.square,
        text: record.text,
        author: participant.id,
        expiresAt: record.expiresAt,
      },
      now,
      gameId,
    );
    this.save();
    const view = this.reviewView(gameId, now);
    const mapped = view?.annotations.find((item) => item.id === record.id);
    if (!mapped) throw new ServiceError('INTERNAL_ERROR', 'Could not save that annotation.', 500);
    return mapped;
  }

  deleteAnnotation(gameId: string, annotationId: string, token: string | null | undefined): ReviewView {
    const now = this.now();
    const { participant, room, game } = this.authenticateGame(gameId, token);
    this.reconcileAndSave(room, now);
    if (game.status !== 'FINISHED') {
      throw new ServiceError('INVALID_STATE', 'Annotations are available in post-game review.', 409);
    }
    const annotations = this.state.annotations[gameId] ?? [];
    const target = annotations.find((item) => item.id === annotationId);
    if (!target) throw new ServiceError('NOT_FOUND', 'That annotation was not found.', 404);
    const isHost = participant.id === room.hostParticipantId;
    if (target.authorParticipantId !== participant.id && !isHost) {
      throw new ServiceError('FORBIDDEN', 'You can only remove your own annotations.', 403);
    }
    this.state.annotations[gameId] = annotations.filter((item) => item.id !== annotationId);
    this.appendEvent(room, 'annotation.removed', { gameId, annotationId }, now, gameId);
    this.save();
    const view = this.reviewView(gameId, now);
    if (!view) throw new ServiceError('NOT_FOUND', 'That review session was not found.', 404);
    return view;
  }
}

export function serviceErrorCode(value: string): ApiErrorCode {
  const parsed = apiErrorCodeSchema.safeParse(value);
  return parsed.success ? parsed.data : 'INTERNAL_ERROR';
}

export function validateDisplayName(value: string): string {
  return parseInput(displayNameSchema, value);
}
