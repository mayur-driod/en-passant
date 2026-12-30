import { getMultiplayerService } from '@/server/multiplayer/instance';
import { bearerToken, errorResponse, ok, queryAfter } from '@/server/multiplayer/http';

export async function GET(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const snapshot = getMultiplayerService().getSnapshot(roomId, bearerToken(request), {
      after: queryAfter(request),
    });
    return ok(snapshot, 200);
  } catch (error) {
    return errorResponse(error);
  }
}
