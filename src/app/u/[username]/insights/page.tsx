import type { Metadata } from 'next';
import { InsightsView } from '@/features/insights/InsightsView';

export const metadata: Metadata = { title: 'Insights' };

export default async function InsightsPage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  let decoded = username;
  try {
    decoded = decodeURIComponent(username);
  } catch {
    decoded = username;
  }
  return <InsightsView username={decoded} />;
}
