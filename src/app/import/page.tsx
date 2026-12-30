'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, CheckCircle2, ClipboardPaste, FileText, Lock, TriangleAlert } from 'lucide-react';
import { Pip } from '@/components/pip/Pip';
import { Alert, Badge, Button, Card, Label, SegmentedControl, Textarea } from '@/components/ui/primitives';
import { PgnParseError, buildStoredGameFromPgn, parsePgn } from '@/lib/analysis/parseGame';
import { APP_CONFIG } from '@/lib/config';
import { repos } from '@/lib/db';
import { SAMPLE_PGN } from '@/lib/sample';
import type { Color, StoredGame } from '@/lib/types';
import { useUserStore } from '@/store/user';

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface Preview {
  ok: boolean;
  message: string;
  moves?: number;
  white?: string;
  black?: string;
  opening?: string;
  timeClass?: string;
}

function previewPgn(pgn: string, color: Color): Preview {
  if (!pgn.trim()) return { ok: false, message: 'Paste a PGN to see a preview.' };
  if (pgn.length > 300_000) return { ok: false, message: 'That PGN is too large (300 KB max).' };
  try {
    const parsed = parsePgn(pgn);
    if (parsed.moves.length === 0) return { ok: false, message: 'This PGN has no moves.' };
    const game = buildStoredGameFromPgn({ id: 'preview', pgn, userColor: color, userKey: 'local' });
    return {
      ok: true,
      message: `${game.white.name} vs ${game.black.name}`,
      moves: parsed.moves.length,
      white: game.white.name,
      black: game.black.name,
      opening: game.opening,
      timeClass: game.timeClass,
    };
  } catch (error) {
    if (error instanceof PgnParseError) {
      if (error.code === 'unsupported-variant') {
        return { ok: false, message: 'Only standard chess is supported. Variants like Chess960 or King of the Hill can’t be reviewed.' };
      }
      if (error.code === 'empty') return { ok: false, message: 'Paste a PGN to see a preview.' };
      return { ok: false, message: 'We couldn’t read this PGN. Check that it includes the movetext after the headers.' };
    }
    return { ok: false, message: 'We couldn’t read this PGN.' };
  }
}

