'use client';

import { CloudCheck, CloudOff, RefreshCw } from 'lucide-react';
import { Badge, Button } from '@/components/ui/primitives';
import { syncAccountLibrary } from './sync';
import { useAccountSyncStore } from '@/store/account-sync';

function formatSyncedAt(timestamp: number | null): string {
  if (!timestamp) return 'Not synced yet';
  const date = new Date(timestamp);
  const secondsAgo = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (secondsAgo < 45) return 'Synced just now';
  if (secondsAgo < 3600) return `Synced ${Math.round(secondsAgo / 60)} min ago`;
  return `Synced ${date.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' })}`;
}

/**
 * Shared account-sync status row for the account library and Settings.
 * Shows progress, last sync time, counts and a manual retry/sync action.
 */
export function AccountSyncStatus({ compact = false }: { compact?: boolean }) {
  const status = useAccountSyncStore((state) => state.status);
  const lastSyncedAt = useAccountSyncStore((state) => state.lastSyncedAt);
  const error = useAccountSyncStore((state) => state.error);
  const counts = useAccountSyncStore((state) => state.counts);

  const tone = status === 'synced' ? 'good' : status === 'error' ? 'danger' : status === 'syncing' ? 'accent' : 'muted';
  const label =
    status === 'syncing'
      ? 'Syncing…'
      : status === 'synced'
        ? 'Saved to your account'
        : status === 'error'
          ? 'Sync needs attention'
          : status === 'unauthenticated'
            ? 'Signed out'
            : 'Waiting to sync';

  return (
    <div
      data-testid="account-sync-status"
      data-status={status}
      className={compact ? 'flex flex-wrap items-center justify-between gap-2' : 'rounded-xl border border-border bg-surface-2/40 p-3.5'}
    >
      <div className="flex min-w-0 items-start gap-3">
        <span
          className={
            status === 'error'
              ? 'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-danger-soft text-danger'
              : 'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-good-soft text-good'
          }
        >
          {status === 'error' ? <CloudOff className="size-4" aria-hidden /> : <CloudCheck className="size-4" aria-hidden />}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-text">Account sync</span>
            <Badge tone={tone}>{label}</Badge>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {status === 'error'
              ? (error ?? 'Could not sync your library. Check your connection and try again.')
              : counts
                ? `${formatSyncedAt(lastSyncedAt)} · ${counts.games} ${counts.games === 1 ? 'game' : 'games'}, ${counts.analyses} ${counts.analyses === 1 ? 'analysis' : 'analyses'}, ${counts.puzzles} ${counts.puzzles === 1 ? 'puzzle' : 'puzzles'}.`
                : 'Games, analyses and Passbook puzzles sync when you sign in.'}
          </p>
        </div>
      </div>
      <Button
        variant={status === 'error' ? 'primary' : 'secondary'}
        size="sm"
        className="shrink-0"
        loading={status === 'syncing'}
        disabled={status === 'syncing'}
        onClick={() => void syncAccountLibrary({ forcePush: true })}
        data-testid="account-sync-now"
      >
        <RefreshCw className="size-3.5" aria-hidden />
        {status === 'error' ? 'Retry sync' : 'Sync now'}
      </Button>
    </div>
  );
}
