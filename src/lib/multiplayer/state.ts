import { MULTIPLAYER_CONFIG, type TimeControlPreset } from '@/lib/config';
import type {
  AnnotationInput,
  ColourChoice,
  GameStatus,
  MediaDefault,
  ParticipantRole,
  ParticipantStatus,
  RoomStatus,
  Side,
} from './schema';

export interface RoomSettings {
  timeControl: TimeControlPreset;
  colourChoice: ColourChoice;
  /** Resolved at room creation, even when colourChoice is random, so assignment is deterministic. */
  hostSide: Side;
  mediaDefault: MediaDefault;
}

export interface RoomRecord {
  id: string;
  inviteCodeHash: string;
  inviteConsumedAt: number | null;
  hostParticipantId: string;
  status: RoomStatus;
  createdAt: number;
  expiresAt: number;
  settings: RoomSettings;
  locked: boolean;
  version: number;
  sequence: number;
  /** The current/latest game in the room. */
  currentGameId: string | null;
  /** All games in the room, oldest first (for post-game review history). */
  gameIds: string[];
}

export interface ParticipantRecord {
  id: string;
  roomId: string;
  displayName: string;
  role: ParticipantRole;
  side: Side;
  joinedAt: number;
  lastSeenAt: number;
  status: ParticipantStatus;
  tokenVersion: number;
  ready: boolean;
}

export interface ClockState {
  whiteMs: number;
  blackMs: number;
  incrementMs: number;
  activeSide: Side;
  turnStartedAt: number;
  untimed: boolean;
  /** True until White makes the first move of the game; clocks do not tick before then. */
  pendingFirstMove?: boolean;
  version: number;
}

export interface DrawOffer {
  bySide: Side;
  byParticipantId: string;
  expiresAt: number;
}

export interface MoveRecord {
  id: string;
  gameId: string;
  ply: number;
  uci: string;
  san: string;
  fenBefore: string;
  fenAfter: string;
  movedBy: string;
  color: Side;
  clientMoveId: string;
  createdAt: number;
}

export interface GameRecord {
  id: string;
  roomId: string;
  whiteParticipantId: string;
  blackParticipantId: string;
  whiteName: string;
  blackName: string;
  timeControlLabel: string;
  status: GameStatus;
  initialFen: string;
  currentFen: string;
  pgn: string;
  sideToMove: Side;
  halfmove: number;
  fullmove: number;
  result: string | null;
  termination: string | null;
  version: number;
  ply: number;
  clock: ClockState;
  drawOffer: DrawOffer | null;
  rematchVotes: string[];
  createdAt: number;
  finishedAt: number | null;
}

export interface RoomEventRecord {
  id: string;
  roomId: string;
  sequence: number;
  type: string;
  schemaVersion: number;
  payload: Record<string, unknown>;
  createdAt: number;
  /** The game this event belongs to, when relevant. */
  gameId?: string;
}

export interface ReviewSessionRecord {
  gameId: string;
  roomId: string;
  cursorPly: number;
  followMode: boolean;
  updatedBy: string;
  updatedAt: number;
  version: number;
}

export interface AnnotationRecord {
  id: string;
  gameId: string;
  roomId: string;
  ply: number;
  authorParticipantId: string;
  type: AnnotationInput['type'];
  from?: string;
  to?: string;
  square?: string;
  text?: string;
  createdAt: number;
  expiresAt: number | null;
}

export interface ReportRecord {
  id: string;
  roomId: string;
  reporterParticipantId: string;
  reportedParticipantId: string;
  category: string;
  details: string;
  createdAt: number;
  status: 'open';
}

export interface PersistedState {
  schemaVersion: number;
  rooms: Record<string, RoomRecord>;
  participants: Record<string, ParticipantRecord>;
  games: Record<string, GameRecord>;
  moves: Record<string, MoveRecord[]>;
  events: Record<string, RoomEventRecord[]>;
  reviews: Record<string, ReviewSessionRecord>;
  annotations: Record<string, AnnotationRecord[]>;
  reports: ReportRecord[];
}