export default function ImportPage() {
  const router = useRouter();
  const username = useUserStore((state) => state.username);
  const [pgn, setPgn] = useState('');
  const [color, setColor] = useState<Color>('w');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const preview = useMemo(() => previewPgn(pgn, color), [pgn, color]);
  const userKey = username ? username.toLowerCase() : APP_CONFIG.localUserKey;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!preview.ok) {
      setError(preview.message);
      return;
    }
    setSaving(true);
    try {
      const hash = await sha256Hex(pgn);
      const id = `pgn-${hash}`;
      const game: StoredGame = buildStoredGameFromPgn({ id, pgn, userColor: color, userKey });
      const existing = await repos.getGame(id);
      if (existing) {
        // Same PGN pasted before: keep the stored record and open it.
        router.push(`/review/${encodeURIComponent(existing.id)}`);
        return;
      }
      await repos.putGames([game]);
      router.push(`/review/${encodeURIComponent(game.id)}`);
    } catch {
      setError('Couldn’t save the game in this browser. Check that site storage is enabled and try again.');
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">Import</p>
        <h1 className="mt-2 text-3xl font-semibold text-balance sm:text-4xl">Paste a PGN</h1>
        <p className="mt-2 text-muted text-pretty">
          For games from today, non-Chess.com sites, or over-the-board games you typed up. The game is saved
          in this browser, keyed by a hash of the text, and syncs with your account when you are signed in.
        </p>
      </div>

      <div className="mt-7 grid gap-6 lg:grid-cols-[1.25fr_0.75fr]">
        <form onSubmit={handleSubmit} className="card p-4 sm:p-5" noValidate>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="pgn-input" className="mb-0">
              PGN
            </Label>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setPgn(SAMPLE_PGN)}>
                <FileText className="size-3.5" aria-hidden />
                Use a sample
              </Button>
              {pgn ? (
                <Button variant="ghost" size="sm" onClick={() => { setPgn(''); setError(null); }}>
                  Clear
                </Button>
              ) : null}
            </div>
          </div>
          <Textarea
            id="pgn-input"
            name="pgn"
            value={pgn}
            onChange={(event) => {
              setPgn(event.target.value);
              if (error) setError(null);
            }}
            rows={13}
            placeholder={'[Event "Club night"]\n[White "You"]\n[Black "Opponent"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ...'}
            aria-invalid={error ? true : undefined}
            aria-describedby="pgn-help"
            spellCheck={false}
            className="min-h-[220px] text-[13px]"
          />
          <p id="pgn-help" className="mt-2 text-xs text-muted">
            Standard chess only. Clocks in <span className="font-mono">[%clk]</span> comments are picked up for the clock coach.
          </p>

          <fieldset className="mt-5">
            <legend className="mb-2 text-sm font-medium text-text">Which side did you play?</legend>
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl<Color>
                ariaLabel="Your colour"
                value={color}
                onChange={setColor}
                options={[
                  { value: 'w', label: 'White' },
                  { value: 'b', label: 'Black' },
                ]}
              />
              <div className="flex items-center gap-2">
                <span className={`inline-block h-7 w-7 rounded-lg border ${color === 'w' ? 'border-border-strong bg-[#ECEAE3]' : 'border-border bg-transparent'}`} aria-hidden />
                <span className={`inline-block h-7 w-7 rounded-lg border ${color === 'b' ? 'border-border-strong bg-[#12141C]' : 'border-border bg-transparent'}`} aria-hidden />
              </div>
            </div>
          </fieldset>

          {error ? (
            <Alert tone="danger" className="mt-4" title="Check this PGN">
              {error}
            </Alert>
          ) : null}

          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="inline-flex items-center gap-1.5 text-xs text-muted">
              <Lock className="size-3.5" aria-hidden />
              Saved under {username ? <span className="font-mono text-text">@{username}</span> : <span className="font-mono text-text">local</span>}
            </p>
            <Button type="submit" variant="primary" size="lg" loading={saving} disabled={!preview.ok || saving}>
              Review this game
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </div>
        </form>

        <aside className="space-y-4">
          <Card className="p-5">
            <div className="flex items-start gap-3">
              <Pip state={preview.ok ? 'point' : pgn ? 'thinking' : 'idle'} className="h-16! w-16!" />
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold">{preview.ok ? 'Looks like a game' : pgn ? 'Hmm, not yet' : 'Waiting for a PGN'}</h2>
                <p className="mt-1 text-sm text-muted">{preview.message}</p>
              </div>
            </div>
            {preview.ok ? (
              <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Moves</dt>
                  <dd className="font-mono text-text">{preview.moves} plies</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Opening</dt>
                  <dd className="max-w-[60%] truncate text-right text-text" title={preview.opening}>
                    {preview.opening}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Time class</dt>
                  <dd className="text-text capitalize">{preview.timeClass}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Your result</dt>
                  <dd>
                    {(() => {
                      const game = buildStoredGameFromPgn({ id: 'preview', pgn, userColor: color, userKey: 'local' });
                      return (
                        <Badge tone={game.result === 'win' ? 'good' : game.result === 'loss' ? 'danger' : 'neutral'} pixel>
                          {game.result === 'win' ? 'Win' : game.result === 'loss' ? 'Loss' : 'Draw'}
                        </Badge>
                      );
                    })()}
                  </dd>
                </div>
              </dl>
            ) : null}
          </Card>

          <Card className="p-5 text-sm text-muted">
            <h3 className="text-sm font-semibold text-text">What happens next</h3>
            <ol className="mt-2 space-y-2 text-[13px]">
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" aria-hidden />
                Stockfish analyses each position on this device.
              </li>
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" aria-hidden />
                You can cancel at any time; progress is saved and resumes later.
              </li>
              <li className="flex gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                Pasted games can&apos;t be looked up again, so they live in this browser — and sync with your account
                when you sign in.
              </li>
            </ol>
            {username ? (
              <p className="mt-3 border-t border-border pt-3 text-xs">
                Looking for your Chess.com games?{' '}
                <Link href={`/u/${encodeURIComponent(username)}`} className="text-accent underline-offset-2 hover:underline">
                  Open your library
                </Link>
                .
              </p>
            ) : (
              <p className="mt-3 border-t border-border pt-3 text-xs">
                <ClipboardPaste className="mr-1 inline size-3.5" aria-hidden />
                Tip: start from the home page with your Chess.com username to load months automatically.
              </p>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
