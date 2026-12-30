import type { Pool } from 'pg';

/**
 * Idempotent schema for the durable stores. Applied lazily on first use under a
 * PostgreSQL advisory lock so concurrent server instances cannot race.
 */

const STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS auth_users (
     id text PRIMARY KEY,
     email text NOT NULL,
     username text,
     data jsonb NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS auth_users_email_key ON auth_users (email)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS auth_users_username_key ON auth_users (username) WHERE username IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS auth_accounts (
     key text PRIMARY KEY,
     user_id text NOT NULL,
     data jsonb NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS auth_verification_tokens (
     identifier text NOT NULL,
     token_hash text NOT NULL,
     expires_at bigint NOT NULL,
     PRIMARY KEY (identifier, token_hash)
   )`,
  `CREATE TABLE IF NOT EXISTS account_libraries (
     user_id text PRIMARY KEY,
     data jsonb NOT NULL,
     synced_at bigint NOT NULL DEFAULT 0,
     updated_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS multiplayer_rooms (
     room_id text PRIMARY KEY,
     data jsonb NOT NULL,
     revision bigint NOT NULL DEFAULT 1,
     updated_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS multiplayer_room_invites (
     invite_hash text PRIMARY KEY,
     room_id text NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS multiplayer_games (
     game_id text PRIMARY KEY,
     room_id text NOT NULL
   )`,
];

const ensureCache = new WeakMap<Pool, Promise<void>>();

export function ensureSchema(pool: Pool): Promise<void> {
  const cached = ensureCache.get(pool);
  if (cached) return cached;
  const created = runEnsureSchema(pool).catch((error: unknown) => {
    ensureCache.delete(pool);
    throw error;
  });
  ensureCache.set(pool, created);
  return created;
}

async function runEnsureSchema(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialise concurrent first-boot migrations across server instances.
    await client.query('SELECT pg_advisory_xact_lock(723913001)');
    for (const statement of STATEMENTS) {
      await client.query(statement);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
