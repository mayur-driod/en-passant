import type { Metadata } from 'next';
import { ReviewView } from '@/features/review/ReviewView';

export const metadata: Metadata = { title: 'Game review' };

export default async function ReviewPage({ params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  let decoded = gameId;
  try {
    decoded = decodeURIComponent(gameId);
  } catch {
    decoded = gameId;
  }
  return <ReviewView gameId={decoded} />;
}
