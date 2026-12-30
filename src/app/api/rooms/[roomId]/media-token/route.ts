import { runRoomRead } from '@/server/multiplayer/database-actions';
import { bearerToken, errorResponse, ok } from '@/server/multiplayer/http';

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const result = await runRoomRead(roomId, async (service) =>
      await service.mediaToken(roomId, bearerToken(request)),
    );
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
