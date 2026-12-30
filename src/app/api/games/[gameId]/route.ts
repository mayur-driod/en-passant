import { getMultiplayerService } from '@/server/multiplayer/instance';
import { bearerToken, errorResponse, ok } from '@/server/multiplayer/http';

export async function GET(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    return ok(getMultiplayerService().getGame(gameId, bearerToken(request)));
  } catch (error) {
    return errorResponse(error);
  }
}
