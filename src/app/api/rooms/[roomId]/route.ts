import { runRoomRead } from '@/server/multiplayer/database-actions';
import { bearerToken, errorResponse, ok, queryAfter } from '@/server/multiplayer/http';

export async function GET(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const snapshot = await runRoomRead(roomId, (service) =>
      service.getSnapshot(roomId, bearerToken(request), {
        after: queryAfter(request),
      }),
    );
    return ok(snapshot, 200);
  } catch (error) {
    return errorResponse(error);
  }
}
