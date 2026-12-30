'use client';

import Link from 'next/link';
import { signIn, signOut, useSession } from 'next-auth/react';
import { useEffect, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import { Button, Input, Label } from '@/components/ui/primitives';
import { cn } from '@/components/ui/cn';
import { AuthShowcase } from './AuthShowcase';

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

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09A6.6 6.6 0 0 1 5.49 12c0-.73.13-1.43.35-2.09V7.07H2.18A10.96 10.96 0 0 0 1 12c0 1.78.43 3.45 1.18 4.93l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
      />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="currentColor" aria-hidden>
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12Z" />
    </svg>
  );
}

function PasswordToggle({
  visible,
  onToggle,
  testId,
}: {
  visible: boolean;
  onToggle: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={visible ? 'Hide password' : 'Show password'}
      aria-pressed={visible}
      data-testid={testId}
      className="absolute top-1/2 right-2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-3 hover:text-text"
    >
      {visible ? <EyeOff className="size-[17px]" aria-hidden /> : <Eye className="size-[17px]" aria-hidden />}
    </button>
  );
}

function FieldInput({
  icon: Icon,
  trailing,
  className,
  ...props
}: ComponentProps<typeof Input> & {
  icon: typeof Mail;
  trailing?: ReactNode;
}) {
  return (
    <div className="relative">
      <Icon
        className="pointer-events-none absolute top-1/2 left-3.5 size-[17px] -translate-y-1/2 text-muted/80"
        aria-hidden
      />
      <Input
        {...props}
        className={cn(
          'h-12 rounded-xl border-border/80 bg-surface-2/55 pl-11 text-[15px] shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)] transition-all duration-200 placeholder:text-muted/55 hover:border-border-strong hover:bg-surface-2/80 focus:border-accent focus:bg-surface focus:ring-4 focus:ring-accent/15',
          trailing ? 'pr-11' : '',
          className,
        )}
      />
      {trailing}
    </div>
  );
}

