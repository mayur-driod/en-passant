import { getMultiplayerService } from '@/server/multiplayer/instance';
import { bearerToken, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function GET(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    return ok(getMultiplayerService().getReviewSession(gameId, bearerToken(request)));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    return ok(getMultiplayerService().createReviewSession(gameId, bearerToken(request)), 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ gameId: string }> }) {
  try {
    const { gameId } = await context.params;
    const body = await readJson(request);
    return ok(getMultiplayerService().updateReviewCursor(gameId, bearerToken(request), body as { ply: number; followMode: boolean }));
  } catch (error) {
    return errorResponse(error);
  }
}
