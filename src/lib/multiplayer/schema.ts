import { z } from 'zod';
import { MULTIPLAYER_CONFIG } from '@/lib/config';

export const SIDE_VALUES = ['w', 'b'] as const;
export const sideSchema = z.enum(SIDE_VALUES);
export type Side = z.infer<typeof sideSchema>;

export const roomStatusSchema = z.enum([
  'CREATED',
  'WAITING',
  'READY',
  'IN_GAME',
  'POST_GAME',
  'CLOSED',
]);
export type RoomStatus = z.infer<typeof roomStatusSchema>;

export const participantRoleSchema = z.enum(['host', 'guest']);
export type ParticipantRole = z.infer<typeof participantRoleSchema>;

export const participantStatusSchema = z.enum([
  'INVITED',
  'JOINED',
  'READY',
  'CONNECTED',
  'RECONNECTING',
  'LEFT',
  'REMOVED',
]);
export type ParticipantStatus = z.infer<typeof participantStatusSchema>;

export const gameStatusSchema = z.enum(['NOT_STARTED', 'ACTIVE', 'DRAW_PENDING', 'FINISHED']);
export type GameStatus = z.infer<typeof gameStatusSchema>;

export const timeControlSchema = z.enum(['untimed', '5+0', '10+0', '10+5']);
export type TimeControlPreset = z.infer<typeof timeControlSchema>;

export const colourChoiceSchema = z.enum(['white', 'black', 'random']);
export type ColourChoice = z.infer<typeof colourChoiceSchema>;

export const mediaDefaultSchema = z.enum(['off', 'audio', 'video']);
export type MediaDefault = z.infer<typeof mediaDefaultSchema>;

export const displayNameSchema = z
  .string()
  .trim()
  .min(MULTIPLAYER_CONFIG.minDisplayNameLength, 'Name must be at least 2 characters.')
  .max(MULTIPLAYER_CONFIG.maxDisplayNameLength, 'Name must be at most 24 characters.')
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), 'Name contains unsupported characters.')
  .refine((value) => value.trim().length > 0, 'Enter a display name.');

export const createRoomSchema = z.object({
  displayName: displayNameSchema,
  timeControl: timeControlSchema,
  colourChoice: colourChoiceSchema,
  mediaDefault: mediaDefaultSchema.optional().default('off'),
});
export type CreateRoomInput = z.infer<typeof createRoomSchema>;

export const joinRoomSchema = z.object({
  inviteCode: z.string().trim().min(8).max(200),
  displayName: displayNameSchema,
});
export type JoinRoomInput = z.infer<typeof joinRoomSchema>;

export const readySchema = z.object({
  ready: z.boolean().default(true),
});

export const startSchema = z.object({}).strict();

export const leaveSchema = z.object({}).strict();

export const closeSchema = z.object({
  confirm: z.literal(true),
});

export const resignSchema = z.object({
  confirm: z.literal(true),
});

export const lockSchema = z.object({
  locked: z.boolean(),
});

export const kickSchema = z.object({
  participantId: z.string().min(1).max(120),
});

const uciPattern = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const squarePattern = /^[a-h][1-8]$/;

export const moveSchema = z.object({
  uci: z.string().regex(uciPattern, 'Moves must be UCI coordinates.'),
  expectedPly: z.number().int().min(0).max(1000),
  expectedVersion: z.number().int().min(0).max(1_000_000).optional(),
  clientMoveId: z.string().min(8).max(80),
});
export type MoveInput = z.infer<typeof moveSchema>;

export const drawOfferSchema = z.object({
  clientCommandId: z.string().min(8).max(80).optional(),
});

export const drawRespondSchema = z.object({
  accept: z.boolean(),
  clientCommandId: z.string().min(8).max(80).optional(),
});

export const reportSchema = z.object({
  participantId: z.string().min(1).max(120),
  category: z.enum(['harassment', 'spam', 'inappropriate_name', 'other']),
  details: z.string().trim().max(MULTIPLAYER_CONFIG.maxReportDetailsLength).default(''),
});
export type ReportInput = z.infer<typeof reportSchema>;

