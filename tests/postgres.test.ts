import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { PostgresAuthStore } from '@/server/auth/postgres-store';
import { PostgresAccountLibraryStore } from '@/server/account/postgres-store';
import { resetDbPoolForTests, getDbPool } from '@/server/db/pool';
import { ensureSchema } from '@/server/db/schema';
import { emptyAccountLibrary } from '@/lib/account/library';

let db: PGlite;
let server: PGLiteSocketServer;
let port = 5432;

beforeAll(async () => {
  db = await PGlite.create();
  server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 20 });
  await server.start();
  const connection = server.getServerConn();
  port = Number(connection.split(':').pop());
  process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`;
  resetDbPoolForTests();
  await ensureSchema(getDbPool());
});

afterAll(async () => {
  await server.stop();
  await db.close();
  delete process.env.DATABASE_URL;
  resetDbPoolForTests();
});

describe('Postgres durable stores (PGlite)', () => {
  it('creates and verifies one password account and exposes it to the NextAuth adapter', async () => {
    const store = new PostgresAuthStore({ now: () => 1_700_000_000_000 });
    const user = await store.registerUser({
      username: 'pg_user',
      email: 'pg@example.com',
      password: 'Password123!',
    });
    expect(user.username).toBe('pg_user');
    expect(await store.verifyCredentials({ identifier: 'pg@example.com', password: 'Password123!' })).toMatchObject({ id: user.id });
    expect(await store.verifyCredentials({ identifier: 'PG_USER', password: 'wrong-password' })).toBeNull();

    await expect(
      store.registerUser({ username: 'other', email: 'PG@example.com', password: 'Password123!' }),
    ).rejects.toMatchObject({ code: 'EMAIL_TAKEN' });

    const adapter = store.adapter;
    expect(await adapter.getUserByEmail!('pg@example.com')).toMatchObject({ email: 'pg@example.com' });
  });

  it('unions account libraries per user and persists deletions', async () => {
    const store = new PostgresAccountLibraryStore({ now: () => 1_700_000_000_100 });
    const first = await store.merge('user-1', {
      library: {
        ...emptyAccountLibrary(),
        games: [{
          id: 'g1',
          pgn: '1. e4 e5 *',
          white: { name: 'Alice' },
          black: { name: 'Bob' },
          userColor: 'w',
          result: 'win',
          timeClass: 'rapid',
          timeControl: '600',
          endTime: 100,
          userKey: 'alice',
          opening: 'Open game',
          source: 'pgn',
        }],
      },
    });
    expect(first.library.games).toHaveLength(1);

    const second = await store.merge('user-1', { library: emptyAccountLibrary() });
    expect(second.library.games).toHaveLength(1);

    const removed = await store.removeGame('user-1', 'g1');
    expect(removed.deleted).toBe(true);
    expect(removed.entry.library.games).toHaveLength(0);
    expect((await store.get('user-1')).library.games).toHaveLength(0);

    expect(await store.delete('user-1')).toBe(true);
    expect(await store.delete('user-1')).toBe(false);
  });

  it('isolates account libraries between users', async () => {
    const store = new PostgresAccountLibraryStore();
    await store.merge('alice', { library: emptyAccountLibrary() });
    await store.merge('bob', { library: emptyAccountLibrary() });
    expect((await store.get('alice')).library.games).toEqual([]);
    expect((await store.get('bob')).library.games).toEqual([]);
  });
});
