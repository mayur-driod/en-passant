'use client';

import Link from 'next/link';
import { signOut, useSession } from 'next-auth/react';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ClipboardPaste, CloudCheck, Dumbbell, Gamepad2, HelpCircle, LineChart, LogIn, LogOut, Settings, Users } from 'lucide-react';
import { Wordmark } from '@/components/brand';
import { cn } from '@/components/ui/cn';
import { useSettingsStore } from '@/store/settings';
import { soundManager } from '@/store/sound';
import { FirstRunOnboarding, HelpDialog } from '@/components/onboarding';
import { insightsHref, libraryHref, useUserStore } from '@/store/user';

const NAV = [
  { key: 'games', label: 'Games', icon: Gamepad2 },
  { key: 'play', label: 'Play', icon: Users },
  { key: 'insights', label: 'Insights', icon: LineChart },
  { key: 'train', label: 'Train', icon: Dumbbell },
  { key: 'import', label: 'Import', icon: ClipboardPaste },
  { key: 'settings', label: 'Settings', icon: Settings },
] as const;

function useNavItems() {
  const username = useUserStore((state) => state.username);
  return NAV.map((item) => {
    let href: string;
    switch (item.key) {
      case 'games':
        href = libraryHref(username);
        break;
      case 'play':
        href = '/play';
        break;
      case 'insights':
        href = insightsHref(username);
        break;
      case 'train':
        href = '/train';
        break;
      case 'import':
        href = '/import';
        break;
      default:
        href = '/settings';
    }
    return { ...item, href };
  });
}

function isActive(pathname: string, key: string, href: string): boolean {
  switch (key) {
    case 'games':
      return pathname === '/' || pathname.startsWith('/u/') && !pathname.endsWith('/insights');
    case 'insights':
      return pathname === '/insights' || pathname.endsWith('/insights');
    default:
      return pathname === href || pathname.startsWith(`${href}/`);
  }
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/';
  const items = useNavItems();
  const hydrateSettings = useSettingsStore((state) => state.hydrate);
  const hydrateUser = useUserStore((state) => state.hydrate);
  const { data: session, status: sessionStatus } = useSession();

  const [helpOpen, setHelpOpen] = useState(false);
  const signedInName = session?.user?.username ?? session?.user?.name ?? session?.user?.email ?? '';

  useEffect(() => {
    hydrateSettings();
    hydrateUser();
    soundManager.attachGestureListeners();
  }, [hydrateSettings, hydrateUser]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.key === '?') {
        event.preventDefault();
        setHelpOpen((value) => !value);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const hideChrome = pathname.startsWith('/review/');

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-ink"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-border bg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" aria-label="En Passant home" className="rounded-lg transition-opacity hover:opacity-85">
            <Wordmark />
          </Link>
          {!hideChrome ? (
            <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
              {items.map((item) => {
                const active = isActive(pathname, item.key, item.href);
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-150',
                      active ? 'bg-surface-2 text-text ring-1 ring-border' : 'text-muted hover:bg-surface-2/70 hover:text-text',
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          ) : (
            <span className="font-pixel text-sm text-muted">Review</span>
          )}
          <div className="flex items-center gap-1">
            {sessionStatus === 'authenticated' ? (
              <>
                <Link
                  href="/account"
                  className="inline-flex h-9 min-w-0 items-center gap-2 rounded-xl border border-border bg-surface-2/60 px-1.5 text-xs font-medium text-text transition-colors hover:border-border-strong hover:bg-surface-2"
                  data-testid="nav-user"
                  title={`${signedInName} — open your saved games`}
                  aria-label={`${signedInName} — open your saved games`}
                >
                  <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft font-display text-[11px] font-semibold text-accent">
                    {signedInName.slice(0, 1).toUpperCase() || '?'}
                  </span>
                  <span className="hidden max-w-28 truncate pr-1.5 sm:inline lg:max-w-52">{signedInName}</span>
                  <CloudCheck className="mr-1 hidden size-3.5 shrink-0 text-good sm:inline" aria-hidden />
                </Link>
                <button
                  type="button"
                  onClick={() => void signOut({ redirectTo: '/' })}
                  aria-label="Sign out"
                  title="Sign out"
                  data-testid="nav-signout"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-text"
                >
                  <LogOut className="size-[17px]" aria-hidden />
                </button>
              </>
            ) : sessionStatus === 'unauthenticated' ? (
              <Link
                href="/login"
                aria-label="Sign in"
                data-testid="nav-signin"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-accent/30 bg-accent px-3 text-[13px] font-semibold text-accent-ink shadow-[0_8px_20px_-10px_color-mix(in_srgb,var(--accent)_75%,transparent)] transition-all hover:brightness-105 active:translate-y-px"
              >
                <LogIn className="size-4" aria-hidden />
                <span>Sign in</span>
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label="Help and keyboard shortcuts"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-text"
            >
              <HelpCircle className="size-[18px]" aria-hidden />
            </button>
            <Link
              href="/about"
              className="hidden rounded-lg px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:text-text md:inline-flex"
            >
              About
            </Link>
          </div>
        </div>
      </header>
      <HelpDialog open={helpOpen} onOpenChange={setHelpOpen} />
      {pathname === '/' ? <FirstRunOnboarding /> : null}

      <main id="main" className={cn('flex-1', hideChrome && 'pb-16 md:pb-0')}>
        {children}
      </main>

      <footer className="border-t border-border/70 pb-20 md:pb-0">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-2 px-4 py-5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            Free &amp; open source under GPL-3.0-or-later. Games stay in your browser unless you sign in to sync them.{' '}
            <Link href="/about" className="underline decoration-border-strong underline-offset-2 hover:text-text">
              Licence &amp; credits
            </Link>
          </p>
          <p>Not affiliated with Chess.com. Engine: Stockfish.</p>
        </div>
      </footer>

      {!hideChrome ? (
        <nav
          aria-label="Primary mobile"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 backdrop-blur-md md:hidden"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          <div className="mx-auto grid max-w-xl grid-cols-6">
            {items.map((item) => {
              const Icon = item.icon;
              const active = isActive(pathname, item.key, item.href);
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex h-16 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
                    active ? 'text-accent' : 'text-muted hover:text-text',
                  )}
                >
                  <Icon className="size-[19px]" strokeWidth={active ? 2.4 : 1.9} aria-hidden />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>
      ) : null}
    </div>
  );
}
