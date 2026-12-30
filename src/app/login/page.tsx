import type { Metadata } from 'next';
import { LoginView } from '@/features/auth/LoginView';

export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to En Passant with Google, GitHub, a magic link, or email/username and password.',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const read = (key: string): string | undefined => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value;
  };
  return (
    <LoginView
      sent={read('sent') === '1' || (read('type') === 'email' && Boolean(read('provider')))}
      error={read('error')}
      callbackUrl={read('callbackUrl')}
    />
  );
}
