import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { accountLibraryMutationSchema, emptyAccountLibrary } from '@/lib/account/library';
import { getAccountLibraryStore } from '@/server/account/instance';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function unauthorized(): NextResponse {
  return NextResponse.json(
    { error: { code: 'UNAUTHORIZED', message: 'Sign in to access your saved library.' } },
    { status: 401 },
  );
}

export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return unauthorized();
  try {
    const entry = await getAccountLibraryStore().get(userId);
    return NextResponse.json({ library: entry.library, syncedAt: entry.syncedAt });
  } catch (error) {
    console.error('[account-library] read failed', { error: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Could not load your saved library. Please try again.' } },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return unauthorized();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'The request body must be JSON.' } },
      { status: 400 },
    );
  }
  const parsed = accountLibraryMutationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'That library snapshot is not valid.',
        },
      },
      { status: 400 },
    );
  }
  try {
    const entry = await getAccountLibraryStore().merge(userId, parsed.data);
    return NextResponse.json({ library: entry.library, syncedAt: entry.syncedAt });
  } catch (error) {
    console.error('[account-library] save failed', { error: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Could not save your library to your account. Please try again.' } },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return unauthorized();
  const params = new URL(request.url).searchParams;
  const gameId = params.get('gameId');
  const noteId = params.get('noteId');
  const userKey = params.get('userKey');
  const selected = [gameId, noteId, userKey].filter((value): value is string => value !== null && value !== '');
  if (selected.length > 1) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'Delete one library item at a time.' } },
      { status: 400 },
    );
  }
  if (selected.some((value) => value.length > 300)) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'That library identifier is not valid.' } },
      { status: 400 },
    );
  }
  try {
    const store = getAccountLibraryStore();
    if (gameId) {
      const result = await store.removeGame(userId, gameId);
      return NextResponse.json({
        ok: true,
        deleted: result.deleted,
        library: result.entry.library,
        syncedAt: result.entry.syncedAt,
      });
    }
    if (noteId) {
      const result = await store.removeNote(userId, noteId);
      return NextResponse.json({
        ok: true,
        deleted: result.deleted,
        library: result.entry.library,
        syncedAt: result.entry.syncedAt,
      });
    }
    if (userKey) {
      const result = await store.removeUserData(userId, userKey);
      return NextResponse.json({
        ok: true,
        deleted: result.deleted,
        library: result.entry.library,
        syncedAt: result.entry.syncedAt,
      });
    }
    const deleted = await store.delete(userId);
    return NextResponse.json({
      ok: true,
      deleted,
      library: emptyAccountLibrary(),
      syncedAt: 0,
    });
  } catch (error) {
    console.error('[account-library] delete failed', { error: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Could not remove your saved library. Please try again.' } },
      { status: 500 },
    );
  }
}