export const reviewCursorSchema = z.object({
  ply: z.number().int().min(0).max(1000),
  followMode: z.boolean(),
});

export const annotationInputSchema = z
  .object({
    ply: z.number().int().min(0).max(1000),
    type: z.enum(['arrow', 'square', 'note']),
    from: z.string().regex(squarePattern).optional(),
    to: z.string().regex(squarePattern).optional(),
    square: z.string().regex(squarePattern).optional(),
    text: z.string().trim().max(MULTIPLAYER_CONFIG.maxAnnotationTextLength).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === 'arrow') {
      if (!value.from || !value.to) {
        ctx.addIssue({ code: 'custom', message: 'An arrow needs from and to squares.' });
      } else if (value.from === value.to) {
        ctx.addIssue({ code: 'custom', message: 'An arrow needs two different squares.' });
      }
    }
    if (value.type === 'square' && !value.square) {
      ctx.addIssue({ code: 'custom', message: 'A square annotation needs a square.' });
    }
    if (value.type === 'note' && !value.text) {
      ctx.addIssue({ code: 'custom', message: 'A note needs text.' });
    }
  });
export type AnnotationInput = z.infer<typeof annotationInputSchema>;

export const apiErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'INVITE_INVALID',
  'ROOM_LOCKED',
  'ROOM_FULL',
  'ROOM_CLOSED',
  'ROOM_EXPIRED',
  'INVALID_STATE',
  'NOT_READY',
  'GAME_NOT_STARTED',
  'GAME_FINISHED',
  'NOT_YOUR_TURN',
  'ILLEGAL_MOVE',
  'STALE_POSITION',
  'DUPLICATE_COMMAND',
  'NO_DRAW_OFFER',
  'RATE_LIMITED',
  'CONFIRMATION_REQUIRED',
  'MEDIA_UNAVAILABLE',
  'INTERNAL_ERROR',
]);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export interface ApiErrorEnvelope {
  error: {
    code: ApiErrorCode;
    message: string;
    requestId: string;
    retryable: boolean;
  };
}

export const inviteCodeParamSchema = z.string().trim().min(8).max(200);

/* ── Persisted room documents (durable Postgres storage) ──────────────────────
 * A room document is one room's complete slice of server state. It is validated
 * with Zod whenever it is read back from outside the process, so a corrupted or
 * tampered row fails cleanly instead of reaching the game logic. */

const finiteNumber = z.number().finite();

export const roomSettingsRecordSchema = z.object({
  timeControl: timeControlSchema,
  colourChoice: colourChoiceSchema,
  hostSide: sideSchema,
  mediaDefault: mediaDefaultSchema,
});

export const roomRecordSchema = z.object({
  id: z.string().min(1).max(100),
  inviteCodeHash: z.string().min(1).max(200),
  inviteConsumedAt: finiteNumber.nullable(),
  hostParticipantId: z.string().min(1).max(100),
  status: roomStatusSchema,
  createdAt: finiteNumber,
  expiresAt: finiteNumber,
  settings: roomSettingsRecordSchema,
  locked: z.boolean(),
  version: z.number().int().min(0),
  sequence: z.number().int().min(0),
  currentGameId: z.string().min(1).max(100).nullable(),
  gameIds: z.array(z.string().min(1).max(100)).max(50),
});

export const participantRecordSchema = z.object({
  id: z.string().min(1).max(100),
  roomId: z.string().min(1).max(100),
  displayName: z.string().min(1).max(100),
  role: participantRoleSchema,
  side: sideSchema,
  joinedAt: finiteNumber,
  lastSeenAt: finiteNumber,
  status: participantStatusSchema,
  tokenVersion: z.number().int().min(0),
  ready: z.boolean(),
});

export const clockStateRecordSchema = z.object({
  whiteMs: z.number().int().min(0),
  blackMs: z.number().int().min(0),
  incrementMs: z.number().int().min(0),
  activeSide: sideSchema,
  turnStartedAt: finiteNumber,
  untimed: z.boolean(),
  pendingFirstMove: z.boolean().optional(),
  version: z.number().int().min(0),
});