/**
 * One room's complete slice of the persisted state. Durable storage (Postgres)
 * keeps exactly one document per room, so concurrent server instances can lock
 * and update rooms independently of each other.
 */
export interface RoomDocument {
  room: RoomRecord;
  participants: ParticipantRecord[];
  games: GameRecord[];
  moves: MoveRecord[];
  events: RoomEventRecord[];
  reviews: ReviewSessionRecord[];
  annotations: AnnotationRecord[];
  reports: ReportRecord[];
}

/** Extract one room's slice of the state, or null when the room is unknown. */
export function sliceRoomDocument(state: PersistedState, roomId: string): RoomDocument | null {
  const room = state.rooms[roomId];
  if (!room) return null;
  const gameIds = new Set(room.gameIds);
  if (room.currentGameId) gameIds.add(room.currentGameId);
  return {
    room,
    participants: Object.values(state.participants).filter((participant) => participant.roomId === roomId),
    games: Object.values(state.games).filter((game) => gameIds.has(game.id)),
    moves: Object.values(state.moves)
      .filter((moves) => moves.length > 0 && gameIds.has(moves[0].gameId))
      .flat(),
    events: state.events[roomId] ?? [],
    reviews: Object.values(state.reviews).filter((review) => gameIds.has(review.gameId)),
    annotations: Object.values(state.annotations)
      .filter((annotations) => annotations.length > 0 && gameIds.has(annotations[0].gameId))
      .flat(),
    reports: state.reports.filter((report) => report.roomId === roomId),
  };
}

/** Remove one room and everything derived from it from the state. */
export function dropRoomFromState(state: PersistedState, roomId: string): void {
  const room = state.rooms[roomId];
  const gameIds = new Set<string>(room?.gameIds ?? []);
  if (room?.currentGameId) gameIds.add(room.currentGameId);
  // Games know their room, so stale references can never survive a drop.
  for (const game of Object.values(state.games)) {
    if (game.roomId === roomId) gameIds.add(game.id);
  }
  delete state.rooms[roomId];
  for (const participant of Object.values(state.participants)) {
    if (participant.roomId === roomId) delete state.participants[participant.id];
  }
  for (const gameId of gameIds) {
    delete state.games[gameId];
    delete state.moves[gameId];
    delete state.reviews[gameId];
    delete state.annotations[gameId];
  }
  delete state.events[roomId];
  state.reports = state.reports.filter((report) => report.roomId !== roomId);
}

/** Replace one room's slice with the given document (after dropping the old one). */
export function applyRoomDocument(state: PersistedState, doc: RoomDocument): void {
  dropRoomFromState(state, doc.room.id);
  state.rooms[doc.room.id] = doc.room;
  for (const participant of doc.participants) state.participants[participant.id] = participant;
  for (const game of doc.games) state.games[game.id] = game;
  for (const move of doc.moves) {
    (state.moves[move.gameId] ??= []).push(move);
  }
  state.events[doc.room.id] = [...doc.events];
  for (const review of doc.reviews) state.reviews[review.gameId] = review;
  for (const annotation of doc.annotations) {
    (state.annotations[annotation.gameId] ??= []).push(annotation);
  }
  state.reports.push(...doc.reports);
}

export function emptyState(): PersistedState {
  return {
    schemaVersion: 1,
    rooms: {},
    participants: {},
    games: {},
    moves: {},
    events: {},
    reviews: {},
    annotations: {},
    reports: [],
  };
}

export interface ClockSnapshot {
  whiteMs: number;
  blackMs: number;
  activeSide: Side;
  incrementMs: number;
  untimed: boolean;
  pendingFirstMove: boolean;
  serverTimestamp: number;
  version: number;
}

