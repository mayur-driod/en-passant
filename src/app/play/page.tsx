import type { Metadata } from 'next';
import { PlayLanding } from '@/features/play/PlayLanding';

export const metadata: Metadata = {
  title: 'Play Together — En Passant',
  description: 'Create a private two-player chess room, share a one-time invite, and review the game together.',
};

export default function PlayPage() {
  return <PlayLanding />;
}
