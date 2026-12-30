import { runRoomMutation } from '@/server/multiplayer/database-actions';
import { bearerToken, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const body = await readJson(request);
    const result = await runRoomMutation(roomId, (service) =>
      service.submitMove(roomId, bearerToken(request), body as never),
    );
    return ok(result);
  } catch (error) {
    return errorResponse(error);
  }
}
