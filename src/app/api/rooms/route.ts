import { postgresEnabled } from '@/server/db/pool';
import { getMultiplayerService } from '@/server/multiplayer/instance';
import { emptyState, sliceRoomDocument } from '@/lib/multiplayer/state';
import { createRoomPostgres } from '@/server/multiplayer/postgres-store';
import { clientKey, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const service = getMultiplayerService();
    if (postgresEnabled()) {
      service.replaceState(emptyState());
    }
    const result = service.createRoom(body as never, { clientKey: clientKey(request) });
    if (postgresEnabled()) {
      const doc = sliceRoomDocument(service.snapshotState(), result.roomId);
      if (doc) await createRoomPostgres(result.roomId, doc);
    }
    return ok(result, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