/** Remaining clock values at a server timestamp. Never mutates stored state. */
export function clockSnapshot(clock: ClockState, now: number): ClockSnapshot {
  if (clock.untimed) {
    return {
      whiteMs: 0,
      blackMs: 0,
      activeSide: clock.activeSide,
      incrementMs: 0,
      untimed: true,
      pendingFirstMove: false,
      serverTimestamp: now,
      version: clock.version,
    };
  }
  const pendingFirstMove = Boolean(clock.pendingFirstMove);
  const elapsed = pendingFirstMove ? 0 : Math.max(0, now - clock.turnStartedAt);
  const activeRemaining = Math.max(0, (clock.activeSide === 'w' ? clock.whiteMs : clock.blackMs) - elapsed);
  return {
    whiteMs: clock.activeSide === 'w' ? activeRemaining : Math.max(0, clock.whiteMs),
    blackMs: clock.activeSide === 'b' ? activeRemaining : Math.max(0, clock.blackMs),
    activeSide: clock.activeSide,
    incrementMs: clock.incrementMs,
    untimed: false,
    pendingFirstMove,
    serverTimestamp: now,
    version: clock.version,
  };
}

/** True when the side to move has run out of time at `now`. */
export function isFlagged(clock: ClockState, now: number): boolean {
  if (clock.untimed || clock.pendingFirstMove) return false;
  const snapshot = clockSnapshot(clock, now);
  const remaining = snapshot.activeSide === 'w' ? snapshot.whiteMs : snapshot.blackMs;
  return remaining <= 0;
}

/** Apply a legal move to the clock, crediting the increment to the mover. */
export function applyClockAfterMove(clock: ClockState, now: number): ClockState {
  if (clock.pendingFirstMove) {
    // White's first move starts the clock for Black; no time is charged and no increment is granted.
    return {
      ...clock,
      pendingFirstMove: false,
      activeSide: clock.activeSide === 'w' ? 'b' : 'w',
      turnStartedAt: now,
      version: clock.version + 1,
    };
  }
  if (clock.untimed) {
    return {
      ...clock,
      activeSide: clock.activeSide === 'w' ? 'b' : 'w',
      turnStartedAt: now,
      version: clock.version + 1,
    };
  }
  const elapsed = Math.max(0, now - clock.turnStartedAt);
  const moverRemaining = Math.max(0, (clock.activeSide === 'w' ? clock.whiteMs : clock.blackMs) - elapsed);
  const moverAfter = moverRemaining + clock.incrementMs;
  return {
    ...clock,
    whiteMs: clock.activeSide === 'w' ? moverAfter : clock.whiteMs,
    blackMs: clock.activeSide === 'b' ? moverAfter : clock.blackMs,
    activeSide: clock.activeSide === 'w' ? 'b' : 'w',
    turnStartedAt: now,
    version: clock.version + 1,
  };
}

/** Clock values recorded when a timeout happens. */
export function clockAfterTimeout(clock: ClockState, now: number): ClockState {
  if (clock.untimed) return clock;
  const snapshot = clockSnapshot(clock, now);
  return {
    ...clock,
    whiteMs: snapshot.whiteMs,
    blackMs: snapshot.blackMs,
    turnStartedAt: now,
    version: clock.version + 1,
  };
}

export function oppositeSide(side: Side): Side {
  return side === 'w' ? 'b' : 'w';
}

export function resolveHostSide(choice: ColourChoice, randomValue: number): Side {
  if (choice === 'white') return 'w';
  if (choice === 'black') return 'b';
  return randomValue < 0.5 ? 'w' : 'b';
}

export type RoomAction =
  | 'ready'
  | 'start'
  | 'move'
  | 'offerDraw'
  | 'respondDraw'
  | 'resign'
  | 'rematch'
  | 'close'
  | 'leave'
  | 'kick'
  | 'lock'
  | 'report'
  | 'mediaToken'
  | 'review';

export interface Permissions {
  canReady: boolean;
  canStart: boolean;
  canMove: boolean;
  canOfferDraw: boolean;
  canRespondDraw: boolean;
  canResign: boolean;
  canRematch: boolean;
  canClose: boolean;
  canLeave: boolean;
  canKick: boolean;
  canLock: boolean;
  canReport: boolean;
  canUseMedia: boolean;
  canReview: boolean;
  canAnnotate: boolean;
}

export interface PermissionContext {
  participant: ParticipantRecord;
  room: RoomRecord;
  game: GameRecord | null;
  now: number;
}

