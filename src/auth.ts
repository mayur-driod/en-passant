import NextAuth from 'next-auth';
import { buildAuthConfig } from '@/server/auth/config';
import { getAuthStore, resolveAuthSecret } from '@/server/auth/instance';

export const { handlers, auth, signIn, signOut } = NextAuth(
  buildAuthConfig({
    store: getAuthStore(),
    secret: resolveAuthSecret(),
  }),
);
