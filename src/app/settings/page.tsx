'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useEffect, useMemo, useState } from 'react';
import {
  Brain,
  Check,
  Cloud,
  Database,
  Download,
  Eye,
  Gauge,
  Info,
  MessageSquareText,
  Monitor,
  Moon,
  Palette,
  ShieldCheck,
  Sun,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AccountSyncStatus } from '@/features/account/AccountSyncStatus';
import { clearAccountLibrary, clearAccountUserData, setAccountSyncPaused } from '@/features/account/sync';
import { Pip } from '@/components/pip/Pip';
import { Badge, Button, Card, Skeleton } from '@/components/ui/primitives';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/components/ui/cn';
import { analysisVersionFor, SOUND_CONFIG, type AnalysisDepthSetting } from '@/lib/config';
import { repos } from '@/lib/db';
import type { AppSettings, ThemeSetting, Tone } from '@/lib/types';
import { presetPatch, useSettingsStore } from '@/store/settings';
import { soundManager, useSoundStore } from '@/store/sound';
import { pushToast } from '@/store/toast';
import { useUserStore } from '@/store/user';

interface Counts {
  games: number;
  analyses: number;
  puzzles: number;
  userGames: number;
  userPuzzles: number;
}

const TONES: { value: Tone; label: string; description: string; sample: string }[] = [
  { value: 'gentle', label: 'Gentle', description: 'Warm and encouraging — the default.', sample: 'Good try. There was a stronger move here — watch what the knight does next.' },
  { value: 'direct', label: 'Direct', description: 'Straight to the point, no cushioning.', sample: 'There was a stronger move here. Watch what the knight does next.' },
  { value: 'quiet', label: 'Quiet', description: 'Terse. Best when you already know the basics.', sample: 'Stronger move existed. Watch the knight.' },
];

const DEPTHS: { value: AnalysisDepthSetting; label: string; description: string }[] = [
  { value: 'quick', label: 'Quick', description: 'Fastest. 100k nodes quick pass, 500k deep pass.' },
  { value: 'standard', label: 'Standard', description: 'Recommended. 200k nodes quick pass, 1M deep pass.' },
  { value: 'deep', label: 'Deep', description: 'Most thorough. 300k nodes quick pass, 1.5M deep pass.' },
];

const THEMES: { value: ThemeSetting; label: string; icon: typeof Sun }[] = [
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'system', label: 'System', icon: Monitor },
];

