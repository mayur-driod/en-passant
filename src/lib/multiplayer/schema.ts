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
