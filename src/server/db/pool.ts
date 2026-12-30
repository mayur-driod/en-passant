import { Pool } from 'pg';

/**
 * Shared PostgreSQL access for durable production storage (Vercel Postgres /
 * Neon, or any Postgres). Selected purely by the presence of DATABASE_URL:
 * without it the app keeps using the local JSON file stores under .data/.
 */

export function resolveDatabaseUrl(): string | null {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || null;
  if (!url || !/^postgres(ql)?:\/\//.test(url)) return null;
  return url;
}

export function postgresEnabled(): boolean {
  return resolveDatabaseUrl() !== null;
}

function sslOptionsFor(url: string): boolean | { rejectUnauthorized: boolean } | undefined {
  // node-postgres honours sslmode=require in the URL itself.
  if (/sslmode=(require|verify-ca|verify-full)/.test(url)) return undefined;
  try {
    const host = new URL(url).hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  } catch {
    return undefined;
  }
  // Managed Postgres hosts (Neon, Supabase, RDS) require TLS.
  return { rejectUnauthorized: false };
}

let sharedPool: Pool | null = null;

/** The process-wide pool. Each serverless instance gets its own small pool; the
 * provider's connection pooler (PgBouncer, transaction mode) multiplexes it. */
export function getDbPool(): Pool {
  const url = resolveDatabaseUrl();
  if (!url) throw new Error('DATABASE_URL (or POSTGRES_URL) is not configured.');
  if (!sharedPool) {
    sharedPool = new Pool({
      connectionString: url,
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ssl: sslOptionsFor(url),
    });
    sharedPool.on('error', (error) => {
      // Idle client errors (e.g. restarted server) must not crash the process;
      // the pool replaces broken clients on the next query.
      console.error('[db] idle client error', { error: error.message });
    });
  }
  return sharedPool;
}

/** Test helper: drop the shared pool so a new connection string is honoured. */
export function resetDbPoolForTests(): void {
  sharedPool = null;
}
