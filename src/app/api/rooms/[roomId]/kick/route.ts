import { runRoomMutation } from '@/server/multiplayer/database-actions';
import { bearerToken, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const body = await readJson(request);
    return ok(await runRoomMutation(roomId, (service) => service.kickParticipant(roomId, bearerToken(request), body as { participantId: string })));
  } catch (error) {
    return errorResponse(error);
  }
}
