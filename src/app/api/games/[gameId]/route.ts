import { runRoomRead } from '@/server/multiplayer/database-actions';
import { roomIdForGamePostgres } from '@/server/multiplayer/postgres-store';
import { postgresEnabled } from '@/server/db/pool';
import { getMultiplayerService } from '@/server/multiplayer/instance';
import { ServiceError } from '@/server/multiplayer/service';
import { bearerToken, errorResponse, ok } from '@/server/multiplayer/http';

export async function GET(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    if (postgresEnabled()) {
      const roomId = await roomIdForGamePostgres(gameId);
      if (!roomId) throw new ServiceError('NOT_FOUND', 'That game is no longer available.', 404);
      const data = await runRoomRead(roomId, (service) => service.getGame(gameId, bearerToken(request)));
      return ok(data);
    }
    return ok(getMultiplayerService().getGame(gameId, bearerToken(request)));
  } catch (error) {
    return errorResponse(error);
  }
}