function InlineAlert({
  tone,
  title,
  children,
  testId,
}: {
  tone: 'danger' | 'good';
  title?: string;
  children: ReactNode;
  testId?: string;
}) {
  const danger = tone === 'danger';
  return (
    <div
      role={danger ? 'alert' : 'status'}
      data-testid={testId}
      className={cn(
        'animate-rise mt-5 flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm',
        danger ? 'border-danger/30 bg-danger-soft' : 'border-good/30 bg-good-soft',
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg',
          danger ? 'bg-danger/15 text-danger' : 'bg-good/15 text-good',
        )}
      >
        {danger ? <XCircle className="size-4" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
      </span>
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold text-text">{title}</p> : null}
        <div className={cn('text-[13px] leading-relaxed text-text/80', title && 'mt-0.5')}>{children}</div>
      </div>
    </div>
  );
}

function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate overflow-hidden">
      <div aria-hidden className="auth-ambient pointer-events-none absolute inset-0 -z-10" />
      <div
        aria-hidden
        className="dot-grid pointer-events-none absolute inset-0 -z-10 opacity-30 [mask-image:linear-gradient(to_bottom,black,transparent_70%)]"
      />
      <div className="relative mx-auto flex w-full max-w-6xl items-center justify-center px-4 py-8 sm:px-6 sm:py-10 lg:py-14">
        <div className="auth-card grid w-full overflow-hidden rounded-[28px] border border-border/80 bg-surface/85 backdrop-blur-xl lg:grid-cols-[0.94fr_1.06fr]">
          <AuthShowcase />
          <div className="relative flex flex-col justify-center p-6 sm:p-9 lg:p-10 xl:p-12">{children}</div>
        </div>
      </div>
    </div>
  );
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
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);
  const [magicEmail, setMagicEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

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
  const hasOAuth = googleEnabled || githubEnabled;

  async function handleCredentialsSignIn(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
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

  async function handleSignUp(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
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

  async function handleMagicLink(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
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
      <AuthShell>
        <div className="animate-rise">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-good/30 bg-good-soft px-2.5 py-1 text-[11px] font-semibold tracking-wide text-good uppercase">
            <CheckCircle2 className="size-3.5" aria-hidden /> Signed in
          </span>
          <div className="mt-6 flex size-16 items-center justify-center rounded-2xl border border-accent/25 bg-[linear-gradient(135deg,var(--accent-soft),transparent)] font-display text-2xl font-semibold text-accent shadow-inner">
            {displayName.slice(0, 1).toUpperCase()}
          </div>
          <h1 className="mt-5 font-display text-[2rem] leading-[1.08] font-semibold tracking-[-0.03em] text-balance sm:text-[2.25rem]">
            You&apos;re signed in as {displayName}
          </h1>
          {session.user.email ? <p className="mt-2 text-sm text-muted">{session.user.email}</p> : null}
          <p className="mt-3 max-w-md text-sm leading-relaxed text-muted text-pretty">
            Your games, analyses and Passbook sync with your account, so they follow you to another device while
            staying available in this browser.
          </p>
          <div className="mt-7 flex flex-col gap-2.5 sm:flex-row">
            <Link
              href={redirectTo}
              data-testid="auth-continue"
              className="auth-cta inline-flex h-12 items-center justify-center gap-2 rounded-xl px-6 text-[15px] font-semibold text-accent-ink transition-all duration-200 hover:-translate-y-0.5"
            >
              Continue <ArrowRight className="size-4" aria-hidden />
            </Link>
            <Button
              variant="secondary"
              size="lg"
              onClick={() => void signOut({ redirectTo: '/login' })}
              data-testid="auth-signout"
              className="h-12 rounded-xl px-6 font-semibold"
            >
              Sign out
            </Button>
          </div>
          <Link
            href="/account"
            className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-accent underline-offset-2 hover:underline"
          >
            Open your saved games <ArrowRight className="size-4" aria-hidden />
          </Link>
          <p className="mt-6 flex items-start gap-2.5 text-[11.5px] leading-relaxed text-muted/80">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-good" aria-hidden />
            Signing out ends this browser session. Your local library is untouched.
          </p>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div>
        <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.16em] text-accent uppercase">
          <span className="h-px w-5 bg-accent/60" aria-hidden /> Account
        </div>
        <h1 className="mt-3 font-display text-[2rem] leading-[1.08] font-semibold tracking-[-0.03em] text-balance sm:text-[2.25rem]">
          {mode === 'signin' ? 'Sign in to En Passant' : 'Create your account'}
        </h1>
        <p className="mt-2.5 max-w-md text-sm leading-relaxed text-muted text-pretty">
          {mode === 'signin'
            ? 'Welcome back. Sign in to sync your saved games and reviews across devices.'
            : 'Pick a username for Play Together. Your games sync to the account, and you can still play locally without one.'}
        </p>

        {sent ? (
          <InlineAlert tone="good" title="Check your email">
            We sent a one-time sign-in link. It expires in 15 minutes and can only be used once.
          </InlineAlert>
        ) : null}
        {initialError || formError ? (
          <InlineAlert tone="danger" testId="auth-error">
            {formError ?? initialError}
          </InlineAlert>
        ) : null}

        {providers === null ? (
          <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
            <div className="skeleton h-12 rounded-xl" />
            <div className="skeleton h-12 rounded-xl" />
          </div>
        ) : hasOAuth ? (
          <div className="mt-6">
            <div className={cn('grid gap-2.5', googleEnabled && githubEnabled && 'sm:grid-cols-2')}>
              {googleEnabled ? (
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={() => void handleOAuth('google')}
                  loading={busy === 'google'}
                  disabled={busy !== null}
                  data-testid="oauth-google"
                  className="group h-12 w-full rounded-xl border-border/80 bg-surface-2/45 px-4 text-[13.5px] font-semibold shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:bg-surface hover:shadow-md"
                >
                  <GoogleMark /> Continue with Google
                </Button>
              ) : null}
              {githubEnabled ? (
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={() => void handleOAuth('github')}
                  loading={busy === 'github'}
                  disabled={busy !== null}
                  data-testid="oauth-github"
                  className="group h-12 w-full rounded-xl border-border/80 bg-surface-2/45 px-4 text-[13.5px] font-semibold shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:bg-surface hover:shadow-md"
                >
                  <GitHubMark /> Continue with GitHub
                </Button>
              ) : null}
            </div>
            <div className="my-6 flex items-center gap-3 text-[10px] font-semibold tracking-[0.14em] text-muted/75 uppercase">
              <span className="h-px flex-1 bg-border" aria-hidden />
              or continue with email
              <span className="h-px flex-1 bg-border" aria-hidden />
            </div>
          </div>
        ) : (
          <div className="mt-6 h-px bg-border" aria-hidden />
        )}

        <div
          className="mt-5 grid grid-cols-2 gap-1 rounded-2xl border border-border/70 bg-surface-2/55 p-1"
          role="tablist"
          aria-label="Account action"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            data-testid="auth-mode-signin"
            onClick={() => {
              setMode('signin');
              setFormError(null);
            }}
            className={cn(
              'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-[13px] font-semibold transition-all duration-200',
              mode === 'signin'
                ? 'bg-surface text-text shadow-[0_2px_10px_-4px_rgba(0,0,0,0.45)] ring-1 ring-border-strong/70'
                : 'text-muted hover:text-text',
            )}
          >
            <KeyRound className="size-3.5" aria-hidden /> Sign in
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
            className={cn(
              'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-[13px] font-semibold transition-all duration-200',
              mode === 'signup'
                ? 'bg-surface text-text shadow-[0_2px_10px_-4px_rgba(0,0,0,0.45)] ring-1 ring-border-strong/70'
                : 'text-muted hover:text-text',
            )}
          >
            <Sparkles className="size-3.5" aria-hidden /> Create account
          </button>
        </div>

        {mode === 'signin' ? (
          <form className="mt-5 space-y-4" onSubmit={(event) => void handleCredentialsSignIn(event)}>
            <div>
              <Label htmlFor="auth-identifier" className="text-[11px] tracking-[0.12em]">
                Email or username
              </Label>
              <FieldInput
                icon={User}
                id="auth-identifier"
                data-testid="auth-identifier"
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                placeholder="you@example.com or username"
                autoComplete="username"
                required
              />
            </div>
            <div>
              <Label htmlFor="auth-signin-password" className="text-[11px] tracking-[0.12em]">
                Password
              </Label>
              <FieldInput
                icon={Lock}
                id="auth-signin-password"
                data-testid="auth-password"
                type={showSignInPassword ? 'text' : 'password'}
                value={signInPassword}
                onChange={(event) => setSignInPassword(event.target.value)}
                placeholder="Enter your password"
                autoComplete="current-password"
                required
                trailing={
                  <PasswordToggle
                    visible={showSignInPassword}
                    onToggle={() => setShowSignInPassword((value) => !value)}
                    testId="auth-signin-password-toggle"
                  />
                }
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={busy === 'signin'}
              disabled={!identifier.trim() || !signInPassword || busy !== null}
              data-testid="auth-signin-submit"
              className="auth-cta group h-12 w-full rounded-xl text-[15px] font-semibold"
            >
              Sign in
              {busy === 'signin' ? null : (
                <span className="ml-1 inline-flex size-6 items-center justify-center rounded-full bg-black/10 transition-transform duration-200 group-hover:translate-x-0.5">
                  <ArrowRight className="size-3.5" aria-hidden />
                </span>
              )}
            </Button>
          </form>
        ) : (
          <form className="mt-5 space-y-4" onSubmit={(event) => void handleSignUp(event)}>
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <Label htmlFor="auth-username" className="text-[11px] tracking-[0.12em]">
                  Username
                </Label>
                <span className="mb-1.5 text-[10px] text-muted/70">3–24 characters</span>
              </div>
              <FieldInput
                icon={User}
                id="auth-username"
                data-testid="auth-username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="your_username"
                autoComplete="username"
                minLength={3}
                maxLength={24}
                pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,23}"
                required
              />
              <p className="mt-1.5 text-[11px] text-muted/80">Letters, numbers, underscores or hyphens.</p>
            </div>
            <div>
              <Label htmlFor="auth-email" className="text-[11px] tracking-[0.12em]">
                Email
              </Label>
              <FieldInput
                icon={Mail}
                id="auth-email"
                data-testid="auth-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </div>
            <div>
              <Label htmlFor="auth-signup-password" className="text-[11px] tracking-[0.12em]">
                Password
              </Label>
              <FieldInput
                icon={Lock}
                id="auth-signup-password"
                data-testid="auth-password"
                type={showSignUpPassword ? 'text' : 'password'}
                value={signUpPassword}
                onChange={(event) => setSignUpPassword(event.target.value)}
                placeholder="Create a password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                trailing={
                  <PasswordToggle
                    visible={showSignUpPassword}
                    onToggle={() => setShowSignUpPassword((value) => !value)}
                    testId="auth-signup-password-toggle"
                  />
                }
              />
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted/80">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={cn(
                      'size-1.5 rounded-full transition-all duration-200',
                      signUpPassword.length >= 8 ? 'bg-good shadow-[0_0_8px_var(--good)]' : 'bg-muted/35',
                    )}
                    aria-hidden
                  />
                  <span className={cn(signUpPassword.length >= 8 && 'text-good')}>At least 8 characters</span>
                </span>
                <span className="text-border-strong" aria-hidden>
                  ·
                </span>
                <span>Up to 128 characters</span>
              </div>
            </div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={busy === 'signup'}
              disabled={!username.trim() || !email.trim() || signUpPassword.length < 8 || busy !== null}
              data-testid="auth-signup-submit"
              className="auth-cta group h-12 w-full rounded-xl text-[15px] font-semibold"
            >
              Create account
              {busy === 'signup' ? null : (
                <span className="ml-1 inline-flex size-6 items-center justify-center rounded-full bg-black/10 transition-transform duration-200 group-hover:translate-x-0.5">
                  <ArrowRight className="size-3.5" aria-hidden />
                </span>
              )}
            </Button>
          </form>
        )}

        {magicLinkEnabled ? (
          <div className="mt-6 rounded-2xl border border-border/70 bg-surface-2/40 p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent-soft text-accent">
                <Sparkles className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">Passwordless magic link</h2>
                  <span className="rounded-full border border-border/80 bg-surface/70 px-2 py-0.5 text-[10px] font-medium text-muted">
                    15 min · one use
                  </span>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  No password needed. We&apos;ll email you a one-time sign-in link.
                </p>
                <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => void handleMagicLink(event)}>
                  <FieldInput
                    icon={Mail}
                    type="email"
                    aria-label="Email for magic link"
                    data-testid="magic-email"
                    value={magicEmail}
                    onChange={(event) => setMagicEmail(event.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                    required
                    className="h-11 rounded-xl text-sm"
                  />
                  <Button
                    type="submit"
                    variant="secondary"
                    loading={busy === 'magic'}
                    disabled={!magicEmail.trim() || busy !== null}
                    data-testid="magic-submit"
                    className="h-11 shrink-0 rounded-xl px-5 text-[13px] font-semibold"
                  >
                    Send link
                  </Button>
                </form>
              </div>
            </div>
          </div>
        ) : null}

        <p className="mt-5 flex items-start gap-2.5 text-[11.5px] leading-relaxed text-muted/80">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-good" aria-hidden />
          Passwords are hashed with scrypt and sessions use httpOnly cookies. No analytics — and you can keep using the
          app signed out.
        </p>
      </div>
    </AuthShell>
  );
}