export default function SettingsPage() {
  const settings = useSettingsStore((state) => state.settings);
  const hydrated = useSettingsStore((state) => state.hydrated);
  const update = useSettingsStore((state) => state.update);
  const autoplayBlocked = useSoundStore((state) => state.autoplayBlocked);
  const resetSettings = useSettingsStore((state) => state.reset);
  const activeUsername = useUserStore((state) => state.username);
  const activeKey = useUserStore((state) => state.userKey);
  const setUser = useUserStore((state) => state.setUser);
  const { data: session, status: sessionStatus } = useSession();
  const signedIn = sessionStatus === 'authenticated';
  const accountName = session?.user?.username ?? session?.user?.name ?? session?.user?.email ?? 'your account';

  const [counts, setCounts] = useState<Counts | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState(false);
  const [busy, setBusy] = useState<'export' | 'deleteAll' | 'deleteUser' | null>(null);

  async function refreshCounts() {
    try {
      const [games, analyses, puzzles, userGames, userPuzzles] = await Promise.all([
        repos.db.games.count(),
        repos.db.analyses.count(),
        repos.db.puzzles.count(),
        activeUsername ? repos.db.games.where('userKey').equals(activeKey).count() : Promise.resolve(0),
        activeUsername ? repos.db.puzzles.where('userKey').equals(activeKey).count() : Promise.resolve(0),
      ]);
      setCounts({ games, analyses, puzzles, userGames, userPuzzles });
    } catch {
      setCounts({ games: 0, analyses: 0, puzzles: 0, userGames: 0, userPuzzles: 0 });
    }
  }

  useEffect(() => {
    void refreshCounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUsername, activeKey]);

  const version = useMemo(() => analysisVersionFor(settings.depth), [settings.depth]);

  async function patch(value: Partial<AppSettings>) {
    await update(value);
  }

  async function handleExport() {
    setBusy('export');
    try {
      const snapshot = await repos.exportAll();
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `en-passant-export-${stamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      pushToast(`Exported ${snapshot.games.length} games, ${snapshot.analyses.length} analyses and ${snapshot.puzzles.length} puzzles.`, 'success');
    } catch {
      pushToast('Couldn’t export your data. Check that downloads and site storage are allowed.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteAll() {
    setBusy('deleteAll');
    setAccountSyncPaused(true);
    let remoteError: string | null = null;
    try {
      if (signedIn) {
        try {
          await clearAccountLibrary();
        } catch (error) {
          remoteError = error instanceof Error ? error.message : 'The account copy could not be removed.';
        }
      }
      await repos.deleteAll();
      resetSettings();
      setUser('');
      try {
        window.localStorage.removeItem('ep:user');
      } catch {
        // ignore storage restrictions
      }
      setConfirmDeleteAll(false);
      await refreshCounts();
      if (remoteError) {
        pushToast(`Local data was deleted, but the account copy could not be removed: ${remoteError}`, 'error');
      } else if (signedIn) {
        pushToast('All local and account library data was deleted.', 'success');
      } else {
        pushToast('All local data was deleted from this browser.', 'success');
      }
    } catch {
      pushToast('Couldn’t delete everything. Close other tabs of this app and try again.', 'error');
    } finally {
      setAccountSyncPaused(false);
      setBusy(null);
    }
  }

  async function handleDeleteUser() {
    if (!activeUsername) return;
    setBusy('deleteUser');
    setAccountSyncPaused(true);
    let remoteError: string | null = null;
    try {
      if (signedIn) {
        try {
          await clearAccountUserData(activeKey);
        } catch (error) {
          remoteError = error instanceof Error ? error.message : 'The account copy could not be removed.';
        }
      }
      await repos.deleteUserData(activeKey);
      const name = activeUsername;
      setUser('');
      setConfirmDeleteUser(false);
      await refreshCounts();
      if (remoteError) {
        pushToast(`Local data for @${name} was deleted, but the account copy could not be removed: ${remoteError}`, 'error');
      } else if (signedIn) {
        pushToast(`Deleted the saved data for @${name} from this browser and your account.`, 'success');
      } else {
        pushToast(`Deleted the saved data for @${name}.`, 'success');
      }
    } catch {
      pushToast('Couldn’t delete that player’s data. Try again.', 'error');
    } finally {
      setAccountSyncPaused(false);
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">Settings</p>
          <h1 className="mt-1 text-3xl font-semibold text-balance sm:text-4xl">Make it yours</h1>
          <p className="mt-1.5 max-w-xl text-sm text-muted text-pretty">
            By default everything is stored in this browser and works without an account. Sign in to sync your saved
            games, analyses and Passbook across devices; nothing else leaves this browser except the public Chess.com
            requests needed to load your games.
          </p>
        </div>
        <Pip state="idle" size={4} className="hidden sm:block" />
      </div>

      {!hydrated ? (
        <div className="mt-7 space-y-4">
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      ) : (
        <div className="mt-7 space-y-5">
          {/* Appearance */}
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Palette className="size-5 text-accent" aria-hidden />
              Appearance
            </h2>
            <div className="mt-4 space-y-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium">Theme</p>
                  <p className="text-xs text-muted">Dark is the default “night study” palette. System follows your device.</p>
                </div>
                <div className="grid grid-cols-3 gap-2" role="group" aria-label="Theme">
                  {THEMES.map((theme) => {
                    const Icon = theme.icon;
                    const active = settings.theme === theme.value;
                    return (
                      <button
                        key={theme.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => void patch({ theme: theme.value })}
                        className={cn(
                          'flex min-w-[82px] flex-col items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors duration-150',
                          active
                            ? 'border-accent/60 bg-accent-soft text-text ring-1 ring-accent/30'
                            : 'border-border bg-surface-2 text-muted hover:border-border-strong hover:text-text',
                        )}
                      >
                        <Icon className="size-4" aria-hidden />
                        {theme.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <Eye className="size-4 text-muted" aria-hidden />
                    Board coordinates
                  </p>
                  <p className="text-xs text-muted">Show files a–h and ranks 1–8 around the board.</p>
                </div>
                <Switch checked={settings.showCoordinates} onCheckedChange={(value) => void patch({ showCoordinates: value })} ariaLabel="Show board coordinates" />
              </div>

            </div>
          </Card>

          {/* Sound */}
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  {settings.sound ? <Volume2 className="size-5 text-accent" aria-hidden /> : <VolumeX className="size-5 text-muted" aria-hidden />}
                  Sound
                </h2>
                <p className="mt-1 max-w-xl text-sm text-muted text-pretty">
                  Short locally synthesized cues. No audio files are downloaded, so there are no third-party sound
                  licences. Sound never carries meaning on its own.
                </p>
              </div>
              <Switch checked={settings.sound} onCheckedChange={(value) => void patch({ sound: value })} ariaLabel="Master sound" />
            </div>
            {autoplayBlocked ? (
              <p className="mt-3 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">
                Your browser blocked audio until you interact with the page. Click “Preview” or press a key to enable it.
              </p>
            ) : null}
            <div className="mt-4 space-y-4">
              <div>
                <p className="text-sm font-medium">Preset</p>
                <div role="group" aria-label="Sound preset" className="mt-2 grid grid-cols-3 gap-2">
                  {(['balanced', 'quiet', 'off'] as const).map((preset) => {
                    const active = settings.soundPreset === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        aria-pressed={active}
                        onClick={() => void patch(presetPatch(preset))}
                        className={cn(
                          'rounded-xl border px-3 py-2 text-xs font-medium capitalize transition-colors duration-150',
                          active
                            ? 'border-accent/60 bg-accent-soft text-text ring-1 ring-accent/30'
                            : 'border-border bg-surface-2 text-muted hover:border-border-strong hover:text-text',
                        )}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-xs text-muted">
                  <span className="mb-1 flex justify-between">
                    <span>Master volume</span>
                    <span className="font-mono">{Math.round(settings.soundVolume * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.soundVolume}
                    aria-label="Master sound volume"
                    onChange={(event) => void patch({ soundVolume: Number(event.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>
                <label className="block text-xs text-muted">
                  <span className="mb-1 flex justify-between">
                    <span>Board and game</span>
                    <span className="font-mono">{Math.round(settings.gameVolume * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.gameVolume}
                    aria-label="Game sound volume"
                    onChange={(event) => void patch({ gameVolume: Number(event.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>
                <label className="block text-xs text-muted">
                  <span className="mb-1 flex justify-between">
                    <span>Coaching and UI</span>
                    <span className="font-mono">{Math.round(settings.uiVolume * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.uiVolume}
                    aria-label="UI and coaching sound volume"
                    onChange={(event) => void patch({ uiVolume: Number(event.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => void soundManager.preview('piece.move')}>
                  Preview move
                </Button>
                <Button variant="secondary" size="sm" onClick={() => void soundManager.preview('coach.correct')}>
                  Preview correct
                </Button>
                <Button variant="secondary" size="sm" onClick={() => void soundManager.preview('game.checkmate')}>
                  Preview checkmate
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void patch(presetPatch('balanced'))}>
                  Reset sound defaults
                </Button>
              </div>
              <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
                <div>
                  <p className="text-sm font-medium">Reduced sensory mode</p>
                  <p className="text-xs text-muted">
                    Softens sound, drops non-essential cues and suppresses decorative motion. Essential results stay
                    visible as text and icons.
                  </p>
                </div>
                <Switch
                  checked={settings.reducedSensory}
                  onCheckedChange={(value) => void patch({ reducedSensory: value })}
                  ariaLabel="Reduced sensory mode"
                />
              </div>
              <p className="text-[11px] text-muted">
                Sound taxonomy v{SOUND_CONFIG.version} · {SOUND_CONFIG.blocksPerLowPriorityWindow} UI ticks per 250 ms window ·
                Quiet Pip tone keeps coaching narration silent independently of board sounds.
              </p>
            </div>
          </Card>

          {/* Coach */}
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <MessageSquareText className="size-5 text-accent" aria-hidden />
              Coach
            </h2>
            <div className="mt-4 space-y-5">
              <div>
                <p className="text-sm font-medium">Pip&apos;s tone</p>
                <p className="mb-2.5 text-xs text-muted">Changes how sentences are phrased, never what the analysis says.</p>
                <div role="group" aria-label="Coach tone" className="grid gap-2 sm:grid-cols-3">
                  {TONES.map((tone) => {
                    const active = settings.tone === tone.value;
                    return (
                      <button
                        key={tone.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => void patch({ tone: tone.value })}
                        className={cn(
                          'rounded-xl border p-3 text-left transition-colors duration-150',
                          active
                            ? 'border-accent/60 bg-accent-soft ring-1 ring-accent/30'
                            : 'border-border bg-surface-2 hover:border-border-strong',
                        )}
                      >
                        <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                          {tone.label}
                          {active ? <Check className="size-4 text-accent" aria-hidden /> : null}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted">{tone.description}</span>
                        <span className="mt-2 block border-t border-border/70 pt-2 text-[12px] leading-relaxed text-text/85">
                          &ldquo;{tone.sample}&rdquo;
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <Brain className="size-4 text-muted" aria-hidden />
                    Think First
                  </p>
                  <p className="text-xs text-muted">
                    Before Pip explains a turning point, rewind the board and ask what you would play. Hints go idea → piece
                    → square, and the answer is revealed after 3 wrong tries. Turn this off to go straight to explanations.
                  </p>
                </div>
                <Switch checked={settings.thinkFirst} onCheckedChange={(value) => void patch({ thinkFirst: value })} ariaLabel="Think First" />
              </div>
            </div>
          </Card>

          {/* Engine */}
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Gauge className="size-5 text-accent" aria-hidden />
              Stockfish depth
            </h2>
            <p className="mt-1 text-sm text-muted text-pretty">
              Higher depth searches longer and gives sharper answers. It runs on this device, so the only cost is time.
            </p>
            <div role="group" aria-label="Engine depth" className="mt-4 grid gap-2 sm:grid-cols-3">
              {DEPTHS.map((depth) => {
                const active = settings.depth === depth.value;
                return (
                  <button
                    key={depth.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void patch({ depth: depth.value })}
                    className={cn(
                      'rounded-xl border p-3 text-left transition-colors duration-150',
                      active
                        ? 'border-accent/60 bg-accent-soft ring-1 ring-accent/30'
                        : 'border-border bg-surface-2 hover:border-border-strong',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                      {depth.label}
                      {active ? <Check className="size-4 text-accent" aria-hidden /> : null}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">{depth.description}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-3 flex items-start gap-1.5 text-xs text-muted">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Cached analyses are tied to the depth and coach rules (v{version}). Changing depth marks older analyses for a
              refresh when you open them; nothing is deleted.
            </p>
          </Card>

          {/* Account */}
          <Card className="p-5" data-testid="settings-account">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  <UserRound className="size-5 text-accent" aria-hidden />
                  Account &amp; sync
                </h2>
                <p className="mt-1 max-w-xl text-sm text-muted text-pretty">
                  An account is optional. When you are signed in, your games, analyses and Passbook sync with your
                  account; Settings and device preferences stay local.
                </p>
              </div>
              {signedIn ? (
                <Badge tone="good">
                  <Cloud className="size-3" aria-hidden />
                  Signed in
                </Badge>
              ) : (
                <Badge tone="muted">Signed out</Badge>
              )}
            </div>
            {signedIn ? (
              <div className="mt-4 space-y-3">
                <p className="text-sm text-text">
                  Signed in as <span className="font-medium">{accountName}</span>
                </p>
                <AccountSyncStatus />
                <Link href="/account" className="inline-flex">
                  <Button variant="secondary" size="sm">
                    Open your saved games
                  </Button>
                </Link>
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-2/40 p-3.5">
                <p className="text-xs leading-relaxed text-muted">
                  You are playing locally. Sign in to keep your saved games and analyses with your account and open them
                  on another device.
                </p>
                <Link href="/login?callbackUrl=%2Fsettings" data-testid="settings-signin">
                  <Button variant="primary" size="sm">
                    Sign in
                  </Button>
                </Link>
              </div>
            )}
          </Card>

          {/* Data */}
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  <Database className="size-5 text-accent" aria-hidden />
                  Your data
                </h2>
                <p className="mt-1 max-w-xl text-sm text-muted text-pretty">
                  Games, analyses, Passbook puzzles, lesson notes, replay attempts, weekly goals and settings live in IndexedDB in this browser (with an optional synced copy under your account for library data). Export gives you a single JSON file you can keep or inspect.
                </p>
              </div>
              <Badge tone="good">
                <ShieldCheck className="size-3" aria-hidden />
                On this device
              </Badge>
            </div>

            <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-border bg-surface-2/50 p-3">
                <dt className="text-[11px] tracking-wide text-muted uppercase">Games</dt>
                <dd className="mt-0.5 font-mono text-2xl font-semibold">{counts ? counts.games : '—'}</dd>
              </div>
              <div className="rounded-xl border border-border bg-surface-2/50 p-3">
                <dt className="text-[11px] tracking-wide text-muted uppercase">Analyses</dt>
                <dd className="mt-0.5 font-mono text-2xl font-semibold">{counts ? counts.analyses : '—'}</dd>
              </div>
              <div className="rounded-xl border border-border bg-surface-2/50 p-3">
                <dt className="text-[11px] tracking-wide text-muted uppercase">Puzzles</dt>
                <dd className="mt-0.5 font-mono text-2xl font-semibold">{counts ? counts.puzzles : '—'}</dd>
              </div>
            </dl>

            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void handleExport()} loading={busy === 'export'} disabled={busy !== null}>
                <Download className="size-4" aria-hidden />
                Export everything as JSON
              </Button>
            </div>

            <div className="mt-5 space-y-3 border-t border-border pt-4">
              {activeUsername ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-2/40 p-3.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">Data for @{activeUsername}</p>
                    <p className="text-xs text-muted">
                      {counts ? `${counts.userGames} ${counts.userGames === 1 ? 'game' : 'games'} and ${counts.userPuzzles} ${counts.userPuzzles === 1 ? 'puzzle' : 'puzzles'}` : '…'} saved under this player.
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setConfirmDeleteUser(true)} disabled={busy !== null}>
                    <Trash2 className="size-3.5" aria-hidden />
                    Delete player data
                  </Button>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/25 bg-danger-soft p-3.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-text">Delete everything</p>
                  <p className="text-xs text-muted">
                    Removes all games, analyses, puzzles, notes, replay attempts, weekly goals, profiles and settings from this browser{signedIn ? ' and removes the library copy saved to your account' : ''}. This can&apos;t be undone.
                  </p>
                </div>
                <Button variant="danger" size="sm" onClick={() => setConfirmDeleteAll(true)} disabled={busy !== null}>
                  <Trash2 className="size-3.5" aria-hidden />
                  Delete all data
                </Button>
              </div>
            </div>
          </Card>

          <p className="pb-4 text-center text-xs text-muted">
            Read more <Link href="/about" className="text-accent underline-offset-2 hover:underline">about the project, licences and credits</Link>.
          </p>
        </div>
      )}

      <Dialog open={confirmDeleteAll} onOpenChange={setConfirmDeleteAll}>
        <DialogContent
          title="Delete everything stored in this browser?"
          description="All games, analyses, Passbook puzzles, lesson notes, replay attempts, weekly goals, profiles and settings will be removed from this device. If you are signed in, the library copy saved to your account is removed too. Exported files are not affected."
        >
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmDeleteAll(false)} disabled={busy === 'deleteAll'}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void handleDeleteAll()} loading={busy === 'deleteAll'}>
              <Trash2 className="size-4" aria-hidden />
              Yes, delete everything
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDeleteUser} onOpenChange={setConfirmDeleteUser}>
        <DialogContent
          title={activeUsername ? `Delete data for @${activeUsername}?` : 'Delete player data?'}
          description={`This removes this player’s games, analyses and Passbook puzzles from this browser${signedIn ? ' and removes the matching library rows from your account' : ''}. Other players and settings stay.`}
        >
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmDeleteUser(false)} disabled={busy === 'deleteUser'}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void handleDeleteUser()} loading={busy === 'deleteUser'}>
              <Trash2 className="size-4" aria-hidden />
              Delete player data
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
