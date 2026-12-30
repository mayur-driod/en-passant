'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useState, type FormEvent } from 'react';
import { ArrowRight, Brain, Cloud, Clock3, Eye, Gamepad2, Layers, Lock, LogIn, ShieldCheck, Sparkles, Target, XCircle, CheckCircle2 } from 'lucide-react';
import { Board } from '@/components/board/Board';
import { Pip } from '@/components/pip/Pip';
import { Badge, Button, Card, Input } from '@/components/ui/primitives';
import { usernameSchema } from '@/lib/chesscom/schemas';
import { APP_CONFIG } from '@/lib/config';
import { SAMPLE_GAME_ID } from '@/lib/sample';
import { useUserStore } from '@/store/user';

const HERO_FEN = 'rn1qkbnr/ppp2ppp/3p4/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 4';

const STEPS = [
  {
    title: 'Bring your games',
    body: 'Enter your Chess.com username or paste a PGN. Without an account, games stay in this browser.',
    icon: Layers,
  },
  {
    title: 'Let Stockfish look',
    body: 'Stockfish 19 runs in a worker on this device. It finds the moments where the game turned.',
    icon: Brain,
  },
  {
    title: 'Think first',
    body: 'Pip stops at each key moment and asks for your move before showing the answer. Hints go from idea to square.',
    icon: Target,
  },
  {
    title: 'Make it stick',
    body: 'Mistakes become your own puzzle deck with spaced repetition, and your habits show up across games.',
    icon: Sparkles,
  },
];

const FEATURES = [
  {
    title: 'Think First',
    body: 'Before Pip explains a turning point, you get the board back. Guess the move, take up to three hints, or ask to be shown. A guess counts when it is best or within 2% of best.',
    icon: Target,
    accent: 'text-accent bg-accent-soft',
  },
  {
    title: 'Why not my move?',
    body: 'In Explore, drag any legal move you considered. Pip runs a deep search, shows the win% change and plays out the refutation on the board.',
    icon: Eye,
    accent: 'text-idea bg-idea-soft',
  },
  {
    title: 'Passbook',
    body: 'Mistakes where one move clearly stood out are saved as puzzles from your own games. They come back after 1, 3, 7, 16 and 35 days.',
    icon: Clock3,
    accent: 'text-good bg-good-soft',
  },
];

