import { getMultiplayerService } from '@/server/multiplayer/instance';
import { clientKey, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const result = getMultiplayerService().createRoom(body as never, { clientKey: clientKey(request) });
    return ok(result, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