export const drawOfferRecordSchema = z.object({
  bySide: sideSchema,
  byParticipantId: z.string().min(1).max(100),
  expiresAt: finiteNumber,
});

export const moveRecordSchema = z.object({
  id: z.string().min(1).max(120),
  gameId: z.string().min(1).max(100),
  ply: z.number().int().min(0),
  uci: z.string().min(1).max(16),
  san: z.string().min(1).max(32),
  fenBefore: z.string().min(1).max(200),
  fenAfter: z.string().min(1).max(200),
  movedBy: z.string().min(1).max(100),
  color: sideSchema,
  clientMoveId: z.string().max(120),
  createdAt: finiteNumber,
});

export const gameRecordSchema = z.object({
  id: z.string().min(1).max(100),
  roomId: z.string().min(1).max(100),
  whiteParticipantId: z.string().min(1).max(100),
  blackParticipantId: z.string().min(1).max(100),
  whiteName: z.string().min(1).max(100),
  blackName: z.string().min(1).max(100),
  timeControlLabel: z.string().min(1).max(50),
  status: gameStatusSchema,
  initialFen: z.string().max(200),
  currentFen: z.string().max(200),
  pgn: z.string().max(20_000),
  sideToMove: sideSchema,
  halfmove: z.number().int().min(0),
  fullmove: z.number().int().min(0),
  result: z.string().max(20).nullable(),
  termination: z.string().max(40).nullable(),
  version: z.number().int().min(0),
  ply: z.number().int().min(0),
  clock: clockStateRecordSchema,
  drawOffer: drawOfferRecordSchema.nullable(),
  rematchVotes: z.array(z.string().min(1).max(100)).max(10),
  createdAt: finiteNumber,
  finishedAt: finiteNumber.nullable(),
});

export const roomEventRecordSchema = z.object({
  id: z.string().min(1).max(220),
  roomId: z.string().min(1).max(100),
  sequence: z.number().int().min(0),
  type: z.string().min(1).max(60),
  schemaVersion: z.number().int().min(0),
  payload: z.record(z.string(), z.unknown()),
  createdAt: finiteNumber,
  gameId: z.string().min(1).max(100).optional(),
});

export const reviewSessionRecordSchema = z.object({
  gameId: z.string().min(1).max(100),
  roomId: z.string().min(1).max(100),
  cursorPly: z.number().int().min(0),
  followMode: z.boolean(),
  updatedBy: z.string().max(100),
  updatedAt: finiteNumber,
  version: z.number().int().min(0),
});

export const annotationRecordSchema = z.object({
  id: z.string().min(1).max(120),
  gameId: z.string().min(1).max(100),
  roomId: z.string().min(1).max(100),
  ply: z.number().int().min(0),
  authorParticipantId: z.string().min(1).max(100),
  type: z.enum(['arrow', 'square', 'note']),
  from: z.string().max(10).optional(),
  to: z.string().max(10).optional(),
  square: z.string().max(10).optional(),
  text: z.string().max(1000).optional(),
  createdAt: finiteNumber,
  expiresAt: finiteNumber.nullable(),
});

export const reportRecordSchema = z.object({
  id: z.string().min(1).max(120),
  roomId: z.string().min(1).max(100),
  reporterParticipantId: z.string().min(1).max(100),
  reportedParticipantId: z.string().min(1).max(100),
  category: z.string().min(1).max(60),
  details: z.string().max(2000),
  createdAt: finiteNumber,
  status: z.literal('open'),
});

export const roomDocumentSchema = z.object({
  room: roomRecordSchema,
  participants: z.array(participantRecordSchema).max(20),
  games: z.array(gameRecordSchema).max(50),
  moves: z.array(moveRecordSchema).max(2000),
  events: z.array(roomEventRecordSchema).max(1000),
  reviews: z.array(reviewSessionRecordSchema).max(50),
  annotations: z.array(annotationRecordSchema).max(500),
  reports: z.array(reportRecordSchema).max(200),
});
export type RoomDocumentPayload = z.infer<typeof roomDocumentSchema>;
