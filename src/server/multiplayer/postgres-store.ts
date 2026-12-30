
import { getDbPool } from '@/server/db/pool';
import { ensureSchema } from '@/server/db/schema';
import { roomDocumentSchema, type RoomDocumentPayload } from '@/lib/multiplayer/schema';
import {
  applyRoomDocument,
  emptyState,
  sliceRoomDocument,
  type PersistedState,
  type RoomDocument,
} from '@/lib/multiplayer/state';

/** Convert a room slice to a validated, serialisable document. */
export function roomDocumentPayload(doc: RoomDocument): RoomDocumentPayload {
  return roomDocumentSchema.parse(doc);
}

/** One room's transactional Postgres boundary. `SELECT … FOR UPDATE` serialises
 * every mutation across serverless instances. Read-only calls use a plain SELECT.
 * The caller supplies a `PersistedState` and mutates it exactly as the existing
 * JSON-backed service did. */
export async function withRoomPostgres<T>(
  roomId: string,
  work: (state: PersistedState) => T,
  options: { mutate: boolean } = { mutate: true },
): Promise<T> {
  const pool = getDbPool();
  await ensureSchema(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (options.mutate) await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [roomId]);
    const result = await client.query(
      'SELECT data FROM multiplayer_rooms WHERE room_id = $1 LIMIT 1',
      [roomId],
    );
    const state = emptyState();
    if (result.rows[0]?.data) {
      const parsed = roomDocumentSchema.parse(result.rows[0].data);
      applyRoomDocument(state, parsed as RoomDocument);
    }

    const before = JSON.stringify(sliceRoomDocument(state, roomId));
    const output = work(state);

    if (options.mutate) {
      const doc = sliceRoomDocument(state, roomId);
      const after = doc ? JSON.stringify(doc) : null;
      if (before !== after) {
        if (doc) {
          roomDocumentPayload(doc);
          await client.query(
            `INSERT INTO multiplayer_rooms (room_id, data, revision, updated_at)
             VALUES ($1, $2, 1, now())
             ON CONFLICT (room_id) DO UPDATE
             SET data = EXCLUDED.data,
                 revision = multiplayer_rooms.revision + 1,
                 updated_at = now()`,
            [roomId, JSON.stringify(doc)],
          );
          for (const game of doc.games) {
            await client.query(
              'INSERT INTO multiplayer_games (game_id, room_id) VALUES ($1, $2) ON CONFLICT (game_id) DO UPDATE SET room_id = EXCLUDED.room_id',
              [game.id, roomId],
            );
          }
        } else {
          await client.query('DELETE FROM multiplayer_rooms WHERE room_id = $1', [roomId]);
          await client.query('DELETE FROM multiplayer_games WHERE room_id = $1', [roomId]);
        }
      }
    }
    await client.query('COMMIT');
    return output;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Resolve a gameId to its room when games are reached through `/api/games/*`. */
export async function roomIdForGamePostgres(gameId: string): Promise<string | null> {
  const pool = getDbPool();
  await ensureSchema(pool);
  const result = await pool.query('SELECT room_id FROM multiplayer_games WHERE game_id = $1 LIMIT 1', [gameId]);
  return (result.rows[0]?.room_id as string | undefined) ?? null;
}

/** Create/insert a room document before returning it to a client. */
export async function roomIdForInvitePostgres(inviteHash: string): Promise<string | null> {
  const pool = getDbPool();
  await ensureSchema(pool);
  const result = await pool.query(
    'SELECT room_id FROM multiplayer_room_invites WHERE invite_hash = $1 LIMIT 1',
    [inviteHash],
  );
  return (result.rows[0]?.room_id as string | undefined) ?? null;
}

export async function createRoomPostgres(roomId: string, doc: RoomDocument): Promise<void> {
  const pool = getDbPool();
  await ensureSchema(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [roomId]);
    await client.query(
      'INSERT INTO multiplayer_rooms (room_id, data, revision, updated_at) VALUES ($1, $2, 1, now()) ON CONFLICT (room_id) DO UPDATE SET data = EXCLUDED.data, revision = multiplayer_rooms.revision + 1, updated_at = now()',
      [roomId, JSON.stringify(roomDocumentPayload(doc))],
    );
    await client.query(
      'INSERT INTO multiplayer_room_invites (invite_hash, room_id) VALUES ($1, $2) ON CONFLICT (invite_hash) DO UPDATE SET room_id = EXCLUDED.room_id',
      [doc.room.inviteCodeHash, roomId],
    );
    for (const game of doc.games) {
      await client.query('INSERT INTO multiplayer_games (game_id, room_id) VALUES ($1, $2) ON CONFLICT (game_id) DO UPDATE SET room_id = EXCLUDED.room_id', [game.id, roomId]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Execute a mutation with a service-owned state. The callback must return the
 * exact result, while this wrapper replaces the room document from
 * `service.snapshotState()` after the callback returns. */
export async function runServicePostgresAction<T>(
  roomId: string,
  work: (
    service: import('./service').MultiplayerService,
  ) => T,
): Promise<T> {
  const pool = getDbPool();
  await ensureSchema(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [roomId]);
    const result = await client.query('SELECT data FROM multiplayer_rooms WHERE room_id = $1 LIMIT 1', [roomId]);
    const state = emptyState();
    if (result.rows[0]?.data) applyRoomDocument(state, roomDocumentSchema.parse(result.rows[0].data) as RoomDocument);

    const service = (await import('./instance')).getMultiplayerService();
    service.replaceState(state);
    const output = work(service);
    const after = service.snapshotState();
    const doc = sliceRoomDocument(after, roomId);
    if (doc) {
      roomDocumentPayload(doc);
      await client.query(
        `INSERT INTO multiplayer_rooms (room_id, data, revision, updated_at)
         VALUES ($1, $2, 1, now())
         ON CONFLICT (room_id) DO UPDATE
         SET data = EXCLUDED.data,
             revision = multiplayer_rooms.revision + 1,
             updated_at = now()`,
        [roomId, JSON.stringify(doc)],
      );
      for (const game of doc.games) {
        await client.query(
          'INSERT INTO multiplayer_games (game_id, room_id) VALUES ($1, $2) ON CONFLICT (game_id) DO UPDATE SET room_id = EXCLUDED.room_id',
          [game.id, roomId],
        );
      }
    } else {
      await client.query('DELETE FROM multiplayer_rooms WHERE room_id = $1', [roomId]);
      await client.query('DELETE FROM multiplayer_games WHERE room_id = $1', [roomId]);
    }
    await client.query('COMMIT');
    return output;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function runServicePostgresRead<T>(
  roomId: string,
  work: (service: import('./service').MultiplayerService) => T,
): Promise<T> {
  const pool = getDbPool();
  await ensureSchema(pool);
  const result = await pool.query('SELECT data FROM multiplayer_rooms WHERE room_id = $1 LIMIT 1', [roomId]);
  const state = emptyState();
  if (result.rows[0]?.data) applyRoomDocument(state, roomDocumentSchema.parse(result.rows[0].data) as RoomDocument);
  const service = (await import('./instance')).getMultiplayerService();
  service.replaceState(state);
  return work(service);
}

