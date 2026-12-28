'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, LineChart } from 'lucide-react';
import { Pip } from '@/components/pip/Pip';
import { Button, Card } from '@/components/ui/primitives';
import { useUserStore } from '@/store/user';

export default function InsightsRedirectPage() {
  const router = useRouter();
  const username = useUserStore((state) => state.username);
  const hydrated = useUserStore((state) => state.hydrated);
  const hydrate = useUserStore((state) => state.hydrate);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (hydrated && username) router.replace(`/u/${encodeURIComponent(username)}/insights`);
  }, [hydrated, username, router]);

  if (hydrated && username) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16 text-center">
        <p className="text-sm text-muted">Opening insights for @{username}…</p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-16">
      <Card className="flex flex-col items-center p-7 text-center">
        <Pip state="thinking" className="h-24! w-24!" />
        <h1 className="mt-4 text-2xl font-semibold">Insights need a player</h1>
        <p className="mt-2 max-w-md text-sm text-muted text-pretty">
          <LineChart className="mr-1 inline size-4 text-accent" aria-hidden />
          Enter your Chess.com username first, then review a few games. Insights will summarise your habits, openings and
          clock use from the games saved in this browser.
        </p>
        <Link href="/" className="mt-5">
          <Button variant="primary">
            Enter a username
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        </Link>
      </Card>
    </div>
  );
}
