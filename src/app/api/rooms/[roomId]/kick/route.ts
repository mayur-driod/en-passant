import { getMultiplayerService } from '@/server/multiplayer/instance';
import { bearerToken, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function POST(request: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const { roomId } = await context.params;
    const body = await readJson(request);
    return ok(getMultiplayerService().kickParticipant(roomId, bearerToken(request), body as { participantId: string }));
  } catch (error) {
    return errorResponse(error);
  }
}
