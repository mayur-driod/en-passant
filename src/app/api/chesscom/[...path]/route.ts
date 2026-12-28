import { NextResponse } from 'next/server';
import { APP_CONFIG, CHESSCOM } from '@/lib/config';
import { allowedChesscomPath } from '@/lib/chesscom/proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function userAgent(): string {
  const contact = (process.env.CHESSCOM_CONTACT ?? '').trim();
  const contactPart = contact.length > 0 ? contact : 'no contact configured; see .env.example';
  return `EnPassant/${APP_CONFIG.version} (${contactPart.replace(/[\r\n]/g, ' ')})`;
}

function jsonError(status: number, error: string, headers?: HeadersInit): NextResponse {
  return NextResponse.json({ error }, { status, headers });
}

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }): Promise<NextResponse> {
  const { path } = await context.params;
  const allowed = allowedChesscomPath(path);
  if (!allowed) {
    return jsonError(404, 'notFound');
  }

  const upstreamUrl = `${CHESSCOM.baseUrl}/${allowed.segments.join('/')}`;
  const forward: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': userAgent(),
  };
  const ifNoneMatch = request.headers.get('if-none-match');
  const ifModifiedSince = request.headers.get('if-modified-since');
  if (ifNoneMatch) forward['If-None-Match'] = ifNoneMatch;
  if (ifModifiedSince) forward['If-Modified-Since'] = ifModifiedSince;

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      headers: forward,
      cache: 'no-store',
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return jsonError(timedOut ? 504 : 502, timedOut ? 'timeout' : 'upstreamUnreachable');
  }

  const passthrough = new Headers();
  for (const name of ['etag', 'last-modified', 'retry-after']) {
    const value = upstream.headers.get(name);
    if (value) passthrough.set(name, value);
  }
  passthrough.set('Cache-Control', 'no-store');

  if (upstream.status === 304) {
    return new NextResponse(null, { status: 304, headers: passthrough });
  }
  if (upstream.status === 404) {
    return jsonError(404, 'notFound', passthrough);
  }
  if (upstream.status === 429) {
    return jsonError(429, 'rateLimited', passthrough);
  }
  if (!upstream.ok) {
    return jsonError(502, 'upstreamError', passthrough);
  }

  let body: unknown;
  try {
    body = await upstream.json();
  } catch {
    return jsonError(502, 'badUpstreamResponse', passthrough);
  }
  return NextResponse.json(body, { status: 200, headers: passthrough });
}
