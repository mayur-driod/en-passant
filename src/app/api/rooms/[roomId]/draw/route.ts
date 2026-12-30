import { runRoomMutation } from '@/server/multiplayer/database-actions';
import { bearerToken, errorResponse, ok } from '@/server/multiplayer/http';

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    return ok(await runRoomMutation(roomId, (service) => service.offerDraw(roomId, bearerToken(request))));
  } catch (error) {
    return errorResponse(error);
  }
}
