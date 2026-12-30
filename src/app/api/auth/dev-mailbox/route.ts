import { NextResponse } from 'next/server';
import { clearDevMailbox, isDevMailboxEnabled, listDevMailbox } from '@/server/auth/mail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isDevMailboxEnabled()) {
    return NextResponse.json({ error: 'Not available.' }, { status: 404 });
  }
  const url = new URL(request.url);
  const email = url.searchParams.get('email') ?? undefined;
  return NextResponse.json({
    enabled: true,
    messages: listDevMailbox({ email }),
  });
}

export async function DELETE() {
  if (!isDevMailboxEnabled()) {
    return NextResponse.json({ error: 'Not available.' }, { status: 404 });
  }
  clearDevMailbox();
  return NextResponse.json({ ok: true });
}
