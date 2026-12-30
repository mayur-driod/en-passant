import { postgresEnabled } from '@/server/db/pool';
import { getMultiplayerService } from '@/server/multiplayer/instance';
import { joinRoomSchema } from '@/lib/multiplayer/schema';
import { roomIdForInvitePostgres } from '@/server/multiplayer/postgres-store';
import { createHmac } from 'node:crypto';
import { ServiceError } from '@/server/multiplayer/service';
import { runRoomMutation } from '@/server/multiplayer/database-actions';
import { clientKey, errorResponse, ok, readJson } from '@/server/multiplayer/http';

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (postgresEnabled()) {
      const input = joinRoomSchema.parse(body);
      const inviteHash = createHmac('sha256', 'en-passant-invite-v1').update(input.inviteCode).digest('hex');
      const roomId = await roomIdForInvitePostgres(inviteHash);
      if (!roomId) {
        throw new ServiceError('INVITE_INVALID', 'That invite is invalid or has expired.', 400);
      }
      const result = await runRoomMutation(roomId, (service) =>
        service.joinRoom(body as never, { clientKey: clientKey(request) }),
      );
      return ok(result, 201);
    }
    const result = getMultiplayerService().joinRoom(body as never, { clientKey: clientKey(request) });
    return ok(result, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