export default function LandingPage() {
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string | null>(null);
  const currentUsername = useUserStore((state) => state.username);
  const signedInName = session?.user?.username ?? session?.user?.name ?? session?.user?.email ?? 'your account';

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = usernameSchema.safeParse(username);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a Chess.com username.');
      return;
    }
    setError(null);
    router.push(`/u/${encodeURIComponent(parsed.data)}`);
  }

  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 dot-grid opacity-[0.35] [mask-image:radial-gradient(70%_60%_at_50%_20%,black,transparent)]" aria-hidden />
        <div className="relative mx-auto grid w-full max-w-7xl items-center gap-10 px-4 pt-10 pb-12 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:pt-16 lg:pb-20">
          <div className="min-w-0">
            <Badge tone="accent" className="mb-5 px-2.5 py-1 text-xs">
              <span className="size-1.5 rounded-full bg-accent" aria-hidden />
              Free · Open source · Runs in your browser
            </Badge>
            <h1 className="font-display text-[2.6rem] leading-[1.02] font-semibold tracking-[-0.035em] text-balance sm:text-6xl lg:text-[4.25rem]">
              Catch what you
              <br />
              <span className="text-accent">passed by.</span>
            </h1>
            <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-muted text-pretty">
              En Passant is a chess coach that turns your own games into short, plain-English lessons. It stops
              at the moments that mattered, asks what you would play, then shows you why &mdash; using Stockfish
              on your device, never an AI guess.
            </p>

            <form onSubmit={handleSubmit} className="mt-7 max-w-xl" noValidate>
              <label htmlFor="hero-username" className="mb-2 block text-sm font-medium text-text">
                Enter your Chess.com username
              </label>
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <div className="relative flex-1">
                  <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-sm text-muted">
                    chess.com/
                  </span>
                  <Input
                    id="hero-username"
                    name="username"
                    value={username}
                    onChange={(event) => {
                      setUsername(event.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="username"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? 'hero-username-error' : undefined}
                    className="h-12 pl-[5.6rem] text-base"
                  />
                </div>
                <Button type="submit" variant="primary" size="lg" className="shrink-0">
                  See my games
                  <ArrowRight className="size-4" aria-hidden />
                </Button>
              </div>
              {error ? (
                <p id="hero-username-error" role="alert" className="mt-2 text-sm text-danger">
                  {error}
                </p>
              ) : null}
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
                <Button variant="secondary" size="md" onClick={() => router.push(`/review/${SAMPLE_GAME_ID}`)}>
                  <Pip state="point" size={3} className="h-9! w-9!" />
                  Try a sample game
                </Button>
                <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
                  <Lock className="size-3.5" aria-hidden />
                  Works without an account. Games stay on this device unless you sign in.
                </span>
              </div>
              {currentUsername ? (
                <p className="mt-3 text-[13px] text-muted">
                  Last time you looked at{' '}
                  <Link href={`/u/${encodeURIComponent(currentUsername)}`} className="font-medium text-accent underline-offset-2 hover:underline">
                    @{currentUsername}
                  </Link>
                  .
                </p>
              ) : null}
            </form>

            {/* Account callout: impossible to miss on the home page */}
            {sessionStatus === 'authenticated' ? (
              <div
                data-testid="home-account-card"
                className="mt-5 flex max-w-xl flex-col gap-3 rounded-2xl border border-good/25 bg-[linear-gradient(135deg,var(--good-soft),transparent_70%)] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-good/25 bg-surface/70 text-good">
                    <Cloud className="size-[18px]" aria-hidden />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-text">Signed in as {signedInName}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">
                      Your saved games, analyses and Passbook synced with this account.
                    </p>
                  </div>
                </div>
                <Link href="/account" className="shrink-0" data-testid="home-library-cta">
                  <Button variant="secondary" size="sm" className="w-full sm:w-auto">
                    <Gamepad2 className="size-4" aria-hidden />
                    Open my games
                  </Button>
                </Link>
              </div>
            ) : sessionStatus === 'unauthenticated' ? (
              <div
                data-testid="home-account-card"
                className="mt-5 flex max-w-xl flex-col gap-3 rounded-2xl border border-accent/25 bg-[linear-gradient(135deg,var(--accent-soft),transparent_72%)] p-4 shadow-[0_18px_40px_-30px_color-mix(in_srgb,var(--accent)_65%,transparent)] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-surface/70 text-accent">
                    <Cloud className="size-[18px]" aria-hidden />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-text">Keep your games in your account</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">
                      Sign in to save pasted games, Play Together results and reviews across devices. Optional — local
                      play stays local.
                    </p>
                  </div>
                </div>
                <Link href="/login?callbackUrl=%2Faccount" className="shrink-0" data-testid="home-signin-cta">
                  <Button variant="primary" className="auth-cta w-full sm:w-auto">
                    <LogIn className="size-4" aria-hidden />
                    Sign in
                    <ArrowRight className="size-3.5" aria-hidden />
                  </Button>
                </Link>
              </div>
            ) : null}
          </div>

          {/* Hero visual */}
          <div className="relative mx-auto w-full max-w-[520px]">
            <div className="relative rounded-[20px] border border-border bg-surface/80 p-3 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)] backdrop-blur sm:p-4">
              <div className="mb-3 flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2">
                  <Badge tone="danger" pixel>
                    Passed By
                  </Badge>
                  <span className="font-mono text-xs text-muted">Move 4 · Blitz</span>
                </div>
                <span className="font-mono text-xs text-muted">You are Black</span>
              </div>
              <div className="relative">
                <Board
                  fen={HERO_FEN}
                  orientation="black"
                  arrows={[
                    { from: 'f3', to: 'e5', kind: 'best' },
                    { from: 'g4', to: 'd1', kind: 'threat' },
                  ]}
                  lastMove={{ from: 'c8', to: 'g4' }}
                  boardLabel="Sample position"
                />
              </div>
              <div className="mt-4 flex items-start gap-2 px-1 pb-1">
                <Pip state="point" size={3} className="mt-1" />
                <div className="relative flex-1 rounded-2xl rounded-tl-md border border-border bg-surface-2 px-4 py-3">
                  <p className="text-sm leading-relaxed text-text">
                    <span className="font-semibold text-accent">Pause here.</span> Black just pinned the knight
                    with Bg4 &mdash; but 4. Nxe5! wins a pawn and sets up a famous trap.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge tone="good">Best: Nxe5</Badge>
                    <Badge tone="muted">You: d6</Badge>
                  </div>
                </div>
              </div>
            </div>
            {/* Arrow legend */}
            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5"><span className="inline-block h-[3px] w-5 rounded bg-good" aria-hidden /> Best move</span>
              <span className="inline-flex items-center gap-1.5"><span className="inline-block h-[2px] w-5 rounded bg-danger" aria-hidden /> What you played</span>
              <span className="inline-flex items-center gap-1.5"><span className="inline-block h-[2px] w-5 border-t-2 border-dashed border-idea" aria-hidden /> Their threat</span>
              <span className="inline-flex items-center gap-1.5"><span className="inline-block h-[2px] w-5 border-t-2 border-dotted border-warning" aria-hidden /> Alternative</span>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="border-y border-border/70 bg-surface/40">
        <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:py-16">
          <div className="mb-8 max-w-2xl">
            <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">The loop</p>
            <h2 className="mt-2 text-3xl font-semibold text-balance sm:text-4xl">A study session, not a stats dump.</h2>
            <p className="mt-3 text-muted text-pretty">
              Most review tools tell you a move was a mistake and move on. En Passant is built around one idea
              from learning science: try to recall the answer before you see it.
            </p>
          </div>
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step, index) => {
              const Icon = step.icon;
              return (
                <li key={step.title} className="card relative p-5">
                  <div className="mb-4 flex items-center justify-between">
                    <span className="inline-flex size-10 items-center justify-center rounded-xl bg-surface-2 text-accent ring-1 ring-border">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <span className="font-mono text-xs text-muted">0{index + 1}</span>
                  </div>
                  <h3 className="text-lg font-semibold">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{step.body}</p>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      {/* Differentiators */}
      <section className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:py-20">
        <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-start">
          <div>
            <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">What makes it different</p>
            <h2 className="mt-2 text-3xl font-semibold text-balance sm:text-4xl">Built to make you find it yourself.</h2>
            <p className="mt-3 max-w-lg text-muted text-pretty">
              The coach only says what the evidence proves. Every sentence comes from a small set of templates
              filled with verified findings &mdash; the move, the piece and the squares. When nothing certain can be
              said, Pip says so and shows the line.
            </p>
            <div className="mt-6 flex flex-wrap gap-2.5">
              <Link href="/import">
                <Button variant="secondary">
                  Paste a PGN
                  <ArrowRight className="size-4" aria-hidden />
                </Button>
              </Link>
              <Link href="/train">
                <Button variant="ghost">
                  <Clock3 className="size-4" aria-hidden />
                  Train your Passbook
                </Button>
              </Link>
            </div>
            <div className="mt-8 grid grid-cols-2 gap-3 text-sm">
              <div className="card-flat p-3.5">
                <CheckCircle2 className="mb-1.5 size-4 text-good" aria-hidden />
                <p className="font-medium">Every explanation has a proof</p>
                <p className="mt-0.5 text-xs text-muted">Motifs are detected from the engine&apos;s own line.</p>
              </div>
              <div className="card-flat p-3.5">
                <XCircle className="mb-1.5 size-4 text-danger" aria-hidden />
                <p className="font-medium">No invented analysis</p>
                <p className="mt-0.5 text-xs text-muted">No AI text generation, no leaderboards, no ads.</p>
              </div>
            </div>
          </div>
          <div className="grid gap-4">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <Card key={feature.title} className="flex gap-4 p-5 transition-colors duration-150 hover:border-border-strong">
                  <span className={`inline-flex size-11 shrink-0 items-center justify-center rounded-xl ${feature.accent}`}>
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div>
                    <h3 className="text-lg font-semibold">{feature.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted">{feature.body}</p>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      </section>

      {/* Closing CTA */}
      <section className="mx-auto w-full max-w-7xl px-4 pb-16 sm:px-6">
        <div className="relative overflow-hidden rounded-[20px] border border-border bg-surface px-6 py-9 sm:px-10 sm:py-11">
          <div className="pointer-events-none absolute -top-24 -right-16 size-72 rounded-full bg-accent/10 blur-3xl" aria-hidden />
          <div className="relative flex flex-col items-start gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <Pip state="idle" size={4} className="hidden sm:block" />
              <div>
                <h2 className="text-2xl font-semibold text-balance sm:text-3xl">Your next game is worth a second look.</h2>
                <p className="mt-1.5 max-w-xl text-sm text-muted">
                  {APP_CONFIG.name} is free, open source under GPL-3.0-or-later, and works without an account — or sign
                  in to keep your games across devices. Bring a game and meet Pip at the first turning point.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center">
              {sessionStatus === 'authenticated' ? (
                <Link href="/account">
                  <Button variant="secondary" size="lg" className="w-full sm:w-auto">
                    <ShieldCheck className="size-4" aria-hidden />
                    My saved games
                  </Button>
                </Link>
              ) : sessionStatus === 'unauthenticated' ? (
                <Link href="/login?callbackUrl=%2Faccount" data-testid="home-signin-footer-cta">
                  <Button variant="secondary" size="lg" className="w-full sm:w-auto">
                    <LogIn className="size-4" aria-hidden />
                    Sign in to save games
                  </Button>
                </Link>
              ) : null}
              <Link href={`/review/${SAMPLE_GAME_ID}`}>
                <Button variant="primary" size="lg" className="w-full sm:w-auto">
                  Try a sample game
                  <ArrowRight className="size-4" aria-hidden />
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
