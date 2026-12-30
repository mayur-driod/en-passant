'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Camera, CameraOff, Mic, MicOff, Phone, PhoneOff, Volume2 } from 'lucide-react';
import { Alert, Badge, Button, Card, Select } from '@/components/ui/primitives';
import { createMediaProvider } from '@/media/livekit';
import { initialMediaSnapshot, type MediaParticipantView } from '@/media/types';
import { roomApi } from './api';

const INITIAL_SNAPSHOT = initialMediaSnapshot();

type MediaTokenResponse =
  | {
      configured: true;
      url: string;
      token: string;
      roomName: string;
      expiresAt: number;
      canPublish: boolean;
      canSubscribe: boolean;
    }
  | { configured: false; reason: string };

function MediaVideoTile({
  participant,
  provider,
}: {
  participant: MediaParticipantView;
  provider: ReturnType<typeof createMediaProvider>;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (participant.cameraEnabled) provider.attachVideo(participant.identity, videoRef.current);
    return () => {
      if (participant.cameraEnabled) provider.attachVideo(participant.identity, null);
    };
  }, [participant.cameraEnabled, participant.identity, provider]);

  const initials = participant.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <li className="relative overflow-hidden rounded-xl border border-border bg-surface-2">
      <div className="relative aspect-video w-full bg-[#1c1916]">
        {participant.cameraEnabled ? (
          <video
            ref={videoRef}
            className="h-full w-full object-cover"
            autoPlay
            playsInline
            muted={participant.isLocal}
            aria-label={`${participant.name} camera`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-surface font-display text-base font-semibold text-muted">
              {initials || '?'}
            </span>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/70 to-transparent px-2 py-1.5 text-[11px] text-white">
          <span className="truncate font-medium">
            {participant.name}
            {participant.isLocal ? ' (you)' : ''}
          </span>
          <span className="inline-flex items-center gap-1" aria-label={participant.micEnabled ? 'Microphone on' : 'Microphone muted'}>
            {participant.micEnabled ? <Mic className="size-3.5" aria-hidden /> : <MicOff className="size-3.5" aria-hidden />}
          </span>
        </div>
      </div>
    </li>
  );
}

export function MediaCallPanel({
  roomId,
  token,
  displayName,
}: {
  roomId: string;
  token: string;
  displayName: string;
}) {
  const [provider] = useState(() => createMediaProvider());
  const subscribe = useCallback((listener: () => void) => provider.subscribe(listener), [provider]);
  const getSnapshot = useCallback(() => provider.getSnapshot(), [provider]);
  const media = useSyncExternalStore(subscribe, getSnapshot, () => INITIAL_SNAPSHOT);
  const [busy, setBusy] = useState(false);
  const [audioOnly, setAudioOnly] = useState(false);

  const local = media.participants.find((participant) => participant.isLocal);
  const micEnabled = Boolean(local?.micEnabled);
  const cameraEnabled = Boolean(local?.cameraEnabled);

  async function joinCall() {
    if (busy) return;
    setBusy(true);
    try {
      const response = await roomApi<MediaTokenResponse>(`/api/rooms/${encodeURIComponent(roomId)}/media-token`, {
        method: 'POST',
        token,
      });
      if (!response.configured) {
        provider.setUnavailable(response.reason);
        return;
      }
      await provider.connect({
        url: response.url,
        token: response.token,
        roomName: response.roomName,
        displayName,
        audioOnly,
      });
    } catch (error) {
      provider.setUnavailable(error instanceof Error ? error.message : 'Audio and video are unavailable right now.');
    } finally {
      setBusy(false);
    }
  }

  const statusLabel =
    media.state === 'disabled'
      ? 'Not connected'
      : media.state === 'connecting'
        ? 'Connecting…'
        : media.state === 'reconnecting'
          ? 'Reconnecting media…'
          : media.state === 'failed'
            ? 'Media unavailable'
            : media.quality === 'poor'
              ? 'Connected · poor connection'
              : 'Connected';

  return (
    <Card className="p-4" data-testid="media-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Volume2 className="size-4 text-accent" aria-hidden />
          Call (optional)
        </h2>
        <Badge tone={media.state === 'connected' ? 'good' : media.state === 'failed' ? 'warning' : 'muted'}>{statusLabel}</Badge>
      </div>
      <p className="mt-1 text-xs text-muted text-pretty">
        Audio and video are optional. Your camera and microphone stay off until you connect and enable them. Leaving the
        call never resigns, pauses the clock, or leaves the chess room.
      </p>
      {media.error ? (
        <Alert tone="warning" className="mt-2 text-xs">
          {media.error}
        </Alert>
      ) : null}

      {media.state === 'disabled' || media.state === 'failed' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" onClick={() => void joinCall()} loading={busy}>
            <Phone className="size-3.5" aria-hidden />
            {media.state === 'failed' ? 'Retry call' : 'Join call'}
          </Button>
          <label className="inline-flex items-center gap-1.5 text-xs text-muted">
            <input
              type="checkbox"
              checked={audioOnly}
              onChange={(event) => setAudioOnly(event.target.checked)}
              className="accent-[var(--accent)]"
            />
            Audio-only mode
          </label>
        </div>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant={micEnabled ? 'secondary' : 'primary'}
              size="sm"
              onClick={() => void provider.setMicrophoneEnabled(!micEnabled)}
              aria-pressed={micEnabled}
            >
              {micEnabled ? <Mic className="size-3.5" aria-hidden /> : <MicOff className="size-3.5" aria-hidden />}
              {micEnabled ? 'Mute mic' : 'Enable mic'}
            </Button>
            <Button
              variant={cameraEnabled ? 'secondary' : 'primary'}
              size="sm"
              onClick={() => void provider.setCameraEnabled(!cameraEnabled)}
              aria-pressed={cameraEnabled}
              disabled={audioOnly}
            >
              {cameraEnabled ? <Camera className="size-3.5" aria-hidden /> : <CameraOff className="size-3.5" aria-hidden />}
              {cameraEnabled ? 'Turn camera off' : 'Enable camera'}
            </Button>
            <Button
              variant={audioOnly ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => {
                const next = !audioOnly;
                setAudioOnly(next);
                void provider.setAudioOnly(next);
              }}
              aria-pressed={audioOnly}
            >
              Audio-only
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void provider.disconnect()}>
              <PhoneOff className="size-3.5" aria-hidden />
              Leave call
            </Button>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="block text-[11px] text-muted">
              Microphone
              <Select
                className="mt-1 w-full text-xs"
                value={media.selectedAudioInput ?? ''}
                onChange={(event) => {
                  const deviceId = event.target.value;
                  if (deviceId) void provider.switchDevice('audioinput', deviceId);
                }}
                aria-label="Microphone device"
              >
                {media.audioInputs.length === 0 ? <option value="">Default microphone</option> : null}
                {media.audioInputs.map((device, index) => (
                  <option key={device.deviceId || index} value={device.deviceId}>
                    {device.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block text-[11px] text-muted">
              Camera
              <Select
                className="mt-1 w-full text-xs"
                value={media.selectedVideoInput ?? ''}
                onChange={(event) => {
                  const deviceId = event.target.value;
                  if (deviceId) void provider.switchDevice('videoinput', deviceId);
                }}
                disabled={audioOnly}
                aria-label="Camera device"
              >
                {media.videoInputs.length === 0 ? <option value="">Default camera</option> : null}
                {media.videoInputs.map((device, index) => (
                  <option key={device.deviceId || index} value={device.deviceId}>
                    {device.label}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          {media.participants.length > 0 ? (
            <ul className="mt-3 grid grid-cols-2 gap-2" aria-label="Call participants">
              {media.participants.map((participant) => (
                <MediaVideoTile key={participant.identity} participant={participant} provider={provider} />
              ))}
            </ul>
          ) : null}
        </>
      )}
    </Card>
  );
}
