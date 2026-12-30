'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ClipboardPaste, HelpCircle, RotateCcw, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/dialog';

const ONBOARDED_KEY = 'ep:onboarded';

export function HelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const shortcuts: { keys: string; action: string }[] = [
    { keys: '← / →', action: 'Step to the previous or next move' },
    { keys: 'Space', action: 'Advance Pip’s explanation bubble' },
    { keys: 'F', action: 'Flip the board' },
    { keys: 'B', action: 'Show or hide the best-move arrow (Explore)' },
    { keys: 'Enter', action: 'Confirm a typed move' },
    { keys: 'Esc', action: 'Close dialogs and sheets' },
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Help & keyboard shortcuts"
        description="Everything in En Passant works with a keyboard, touch or pointer. Shortcuts are ignored while typing in an input."
      >
        <div className="mt-3 space-y-4 text-sm">
          <ul className="divide-y divide-border rounded-xl border border-border">
            {shortcuts.map((shortcut) => (
              <li key={shortcut.keys} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-muted">{shortcut.action}</span>
                <kbd className="rounded-md border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-text">
                  {shortcut.keys}
                </kbd>
              </li>
            ))}
          </ul>
          <div className="rounded-xl border border-border bg-surface-2/50 p-3 text-xs leading-relaxed text-muted">
            <p className="font-medium text-text">How your data works</p>
            <p className="mt-1">
              Games, analyses, puzzles, notes and settings stay in this browser by default. If you sign in, your game
              library syncs with your account. Export or delete everything from Settings.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function FirstRunOnboarding() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (window.localStorage.getItem(ONBOARDED_KEY) !== '1') setVisible(true);
    } catch {
      // Storage may be unavailable; don't interrupt.
    }
  }, []);

  function dismiss() {
    setVisible(false);
    try {
      window.localStorage.setItem(ONBOARDED_KEY, '1');
    } catch {
      // ignore
    }
  }

  if (!visible) return null;

  const steps = [
    {
      icon: ClipboardPaste,
      title: '1 · Import a game',
      body: 'Enter a Chess.com username, paste a PGN, or start with the built-in sample game. Everything is stored in this browser, or synced if you sign in.',
    },
    {
      icon: HelpCircle,
      title: '2 · Try Think First',
      body: 'At each turning point Pip rewinds the board and asks what you would play before revealing anything.',
    },
    {
      icon: RotateCcw,
      title: '3 · Revisit a mistake',
      body: 'Saved moments become Passbook puzzles, and winning positions can be replayed against the engine.',
    },
  ];

  return (
    <section
      aria-label="Welcome to En Passant"
      data-testid="first-run-onboarding"
      className="mx-auto mt-4 w-full max-w-7xl px-4 sm:px-6"
    >
      <div className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-text">Welcome to En Passant</h2>
            <p className="mt-1 text-sm text-muted">
              A calm chess coach that turns your games into plain-English lessons. Three things to get started.
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={dismiss}>
            Skip for now
          </Button>
        </div>
        <ol className="mt-3 grid gap-2.5 sm:grid-cols-3">
          {steps.map((step) => {
            const Icon = step.icon;
            return (
              <li key={step.title} className="flex gap-3 rounded-xl border border-border bg-surface-2/50 p-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                  <Icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-text">{step.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{step.body}</p>
                </div>
              </li>
            );
          })}
        </ol>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Link href="/" onClick={dismiss}>
            <Button variant="primary" size="sm">
              Start with a game
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </Link>
          <Link href="/import" onClick={dismiss} className="text-xs text-accent underline-offset-2 hover:underline">
            Import or paste a PGN
          </Link>
        </div>
      </div>
    </section>
  );
}
