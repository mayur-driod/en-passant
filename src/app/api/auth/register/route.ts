import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { AuthStoreError, registerUserSchema } from '@/server/auth/store';
import { getAuthStore } from '@/server/auth/instance';
import { clientKey } from '@/server/multiplayer/http';

const WINDOW_MS = 60_000;
const LIMIT = 20;
const attempts = new Map<string, number[]>();

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(key) ?? []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= LIMIT) {
    attempts.set(key, recent);
    return false;
  }
  recent.push(now);
  attempts.set(key, recent);
  return true;
}

export async function POST(request: Request) {
  if (!checkRateLimit(clientKey(request))) {
    return NextResponse.json(
      { error: { code: 'RATE_LIMITED', message: 'Too many sign-up attempts. Please wait a minute and try again.' } },
      { status: 429 },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'Enter a username, email and password.' } },
      { status: 400 },
    );
  }
  try {
    const input = registerUserSchema.parse(body);
    const user = getAuthStore().registerUser(input);
    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      return NextResponse.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: issue?.message ?? 'Check the details you entered.',
            field: issue?.path[0] ?? null,
          },
        },
        { status: 400 },
      );
    }
    if (error instanceof AuthStoreError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.code === 'EMAIL_TAKEN' || error.code === 'USERNAME_TAKEN' ? 409 : 400 },
      );
    }
    console.error('[auth] registration failed', { error: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Could not create the account. Please try again.' } },
      { status: 500 },
    );
  }
}
