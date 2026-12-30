import { getMultiplayerService } from '@/server/multiplayer/instance';
import { ServiceError } from '@/server/multiplayer/service';
import { bearerToken, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function POST(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    const body = await readJson(request);
    return ok(getMultiplayerService().createAnnotation(gameId, bearerToken(request), body as never), 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    const id = new URL(request.url).searchParams.get('id');
    if (!id) throw new ServiceError('VALIDATION_ERROR', 'An annotation id is required.', 400);
    return ok(getMultiplayerService().deleteAnnotation(gameId, id, bearerToken(request)));
  } catch (error) {
    return errorResponse(error);
  }
}
