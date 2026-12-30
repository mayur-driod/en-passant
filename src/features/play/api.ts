'use client';

import type { ApiErrorEnvelope, ApiErrorCode } from '@/lib/multiplayer/schema';
import type { RoomSnapshot } from '@/server/multiplayer/service';

export class RoomApiError extends Error {
  code: ApiErrorCode | 'NETWORK_ERROR';
  status: number;
  retryable: boolean;
  requestId: string | null;
  constructor(code: ApiErrorCode | 'NETWORK_ERROR', message: string, status = 0, retryable = false, requestId: string | null = null) {
    super(message);
    this.name = 'RoomApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.requestId = requestId;
  }
}

const TOKEN_PREFIX = 'ep:room:';
const INVITE_PREFIX = 'ep:room-invite:';

function safeGet(storage: Storage | undefined, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function getStoredRoomToken(roomId: string): string | null {
  if (typeof window === 'undefined') return null;
  return (
    safeGet(window.localStorage, `${TOKEN_PREFIX}${roomId}:token`) ??
    safeGet(window.sessionStorage, `${TOKEN_PREFIX}${roomId}:token`)
  );
}

export function storeRoomToken(roomId: string, token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${TOKEN_PREFIX}${roomId}:token`, token);
  } catch {
    try {
      window.sessionStorage.setItem(`${TOKEN_PREFIX}${roomId}:token`, token);
    } catch {
      // Storage unavailable; the in-memory token still works for this tab.
    }
  }
}

export function clearRoomToken(roomId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${TOKEN_PREFIX}${roomId}:token`);
    window.sessionStorage.removeItem(`${TOKEN_PREFIX}${roomId}:token`);
  } catch {
    // ignore
  }
}

export function storeRoomInvite(roomId: string, inviteUrl: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(`${INVITE_PREFIX}${roomId}`, inviteUrl);
  } catch {
    // ignore
  }
}

export function getStoredRoomInvite(roomId: string): string | null {
  if (typeof window === 'undefined') return null;
  return safeGet(window.sessionStorage, `${INVITE_PREFIX}${roomId}`);
}

export async function roomApi<T>(
  path: string,
  options: { method?: string; token?: string | null; body?: unknown } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new RoomApiError('NETWORK_ERROR', 'The network request failed. Check your connection and try again.', 0, true);
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const envelope = data as Partial<ApiErrorEnvelope> | null;
    const err = envelope?.error;
    throw new RoomApiError(
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? 'Something went wrong. Please try again.',
      response.status,
      Boolean(err?.retryable),
      err?.requestId ?? null,
    );
  }
  return data as T;
}

export interface CreatedRoomResponse {
  roomId: string;
  inviteCode: string;
  inviteUrl: string;
  token: string;
  participantId: string;
  expiresAt: number;
  snapshot: RoomSnapshot;
}

export interface JoinedRoomResponse {
  roomId: string;
  participantId: string;
  token: string;
  snapshot: RoomSnapshot;
}

export async function createRoomRequest(input: {
  displayName: string;
  timeControl: string;
  colourChoice: string;
  mediaDefault: string;
}): Promise<CreatedRoomResponse> {
  return roomApi<CreatedRoomResponse>('/api/rooms', { method: 'POST', body: input });
}

export async function joinRoomRequest(inviteCode: string, displayName: string): Promise<JoinedRoomResponse> {
  return roomApi<JoinedRoomResponse>('/api/rooms/join', { method: 'POST', body: { inviteCode, displayName } });
}

export function extractInviteCode(value: string): string {
  const trimmed = value.trim();
  try {
    if (trimmed.includes('://') || trimmed.startsWith('/')) {
      const url = new URL(trimmed, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
      const code = url.searchParams.get('invite');
      if (code) return code.trim();
    }
  } catch {
    // Treat as raw code below.
  }
  return trimmed;
}

export function parseInviteFromLocation(): string {
  if (typeof window === 'undefined') return '';
  try {
    return new URLSearchParams(window.location.search).get('invite')?.trim() ?? '';
  } catch {
    return '';
  }
}
