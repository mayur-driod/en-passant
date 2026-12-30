'use client';

import { SessionProvider } from 'next-auth/react';
import { AccountSyncBridge } from './account-sync-bridge';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <AccountSyncBridge />
      {children}
    </SessionProvider>
  );
}
