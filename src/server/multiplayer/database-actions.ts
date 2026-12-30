import { postgresEnabled } from '@/server/db/pool';

import { getMultiplayerService } from './instance';
import { runServicePostgresAction, runServicePostgresRead } from './postgres-store';

/** Execute a room mutation through the existing service while persistence is
 * JSON-backed (default) or a locked Postgres room document (production). */
export async function runRoomMutation<T>(
  roomId: string,
  work: (service: ReturnType<typeof getMultiplayerService>) => T,
): Promise<T> {
  if (!postgresEnabled()) return work(getMultiplayerService());

  return runServicePostgresAction(roomId, work);
}

/** Execute a room read against JSON or a read-only Postgres snapshot. */
export async function runRoomRead<T>(
  roomId: string,
  work: (service: ReturnType<typeof getMultiplayerService>) => T,
): Promise<T> {
  if (!postgresEnabled()) return work(getMultiplayerService());
  return runServicePostgresRead(roomId, work);
}

