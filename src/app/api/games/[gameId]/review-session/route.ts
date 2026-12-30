import { runRoomMutation, runRoomRead } from '@/server/multiplayer/database-actions';
import { roomIdForGamePostgres } from '@/server/multiplayer/postgres-store';
import { postgresEnabled } from '@/server/db/pool';
import { getMultiplayerService } from '@/server/multiplayer/instance';
import { ServiceError } from '@/server/multiplayer/service';
import { bearerToken, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function GET(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    if (!postgresEnabled()) return ok(getMultiplayerService().getReviewSession(gameId, bearerToken(request)));
    const roomId = await roomIdForGamePostgres(gameId);
    if (!roomId) throw new ServiceError('NOT_FOUND', 'That review is no longer available.', 404);
    return ok(await runRoomRead(roomId, (service) => service.getReviewSession(gameId, bearerToken(request))));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    if (!postgresEnabled()) return ok(getMultiplayerService().createReviewSession(gameId, bearerToken(request)), 201);
    const roomId = await roomIdForGamePostgres(gameId);
    if (!roomId) throw new ServiceError('NOT_FOUND', 'That review is no longer available.', 404);
    return ok(await runRoomMutation(roomId, (service) => service.createReviewSession(gameId, bearerToken(request))), 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    const body = await readJson(request);
    if (!postgresEnabled()) return ok(getMultiplayerService().updateReviewCursor(gameId, bearerToken(request), body as { ply: number; followMode: boolean }));
    const roomId = await roomIdForGamePostgres(gameId);
    if (!roomId) throw new ServiceError('NOT_FOUND', 'That review is no longer available.', 404);
    return ok(await runRoomMutation(roomId, (service) => service.updateReviewCursor(gameId, bearerToken(request), body as { ply: number; followMode: boolean })));
  } catch (error) {
    return errorResponse(error);
  }
}
