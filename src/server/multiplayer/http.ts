import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import type { ApiErrorEnvelope } from '@/lib/multiplayer/schema';
import { ServiceError } from './service';

export function requestId(): string {
  return randomUUID();
}

export function errorResponse(error: unknown, id = requestId()): NextResponse<ApiErrorEnvelope> {
  if (error instanceof ServiceError) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          requestId: id,
          retryable: error.retryable,
        },
      },
      { status: error.status },
    );
  }
  if (error instanceof ZodError) {
    const first = error.issues[0];
    return NextResponse.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: first?.message ?? 'The request was not valid.',
          requestId: id,
          retryable: false,
        },
      },
      { status: 400 },
    );
  }
  console.error('[multiplayer] request failed', { requestId: id, error: error instanceof Error ? error.message : 'unknown' });
  return NextResponse.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong. Please try again.',
        requestId: id,
        retryable: true,
      },
    },
    { status: 500 },
  );
}

export function ok<T>(data: T, status = 200): NextResponse<T> {
  return NextResponse.json(data, { status });
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function clientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() || 'unknown';
  return request.headers.get('x-real-ip') || 'local';
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    const text = await request.text();
    if (!text) return {};
    return JSON.parse(text) as unknown;
  } catch {
    throw new ServiceError('VALIDATION_ERROR', 'The request body must be JSON.', 400);
  }
}

export function queryAfter(request: Request): number | undefined {
  const raw = new URL(request.url).searchParams.get('after');
  if (raw === null) return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new ServiceError('VALIDATION_ERROR', 'The after parameter must be a non-negative integer.', 400);
  }
  return parsed;
}
