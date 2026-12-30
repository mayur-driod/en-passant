import { getMultiplayerService } from '@/server/multiplayer/instance';
import { bearerToken, errorResponse, ok } from '@/server/multiplayer/http';

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    return ok(await getMultiplayerService().mediaToken(roomId, bearerToken(request)));
  } catch (error) {
    return errorResponse(error);
  }
}
