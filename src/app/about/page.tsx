import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, BookOpen, Cpu, ExternalLink, Heart, ShieldCheck, SquareCode } from 'lucide-react';
import { Pip } from '@/components/pip/Pip';
import { Badge, Button, Card } from '@/components/ui/primitives';
import { SAMPLE_GAME_ID } from '@/lib/sample';

export const metadata: Metadata = { title: 'About' };

const RESOURCES = [
  {
    name: 'Stockfish',
    what: 'The chess engine that evaluates every position. This app ships Stockfish 19 Lite (single-threaded WASM), running in a Web Worker on your device.',
    licence: 'GPL-3.0-or-later',
    href: 'https://stockfishchess.org/',
  },
  {
    name: 'chess.js',
    what: 'Move generation, legality, PGN parsing and SAN handling in the analysis library.',
    licence: 'BSD-2-Clause',
    href: 'https://github.com/jhlywa/chess.js',
  },
  {
    name: 'react-chessboard',
    what: 'The interactive board surface; arrows and the x-ray overlay are drawn by this project in a custom SVG layer.',
    licence: 'MIT',
    href: 'https://github.com/Clariity/react-chessboard',
  },
  {
    name: 'Lichess opening database',
    what: 'Opening names come from the Lichess community openings dataset (CC0), limited to 14 plies and 6,473 positions.',
    licence: 'CC0-1.0',
    href: 'https://lichess.org/',
  },
  {
    name: 'Fonts & icons',
    what: 'Space Grotesk, Inter, JetBrains Mono and Pixelify Sans (SIL Open Font License) and Lucide icons (ISC).',
    licence: 'OFL-1.1 / ISC',
    href: 'https://lucide.dev/',
  },
  {
    name: 'Chess.com public API',
    what: 'Used only through a thin same-origin proxy to load a player’s public profile, ratings and monthly game archives. Responses are cached in your browser with ETags and respect rate limits.',
    licence: 'Public API',
    href: 'https://www.chess.com/news/view/published-data-api',
  },
];

export default function AboutPage() {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">About</p>
          <h1 className="mt-1 text-3xl font-semibold text-balance sm:text-4xl">A chess coach that lives in your browser.</h1>
          <p className="mt-3 text-muted text-pretty">
            En Passant turns your own games into short, plain-English lessons. It stops at the moments that mattered, asks
            what you would play, then shows you why — using Stockfish on your device, never an AI guess.
          </p>
        </div>
        <Pip state="idle" size={4} className="hidden sm:block" />
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <ShieldCheck className="mb-2 size-5 text-good" aria-hidden />
          <h2 className="text-base font-semibold">Private by design</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            No account, no ads, no analytics, no backend database and no AI text generation. Your games and analyses stay
            in IndexedDB on this device.
          </p>
        </Card>
        <Card className="p-4">
          <Cpu className="mb-2 size-5 text-accent" aria-hidden />
          <h2 className="text-base font-semibold">Engine on-device</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Stockfish 19 Lite runs in one Web Worker per tab. First analyses take a few seconds; results are cached until
            the rules change.
          </p>
        </Card>
        <Card className="p-4">
          <BookOpen className="mb-2 size-5 text-idea" aria-hidden />
          <h2 className="text-base font-semibold">Honest explanations</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Coach text comes only from templates filled with verified findings — the move, the piece and the squares. When
            nothing certain can be said, Pip shows the engine line instead of inventing a reason.
          </p>
        </Card>
      </div>

      <Card className="mt-6 p-5">
        <h2 className="text-lg font-semibold">How a review works</h2>
        <ol className="mt-3 space-y-2.5 text-sm leading-relaxed text-muted">
          <li className="flex gap-3">
            <span className="font-pixel mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs text-accent">1</span>
            <span>
              <span className="font-medium text-text">Quick pass.</span> Stockfish checks every position with two lines. Moves are
              scored by win-percentage loss and get badges (best, great, brilliant, inaccuracy, mistake, blunder, missed win).
            </span>
          </li>
          <li className="flex gap-3">
            <span className="font-pixel mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs text-accent">2</span>
            <span>
              <span className="font-medium text-text">Deep pass.</span> The costly positions and possible brilliancies are searched
              again with three lines so key moments are judged carefully.
            </span>
          </li>
          <li className="flex gap-3">
            <span className="font-pixel mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs text-accent">3</span>
            <span>
              <span className="font-medium text-text">Coach script.</span> Each key moment becomes three board-synced bubbles: what
              happened, why it mattered, and what to do instead. Think First rewinds the board before any of that is shown.
            </span>
          </li>
          <li className="flex gap-3">
            <span className="font-pixel mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs text-accent">4</span>
            <span>
              <span className="font-medium text-text">Passbook.</span> Clear mistakes become puzzles from your own games, scheduled
              after 1, 3, 7, 16 and 35 days.
            </span>
          </li>
        </ol>
      </Card>

      <Card className="mt-6 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Licence &amp; credits</h2>
          <Badge tone="accent">GPL-3.0-or-later</Badge>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          En Passant is free software: you can redistribute it and/or modify it under the terms of the GNU General Public
          License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any
          later version. It is distributed in the hope that it will be useful, but without any warranty. The full licence
          text is in the <span className="font-mono text-text">LICENSE</span> file of the source repository, and
          Stockfish&apos;s licence ships alongside its binary in{' '}
          <span className="font-mono text-text">public/engine/STOCKFISH-LICENSE.txt</span>.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Because the app includes Stockfish, the project as a whole is distributed under GPL-3.0-or-later, with the
          Stockfish authors credited as the source of the engine.
        </p>

        <ul className="mt-4 divide-y divide-border border-t border-border">
          {RESOURCES.map((resource) => (
            <li key={resource.name} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text">
                  {resource.name}
                  <Badge tone="muted">{resource.licence}</Badge>
                </p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{resource.what}</p>
              </div>
              <a
                href={resource.href}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent underline-offset-2 hover:underline"
              >
                Visit
                <ExternalLink className="size-3" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="mt-6 p-5">
        <div className="flex items-start gap-3">
          <SquareCode className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
          <div>
            <h2 className="text-lg font-semibold">Open source, built to be checked</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              The analysis rules, coach templates and opening data are versioned together. When a rule or template
              changes, the version bumps and old cached analyses are re-run instead of being mixed with new ones. If you
              find an explanation that doesn&apos;t match the board, that&apos;s a bug worth reporting.
            </p>
          </div>
        </div>
      </Card>

      <div className="mt-8 flex flex-col items-center gap-4 rounded-[20px] border border-border bg-surface px-6 py-8 text-center">
        <Pip state="point" size={3} />
        <h2 className="text-xl font-semibold">See it in action on a short game</h2>
        <p className="max-w-md text-sm text-muted">
          Légal&apos;s Mate from 1750 is the sample game. It takes a few seconds to analyse and has clear turning points.
        </p>
        <div className="flex flex-wrap justify-center gap-2.5">
          <Link href={`/review/${SAMPLE_GAME_ID}`}>
            <Button variant="primary">
              Try the sample game
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </Link>
          <Link href="/import">
            <Button variant="secondary">Paste a PGN</Button>
          </Link>
        </div>
      </div>

      <p className="mt-8 flex items-center justify-center gap-1.5 text-xs text-muted">
        Made for people who want to stop repeating the same mistakes. <Heart className="size-3.5 text-danger" aria-hidden />
      </p>
    </div>
  );
}
