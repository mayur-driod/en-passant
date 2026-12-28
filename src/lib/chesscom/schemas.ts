import { z } from 'zod';

export const usernameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,30}$/, 'Use 1–30 letters, numbers, hyphens or underscores.');

export const profileSchema = z.looseObject({
  username: z.string().min(1),
  player_id: z.number().optional(),
  name: z.string().optional(),
  avatar: z.string().optional(),
  url: z.string().optional(),
  title: z.string().optional(),
  status: z.string().optional(),
  followers: z.number().optional(),
  country: z.string().optional(),
  location: z.string().optional(),
  joined: z.number().optional(),
});

const ratingSchema = z.looseObject({
  rating: z.number().optional(),
  last: z
    .looseObject({
      rating: z.number().optional(),
    })
    .optional(),
});

export const statsSchema = z.looseObject({
  chess_bullet: ratingSchema.optional(),
  chess_blitz: ratingSchema.optional(),
  chess_rapid: ratingSchema.optional(),
  chess_daily: ratingSchema.optional(),
});

export const archivesSchema = z.looseObject({
  archives: z.array(z.string()).default([]),
});

export const rawGameSchema = z.looseObject({
  url: z.string().min(1),
  pgn: z.string().optional(),
  time_control: z.string().default(''),
  end_time: z.number(),
  rated: z.boolean().optional(),
  time_class: z.string().optional(),
  rules: z.string().optional(),
  eco: z.string().optional(),
  white: z.looseObject({
    username: z.string().default(''),
    rating: z.number().optional(),
    result: z.string().default(''),
  }),
  black: z.looseObject({
    username: z.string().default(''),
    rating: z.number().optional(),
    result: z.string().default(''),
  }),
});

export const monthSchema = z.looseObject({
  games: z.array(rawGameSchema).default([]),
});

export type RawProfile = z.infer<typeof profileSchema>;
export type RawStats = z.infer<typeof statsSchema>;
export type RawGame = z.infer<typeof rawGameSchema>;
export type RawMonth = z.infer<typeof monthSchema>;

export type PlayerRatings = {
  bullet?: number;
  blitz?: number;
  rapid?: number;
  daily?: number;
};

export function ratingsFromStats(stats: RawStats | null | undefined): PlayerRatings {
  if (!stats) return {};
  const pick = (entry: { rating?: number; last?: { rating?: number } } | undefined) =>
    entry?.last?.rating ?? entry?.rating;
  const ratings: PlayerRatings = {};
  const bullet = pick(stats.chess_bullet);
  const blitz = pick(stats.chess_blitz);
  const rapid = pick(stats.chess_rapid);
  const daily = pick(stats.chess_daily);
  if (bullet !== undefined) ratings.bullet = bullet;
  if (blitz !== undefined) ratings.blitz = blitz;
  if (rapid !== undefined) ratings.rapid = rapid;
  if (daily !== undefined) ratings.daily = daily;
  return ratings;
}

/** Validate an unknown payload with a readable error for the UI. */
export function parseOrThrow<T>(schema: z.ZodType<T>, data: unknown, label: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new Error(`Chess.com returned an unexpected ${label} response.`);
  }
  return parsed.data;
}
