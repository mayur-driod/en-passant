import { runRoomMutation } from '@/server/multiplayer/database-actions';
import { roomIdForGamePostgres } from '@/server/multiplayer/postgres-store';
import { postgresEnabled } from '@/server/db/pool';
import { getMultiplayerService } from '@/server/multiplayer/instance';
import { ServiceError } from '@/server/multiplayer/service';
import { bearerToken, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function POST(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    const body = await readJson(request);
    if (!postgresEnabled()) return ok(getMultiplayerService().createAnnotation(gameId, bearerToken(request), body as never), 201);
    const roomId = await roomIdForGamePostgres(gameId);
    if (!roomId) throw new ServiceError('NOT_FOUND', 'That game is no longer available.', 404);
    return ok(await runRoomMutation(roomId, (service) => service.createAnnotation(gameId, bearerToken(request), body as never)), 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    const id = new URL(request.url).searchParams.get('id');
    if (!id) throw new ServiceError('VALIDATION_ERROR', 'An annotation id is required.', 400);
    if (!postgresEnabled()) return ok(getMultiplayerService().deleteAnnotation(gameId, id, bearerToken(request)));
    const roomId = await roomIdForGamePostgres(gameId);
    if (!roomId) throw new ServiceError('NOT_FOUND', 'That game is no longer available.', 404);
    return ok(await runRoomMutation(roomId, (service) => service.deleteAnnotation(gameId, id, bearerToken(request))));
  } catch (error) {
    return errorResponse(error);
  }
}
