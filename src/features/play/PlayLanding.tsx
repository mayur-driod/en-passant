'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useState } from 'react';
import { ArrowRight, Clock3, Copy, ShieldCheck, Users } from 'lucide-react';
import { Alert, Badge, Button, Card, Input, Label, Select, SegmentedControl } from '@/components/ui/primitives';
import { Pip } from '@/components/pip/Pip';
import { MULTIPLAYER_CONFIG, type ColourAssignment, type TimeControlPreset } from '@/lib/config';
import { createRoomRequest, extractInviteCode, joinRoomRequest, storeRoomInvite, storeRoomToken } from './api';

const TIME_OPTIONS: TimeControlPreset[] = ['untimed', '5+0', '10+0', '10+5'];

export function PlayLanding() {
  const router = useRouter();
  const { data: session } = useSession();
  const signedInName = session?.user?.username ?? session?.user?.name ?? '';
  const [createName, setCreateName] = useState<string | null>(null);
  const [timeControl, setTimeControl] = useState<TimeControlPreset>('10+0');
  const [colourChoice, setColourChoice] = useState<ColourAssignment>('white');
  const [mediaDefault, setMediaDefault] = useState<'off' | 'audio' | 'video'>('off');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [joinCode, setJoinCode] = useState('');
  const [joinName, setJoinName] = useState<string | null>(null);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const createNameValue = createName ?? signedInName;
  const joinNameValue = joinName ?? signedInName;

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (createBusy) return;
    setCreateError(null);
    setCreateBusy(true);
    try {
      const created = await createRoomRequest({
        displayName: createNameValue.trim(),
        timeControl,
        colourChoice,
        mediaDefault,
      });
      storeRoomToken(created.roomId, created.token);
      storeRoomInvite(created.roomId, created.inviteUrl);
      router.push(`/play/room/${encodeURIComponent(created.roomId)}`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Could not create the room.');
      setCreateBusy(false);
    }
  }

  async function handleJoin(event: React.FormEvent) {
    event.preventDefault();
    if (joinBusy) return;
    setJoinError(null);
    setJoinBusy(true);
    try {
      const code = extractInviteCode(joinCode);
      if (!code) {
        setJoinError('Paste an invite link or code first.');
        setJoinBusy(false);
        return;
      }
      const joined = await joinRoomRequest(code, joinNameValue.trim());
      storeRoomToken(joined.roomId, joined.token);
      router.push(`/play/room/${encodeURIComponent(joined.roomId)}`);
    } catch (error) {
      setJoinError(error instanceof Error ? error.message : 'Could not join that room.');
      setJoinBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">Play Together</p>
          <h1 className="mt-2 font-display text-3xl font-semibold text-balance sm:text-4xl">
            Play a friend. Talk it through. Learn together.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted text-pretty">
            Create a private two-player chess room, share a one-time invite, play a server-timed game, then review the
            same position together with verified coaching. Audio and video are optional — the board and clocks work
            without them. Clocks start when White makes the first move.
          </p>
        </div>
        <Pip state="cheer" className="h-20! w-20!" />
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <Users className="size-5 text-accent" aria-hidden />
          <h2 className="mt-2 text-sm font-semibold">Invite-only, two players</h2>
          <p className="mt-1 text-xs text-muted text-pretty">
            No public room list or matchmaking. Guests join with a display name and a one-time code; signing in is optional.
          </p>
        </Card>
        <Card className="p-4">
          <Clock3 className="size-5 text-accent" aria-hidden />
          <h2 className="mt-2 text-sm font-semibold">Server-authoritative chess</h2>
          <p className="mt-1 text-xs text-muted text-pretty">
            Moves, colours, clocks and results come from the server. Clocks start after White&apos;s first move and keep running if someone disconnects.
          </p>
        </Card>
        <Card className="p-4">
          <ShieldCheck className="size-5 text-accent" aria-hidden />
          <h2 className="mt-2 text-sm font-semibold">Media is optional</h2>
          <p className="mt-1 text-xs text-muted text-pretty">
            Camera and microphone are off by default and never requested on this page. Leaving the call never affects the
            game. Nothing is recorded.
          </p>
        </Card>
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-2 lg:items-start">
        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Create a room</h2>
            <Badge tone="accent">Host</Badge>
          </div>
          <form className="mt-4 space-y-4" onSubmit={(event) => void handleCreate(event)}>
            <div>
              <Label htmlFor="host-name">Your display name</Label>
              <Input
                id="host-name"
                data-testid="host-name"
                value={createNameValue}
                onChange={(event) => setCreateName(event.target.value)}
                placeholder="e.g. Alex"
                maxLength={MULTIPLAYER_CONFIG.maxDisplayNameLength}
                autoComplete="nickname"
                className="mt-1.5"
                required
              />
              <p className="mt-1 text-[11px] text-muted">2–24 characters. Only your guest sees it.</p>
            </div>
            <div>
              <p className="text-sm font-medium">Time control</p>
              <SegmentedControl
                className="mt-2"
                ariaLabel="Time control"
                value={timeControl}
                onChange={(value) => setTimeControl(value as TimeControlPreset)}
                options={TIME_OPTIONS.map((value) => ({
                  value,
                  label: MULTIPLAYER_CONFIG.timeControls[value].label,
                }))}
              />
              <p className="mt-1 text-[11px] text-muted">
                {timeControl === 'untimed'
                  ? 'Untimed: no countdown and no timeout. Turn order is still enforced.'
                  : `${MULTIPLAYER_CONFIG.timeControls[timeControl].label}: each side starts with ${MULTIPLAYER_CONFIG.timeControls[timeControl].label.split('+')[0]} minutes${
                      MULTIPLAYER_CONFIG.timeControls[timeControl].incrementMs > 0
                        ? ` and gets +${MULTIPLAYER_CONFIG.timeControls[timeControl].incrementMs / 1000}s per move`
                        : ', no increment'
                    }.`}
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="colour-choice">Your colour</Label>
                <Select
                  id="colour-choice"
                  data-testid="colour-choice"
                  className="mt-1.5 w-full"
                  value={colourChoice}
                  onChange={(event) => setColourChoice(event.target.value as ColourAssignment)}
                >
                  <option value="white">White</option>
                  <option value="black">Black</option>
                  <option value="random">Random (resolved now)</option>
                </Select>
                <p className="mt-1 text-[11px] text-muted">Assignment is fixed when the room is created.</p>
              </div>
              <div>
                <Label htmlFor="media-default">Call preference</Label>
                <Select
                  id="media-default"
                  data-testid="media-default"
                  className="mt-1.5 w-full"
                  value={mediaDefault}
                  onChange={(event) => setMediaDefault(event.target.value as 'off' | 'audio' | 'video')}
                >
                  <option value="off">Start cameras off</option>
                  <option value="audio">Audio first</option>
                  <option value="video">Video first</option>
                </Select>
                <p className="mt-1 text-[11px] text-muted">A reminder only — devices still need your explicit action.</p>
              </div>
            </div>
            {createError ? (
              <Alert tone="danger" className="text-xs">
                {createError}
              </Alert>
            ) : null}
            <Button
              type="submit"
              variant="primary"
              loading={createBusy}
              disabled={createNameValue.trim().length < 2}
              data-testid="create-room-submit"
            >
              Create private room
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </form>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Join with an invite</h2>
            <Badge tone="muted">Guest</Badge>
          </div>
          <form className="mt-4 space-y-4" onSubmit={(event) => void handleJoin(event)}>
            <div>
              <Label htmlFor="join-code">Invite link or code</Label>
              <Input
                id="join-code"
                data-testid="join-code"
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value)}
                placeholder="Paste the invite link or code"
                autoComplete="off"
                className="mt-1.5"
                required
              />
            </div>
            <div>
              <Label htmlFor="join-display-name">Display name in the room</Label>
              <Input
                id="join-display-name"
                data-testid="join-display-name"
                value={joinNameValue}
                onChange={(event) => setJoinName(event.target.value)}
                placeholder="e.g. Sam"
                maxLength={MULTIPLAYER_CONFIG.maxDisplayNameLength}
                autoComplete="nickname"
                className="mt-1.5"
                required
              />
              <p className="mt-1 text-[11px] text-muted">2–24 characters. No account is created.</p>
            </div>
            {joinError ? (
              <Alert tone="danger" className="text-xs">
                {joinError}
              </Alert>
            ) : null}
            <Button
              type="submit"
              variant="secondary"
              loading={joinBusy}
              disabled={joinNameValue.trim().length < 2 || joinCode.trim().length < 8}
              data-testid="join-room-submit"
            >
              Join room
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </form>
          <div className="mt-5 rounded-xl border border-border bg-surface-2/50 p-3 text-xs leading-relaxed text-muted">
            <p className="font-medium text-text">Your games are yours</p>
            <p className="mt-1">
              Without an account, imported games and your Passbook stay in this browser. Play Together rooms and their
              finished games are stored on the server for up to {MULTIPLAYER_CONFIG.roomExpiryHours} hours. Finished games
              can be imported into your library for full review, and signed-in players sync their library to their
              account.
            </p>
            <p className="mt-2">
              <Copy className="mr-1 inline size-3" aria-hidden />
              Invite codes are high entropy, stored hashed and rate-limited. Never share your room access link publicly.
            </p>
          </div>
          <p className="mt-3 text-xs text-muted">
            Prefer playing alone? <Link href="/" className="text-accent underline-offset-2 hover:underline">Review your own games</Link> or{' '}
            <Link href="/train" className="text-accent underline-offset-2 hover:underline">train Passbook</Link>.
          </p>
        </Card>
      </div>
    </div>
  );
}
