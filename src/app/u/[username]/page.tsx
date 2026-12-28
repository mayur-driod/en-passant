import { Suspense } from 'react';
import type { Metadata } from 'next';
import { LibraryView } from '@/features/library/LibraryView';
import { Skeleton } from '@/components/ui/primitives';

export const metadata: Metadata = { title: 'Game library' };

export default async function LibraryPage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  let decoded = username;
  try {
    decoded = decodeURIComponent(username);
  } catch {
    decoded = username;
  }
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-8 sm:px-6">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      }
    >
      <LibraryView username={decoded} />
    </Suspense>
  );
}
