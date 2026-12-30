'use client';

import Link from 'next/link';
import { signIn, signOut, useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { ArrowRight, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { Alert, Badge, Button, Card, Input, Label } from '@/components/ui/primitives';

interface ClientProvider {
  id: string;
  name: string;
  type: string;
}

const ERROR_MESSAGES: Record<string, string> = {
  CredentialsSignin: 'That email/username and password combination did not match an account.',
  OAuthAccountNotLinked:
    'An account with that email already exists. Sign in with the method you used first, then try again.',
  AccessDenied: 'That sign-in attempt was denied.',
  Verification: 'That sign-in link is invalid or has expired. Request a new one.',
  EmailSignin: 'The sign-in email could not be sent. Check the server email settings and try again.',
  Configuration: 'This sign-in method is not configured correctly on the server.',
  Default: 'Sign-in failed. Please try again.',
};

function safeCallbackUrl(value: string | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/';
  return value;
}

function errorCopy(code: string | undefined): string | null {
  if (!code) return null;
  return ERROR_MESSAGES[code] ?? ERROR_MESSAGES.Default;
}

export function LoginView({
  sent,
  error,
  callbackUrl,
}: {
  sent: boolean;
  error?: string;
  callbackUrl?: string;
}) {
  const { data: session, status } = useSession();
  const redirectTo = safeCallbackUrl(callbackUrl);

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [providers, setProviders] = useState<Record<string, ClientProvider> | null>(null);
  const [identifier, setIdentifier] = useState('');
  const [signInPassword, setSignInPassword] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [magicEmail, setMagicEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/providers', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: unknown) => {
        if (!active || !data || typeof data !== 'object') return;
        const entries = Object.entries(data as Record<string, unknown>).filter(
          (entry): entry is [string, ClientProvider] =>
            Boolean(entry[1]) &&
            typeof entry[1] === 'object' &&
            typeof (entry[1] as ClientProvider).id === 'string',
        );
        setProviders(Object.fromEntries(entries));
      })
      .catch(() => {
        if (active) setProviders({});
      });
    return () => {
      active = false;
    };
  }, []);

  const initialError = errorCopy(error);
  const googleEnabled = Boolean(providers?.google);
  const githubEnabled = Boolean(providers?.github);
  const magicLinkEnabled = Boolean(providers?.nodemailer);

  async function handleCredentialsSignIn(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    setNotice(null);
    setBusy('signin');
    try {
      const result = await signIn('credentials', {
        identifier: identifier.trim(),
        password: signInPassword,
        redirect: false,
        redirectTo,
      });
      if (!result || result.error || !result.ok) {
        setFormError(errorCopy(result?.error ?? 'CredentialsSignin') ?? ERROR_MESSAGES.CredentialsSignin);
        setBusy(null);
        return;
      }
      window.location.assign(redirectTo);
    } catch {
      setFormError('Sign-in failed. Please try again.');
      setBusy(null);
    }
  }

  async function handleSignUp(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    setNotice(null);
    setBusy('signup');
    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, email, password: signUpPassword }),
      });
      const data = (await response.json().catch(() => null)) as
        | { user?: { id: string }; error?: { message?: string } }
        | null;
      if (!response.ok) {
        setFormError(data?.error?.message ?? 'Could not create the account. Check the details and try again.');
        setBusy(null);
        return;
      }
      const result = await signIn('credentials', {
        identifier: email.trim(),
        password: signUpPassword,
        redirect: false,
        redirectTo,
      });
      if (!result || result.error || !result.ok) {
        setFormError('Your account was created, but automatic sign-in failed. Sign in with your new details.');
        setMode('signin');
        setIdentifier(email.trim());
        setBusy(null);
        return;
      }
      window.location.assign(redirectTo);
    } catch {
      setFormError('Could not create the account. Please try again.');
      setBusy(null);
    }
  }

  async function handleMagicLink(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    setNotice(null);
    setBusy('magic');
    try {
      await signIn('nodemailer', { email: magicEmail.trim(), redirectTo });
      setBusy(null);
    } catch {
      setFormError('Could not send the sign-in email. Please try again.');
      setBusy(null);
    }
  }

  async function handleOAuth(provider: 'google' | 'github') {
    if (busy) return;
    setFormError(null);
    setBusy(provider);
    try {
      await signIn(provider, { redirectTo });
    } catch {
      setFormError(`Could not start ${provider === 'google' ? 'Google' : 'GitHub'} sign-in.`);
      setBusy(null);
    }
  }

  if (status === 'authenticated' && session?.user) {
    const displayName = session.user.username ?? session.user.name ?? session.user.email ?? 'your account';
    return (
      <div className="mx-auto w-full max-w-lg px-4 py-10 sm:px-6">
        <Card className="p-6">
          <Badge tone="good">Signed in</Badge>
          <h1 className="mt-3 font-display text-2xl font-semibold">You&apos;re signed in as {displayName}</h1>
          <p className="mt-2 text-sm text-muted text-pretty">
            {session.user.email ? `${session.user.email}. ` : ''}Your local games and analysis still live only in this
            browser.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href={redirectTo}>
              <Button variant="primary" data-testid="auth-continue">
                Continue <ArrowRight className="size-4" aria-hidden />
              </Button>
            </Link>
            <Button variant="secondary" onClick={() => void signOut({ redirectTo: '/login' })} data-testid="auth-signout">
              Sign out
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="max-w-xl">
        <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">Account</p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-balance">Sign in to En Passant</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted text-pretty">
          An account is optional. Your game library, analysis and Passbook still live locally in this browser without
          signing in. Sign in to keep a consistent identity across devices when Play Together or future sync features
          need it.
        </p>
      </div>

      {sent ? (
        <Alert tone="good" className="mt-5" title="Check your email">
          We sent a one-time sign-in link. It expires in 15 minutes and can only be used once.
        </Alert>
      ) : null}
      {initialError || formError ? (
        <div data-testid="auth-error">
          <Alert tone="danger" className="mt-5">
            {formError ?? initialError}
          </Alert>
        </div>
      ) : null}
      {notice ? (
        <Alert tone="info" className="mt-5">
          {notice}
        </Alert>
      ) : null}

      <div className="mt-6 grid gap-5">
        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{mode === 'signin' ? 'Sign in with password' : 'Create an account'}</h2>
            <Badge tone="muted">Email / username</Badge>
          </div>

          <div className="mt-4 flex gap-1 rounded-[10px] border border-border bg-surface-2 p-0.5" role="tablist" aria-label="Account action">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signin'}
              data-testid="auth-mode-signin"
              onClick={() => {
                setMode('signin');
                setFormError(null);
              }}
              className={`h-8 flex-1 rounded-lg text-xs font-medium transition-colors ${
                mode === 'signin' ? 'bg-surface text-text ring-1 ring-border-strong' : 'text-muted hover:text-text'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              data-testid="auth-mode-signup"
              onClick={() => {
                setMode('signup');
                setFormError(null);
              }}
              className={`h-8 flex-1 rounded-lg text-xs font-medium transition-colors ${
                mode === 'signup' ? 'bg-surface text-text ring-1 ring-border-strong' : 'text-muted hover:text-text'
              }`}
            >
              Create account
            </button>
          </div>

          {mode === 'signin' ? (
            <form className="mt-4 space-y-4" onSubmit={(event) => void handleCredentialsSignIn(event)}>
              <div>
                <Label htmlFor="auth-identifier">Email or username</Label>
                <Input
                  id="auth-identifier"
                  data-testid="auth-identifier"
                  value={identifier}
                  onChange={(event) => setIdentifier(event.target.value)}
                  autoComplete="username"
                  required
                />
              </div>
              <div>
                <Label htmlFor="auth-signin-password">Password</Label>
                <Input
                  id="auth-signin-password"
                  data-testid="auth-password"
                  type="password"
                  value={signInPassword}
                  onChange={(event) => setSignInPassword(event.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>
              <Button
                type="submit"
                variant="primary"
                loading={busy === 'signin'}
                disabled={!identifier.trim() || !signInPassword || busy !== null}
                data-testid="auth-signin-submit"
              >
                <KeyRound className="size-4" aria-hidden /> Sign in
              </Button>
            </form>
          ) : (
            <form className="mt-4 space-y-4" onSubmit={(event) => void handleSignUp(event)}>
              <div>
                <Label htmlFor="auth-username">Username</Label>
                <Input
                  id="auth-username"
                  data-testid="auth-username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="username"
                  minLength={3}
                  maxLength={24}
                  pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,23}"
                  required
                />
                <p className="mt-1 text-[11px] text-muted">3–24 characters: letters, numbers, underscores or hyphens.</p>
              </div>
              <div>
                <Label htmlFor="auth-email">Email</Label>
                <Input
                  id="auth-email"
                  data-testid="auth-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="email"
                  required
                />
              </div>
              <div>
                <Label htmlFor="auth-signup-password">Password</Label>
                <Input
                  id="auth-signup-password"
                  data-testid="auth-password"
                  type="password"
                  value={signUpPassword}
                  onChange={(event) => setSignUpPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  required
                />
                <p className="mt-1 text-[11px] text-muted">At least 8 characters.</p>
              </div>
              <Button
                type="submit"
                variant="primary"
                loading={busy === 'signup'}
                disabled={!username.trim() || !email.trim() || signUpPassword.length < 8 || busy !== null}
                data-testid="auth-signup-submit"
              >
                Create account <ArrowRight className="size-4" aria-hidden />
              </Button>
            </form>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Other sign-in methods</h2>
            <Badge tone="muted">Optional providers</Badge>
          </div>
          <p className="mt-1 text-xs text-muted text-pretty">
            Each method appears only after its keys are configured on the server. See the authentication setup guide in
            the README.
          </p>

          {googleEnabled || githubEnabled ? (
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {googleEnabled ? (
                <Button
                  variant="secondary"
                  onClick={() => void handleOAuth('google')}
                  loading={busy === 'google'}
                  disabled={busy !== null}
                  data-testid="oauth-google"
                >
                  Continue with Google
                </Button>
              ) : null}
              {githubEnabled ? (
                <Button
                  variant="secondary"
                  onClick={() => void handleOAuth('github')}
                  loading={busy === 'github'}
                  disabled={busy !== null}
                  data-testid="oauth-github"
                >
                  Continue with GitHub
                </Button>
              ) : null}
            </div>
          ) : (
            <p className="mt-3 rounded-lg border border-border bg-surface-2/50 px-3 py-2 text-xs text-muted">
              Google and GitHub sign-in are not configured on this server yet.
            </p>
          )}

          {magicLinkEnabled ? (
            <form className="mt-5 border-t border-border pt-5" onSubmit={(event) => void handleMagicLink(event)}>
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Mail className="size-4 text-accent" aria-hidden /> Email me a magic link
              </h3>
              <p className="mt-1 text-xs text-muted">
                No password needed. We send a one-time link that expires in 15 minutes.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Input
                  type="email"
                  aria-label="Email for magic link"
                  data-testid="magic-email"
                  value={magicEmail}
                  onChange={(event) => setMagicEmail(event.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  required
                />
                <Button
                  type="submit"
                  variant="secondary"
                  loading={busy === 'magic'}
                  disabled={!magicEmail.trim() || busy !== null}
                  data-testid="magic-submit"
                >
                  Send link
                </Button>
              </div>
              {process.env.NODE_ENV !== 'production' ? null : (
                <p className="mt-2 text-[11px] text-muted">Check your inbox and spam folder.</p>
              )}
            </form>
          ) : (
            <p className="mt-3 rounded-lg border border-border bg-surface-2/50 px-3 py-2 text-xs text-muted">
              Magic-link email sign-in is not configured on this server yet.
            </p>
          )}
        </Card>

        <p className="flex items-start gap-2 text-xs text-muted text-pretty">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
          Passwords are hashed with scrypt before storage. Sign-in uses httpOnly session cookies and CSRF protection.
          No analytics are collected. You can keep using the app signed out.
        </p>
      </div>
    </div>
  );
}