export function permissionsFor({ participant, room, game, now }: PermissionContext): Permissions {
  const isHost = participant.role === 'host' && participant.id === room.hostParticipantId;
  const activeMember = participant.status !== 'LEFT' && participant.status !== 'REMOVED';
  const roomOpen = room.status !== 'CLOSED';
  const inGame = room.status === 'IN_GAME' && game !== null;
  const gameActive = Boolean(game && game.status !== 'FINISHED');
  const isPlayer = activeMember && (participant.side === 'w' || participant.side === 'b');
  const drawPending = Boolean(game?.drawOffer && game.status === 'DRAW_PENDING');
  const drawExpired = Boolean(drawPending && game?.drawOffer && game.drawOffer.expiresAt <= now);
  return {
    canReady: activeMember && roomOpen && !inGame && room.status !== 'POST_GAME',
    canStart: isHost && activeMember && roomOpen && !inGame && room.status !== 'POST_GAME',
    canMove: isPlayer && roomOpen && inGame && gameActive && participant.side === game!.sideToMove,
    canOfferDraw:
      isPlayer &&
      roomOpen &&
      inGame &&
      (game?.status === 'ACTIVE' || game?.status === 'DRAW_PENDING') &&
      !drawPending,
    canRespondDraw:
      isPlayer &&
      roomOpen &&
      inGame &&
      drawPending &&
      !drawExpired &&
      game?.drawOffer?.byParticipantId !== participant.id,
    canResign: isPlayer && roomOpen && inGame && gameActive && game?.status !== 'FINISHED',
    canRematch:
      activeMember &&
      roomOpen &&
      room.status === 'POST_GAME' &&
      Boolean(game && game.status === 'FINISHED') &&
      !game?.rematchVotes.includes(participant.id),
    canClose: isHost && activeMember && roomOpen && !inGame,
    canLeave: activeMember && roomOpen,
    canKick: isHost && activeMember && roomOpen && !inGame,
    canLock: isHost && activeMember && roomOpen && !inGame,
    canReport: activeMember && roomOpen,
    canUseMedia: activeMember && roomOpen,
    canReview: activeMember && roomOpen && Boolean(game && game.status === 'FINISHED'),
    canAnnotate: activeMember && roomOpen && Boolean(game && game.status === 'FINISHED'),
  };
}

/** Room transition when a participant toggles readiness. */
export function roomStatusAfterReady(room: RoomRecord, participants: ParticipantRecord[]): RoomStatus {
  if (room.status === 'CLOSED') return 'CLOSED';
  if (room.status === 'IN_GAME' || room.status === 'POST_GAME') return room.status;
  const players = participants.filter((p) => p.status !== 'LEFT' && p.status !== 'REMOVED');
  const hasBoth = players.some((p) => p.role === 'host') && players.some((p) => p.role === 'guest');
  const allReady = hasBoth && players.every((p) => p.ready);
  return allReady ? 'READY' : 'WAITING';
}

export function presenceFor(
  participant: ParticipantRecord,
  now: number,
): 'connected' | 'reconnecting' | 'left' | 'removed' {
  if (participant.status === 'LEFT') return 'left';
  if (participant.status === 'REMOVED') return 'removed';
  if (now - participant.lastSeenAt <= MULTIPLAYER_CONFIG.presenceLeaseMs) return 'connected';
  return 'reconnecting';
}

export function canJoinRoom(
  room: RoomRecord,
  participants: ParticipantRecord[],
  now: number,
): 'ok' | 'closed' | 'expired' | 'locked' | 'full' | 'used' {
  if (room.status === 'CLOSED') return 'closed';
  if (now > room.expiresAt) return 'expired';
  if (room.locked) return 'locked';
  if (room.status !== 'WAITING' && room.status !== 'CREATED' && room.status !== 'READY') return 'closed';
  if (room.inviteConsumedAt !== null) return 'used';
  const guest = participants.find((p) => p.role === 'guest' && p.status !== 'LEFT' && p.status !== 'REMOVED');
  if (guest) return 'full';
  return 'ok';
}

export function isAnnotationExpired(annotation: AnnotationRecord, now: number): boolean {
  return annotation.expiresAt !== null && annotation.expiresAt <= now;
}

export function cleanText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}
