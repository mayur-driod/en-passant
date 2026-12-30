import type { Metadata } from 'next';
import { AccountLibraryView } from '@/features/account/AccountLibraryView';

export const metadata: Metadata = {
  title: 'Your saved games',
  description: 'Review games saved in this browser or synced to your En Passant account.',
};

export default function AccountPage() {
  return <AccountLibraryView />;
}
