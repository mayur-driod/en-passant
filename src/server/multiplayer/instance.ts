import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { postgresEnabled } from '@/server/db/pool';
import { MultiplayerService, type LiveKitConfig } from './service';

let singleton: MultiplayerService | null = null;

function resolveSecret(): string {
  const envSecret = process.env.EP_ROOM_SECRET;
  if (envSecret && envSecret.length >= 16) return envSecret;
  const dataDir = process.env.EP_DATA_DIR || join(process.cwd(), '.data');
  const secretFile = join(dataDir, 'room-secret');
  try {
    if (existsSync(/*turbopackIgnore: true*/ secretFile)) {
      const stored = readFileSync(secretFile, 'utf8').trim();
      if (stored.length >= 32) return stored;
    }
    if (!existsSync(/*turbopackIgnore: true*/ dataDir)) mkdirSync(dataDir, { recursive: true });
    const generated = randomBytes(32).toString('base64url');
    writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    // Ephemeral fallback; tokens will not survive a restart.
    return randomBytes(32).toString('base64url');
  }
}

function resolveLiveKit(): LiveKitConfig | null {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (url && apiKey && apiSecret) return { url, apiKey, apiSecret };
  return null;
}

export function getMultiplayerService(): MultiplayerService {
  if (singleton) return singleton;
  const dataDir = process.env.EP_DATA_DIR || join(process.cwd(), '.data');
  const dataFile = process.env.EP_DATA_FILE || join(dataDir, 'multiplayer.json');
  singleton = new MultiplayerService({
    dataFile: postgresEnabled() ? null : dataFile,
    secret: resolveSecret(),
    livekit: resolveLiveKit(),
  });
  return singleton;
}

/** Test helper: drop the singleton so a fresh data file/config is used. */
export function resetMultiplayerServiceForTests(): void {
  singleton = null;
}

export type { MultiplayerService };
