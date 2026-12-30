import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { JsonAuthStore } from './store';
import { PostgresAuthStore } from './postgres-store';
import { postgresEnabled } from '@/server/db/pool';

let storeSingleton: JsonAuthStore | PostgresAuthStore | null = null;

function dataDir(): string {
  return process.env.EP_DATA_DIR || join(process.cwd(), '.data');
}

export function resolveAuthDataFile(): string {
  return process.env.EP_AUTH_DATA_FILE || process.env.EP_DATA_FILE || join(dataDir(), 'auth.json');
}

/**
 * Resolve the Auth.js signing secret. Production deployments should set AUTH_SECRET.
 * For local use we persist a random secret under .data/ so sessions survive restarts.
 */
export function resolveAuthSecret(): string {
  const envSecret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (envSecret && envSecret.length >= 16) return envSecret;
  const dir = dataDir();
  const secretFile = join(dir, 'auth-secret');
  try {
    if (existsSync(/*turbopackIgnore: true*/ secretFile)) {
      const stored = readFileSync(secretFile, 'utf8').trim();
      if (stored.length >= 32) return stored;
    }
    if (!existsSync(/*turbopackIgnore: true*/ dir)) mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
    const generated = randomBytes(32).toString('base64url');
    writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
    console.warn('[auth] AUTH_SECRET is not set; generated a local secret at .data/auth-secret.');
    return generated;
  } catch {
    console.warn('[auth] AUTH_SECRET is not set and the local secret file is not writable; using an ephemeral secret.');
    return randomBytes(32).toString('base64url');
  }
}

export function getAuthStore(): JsonAuthStore | PostgresAuthStore {
  if (storeSingleton) return storeSingleton;
  if (postgresEnabled()) storeSingleton = new PostgresAuthStore();
  else storeSingleton = new JsonAuthStore({ dataFile: resolveAuthDataFile() });
  return storeSingleton;
}

/** Test helper: drop the singleton so a fresh data file/config is used. */
export function resetAuthStoreForTests(): void {
  storeSingleton = null;
}
