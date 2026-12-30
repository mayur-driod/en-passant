'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AudioLines,
  Camera,
  CameraOff,
  ChevronDown,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Settings2,
  Signal,
  SignalLow,
  Users,
  Video,
  Volume2,
} from 'lucide-react';
import { Alert, Badge, Button, Card, Select } from '@/components/ui/primitives';
import { cn } from '@/components/ui/cn';
import type { MediaDefault } from '@/lib/multiplayer/schema';
import { createMediaProvider } from '@/media/livekit';
import { friendlyPreviewError, requestCameraPreview, stopMediaStream } from '@/media/preview';
import { initialMediaSnapshot, type MediaParticipantView } from '@/media/types';
import { roomApi } from './api';

const INITIAL_SNAPSHOT = initialMediaSnapshot();

/**
 * One call provider per tab, shared across the room's lobby and game phases so
 * joining the call before the game starts never drops the connection. The
 * provider is created lazily on first mount and released by the room page.
 */
let panelProvider: ReturnType<typeof createMediaProvider> | null = null;

function getPanelProvider(): ReturnType<typeof createMediaProvider> {
  if (!panelProvider) panelProvider = createMediaProvider();
  return panelProvider;
}

/**
 * Disconnect the shared call when the room page is left, so no microphone or
 * camera track outlives the room. Chess state is server-owned and unaffected.
 */
export async function releaseMediaCall(): Promise<void> {
  const provider = panelProvider;
  panelProvider = null;
  if (provider) await provider.disconnect();
}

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

function initialsFor(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

function CallControl({
  label,
  onClick,
  pressed,
  disabled,
  danger = false,
  testId,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  danger?: boolean;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      data-testid={testId}
      className="group flex min-w-[58px] flex-col items-center gap-1 rounded-xl px-1 py-1 text-[10px] font-medium text-muted transition-colors hover:bg-surface-3/60 hover:text-text disabled:pointer-events-none disabled:opacity-45"
    >
      <span
        className={cn(
          'inline-flex size-10 items-center justify-center rounded-full transition-all duration-150',
          danger
            ? 'bg-danger text-white shadow-[0_8px_18px_-8px_var(--danger)] hover:brightness-110'
            : pressed
              ? 'bg-text text-bg'
              : 'bg-surface-3 text-text group-hover:bg-surface-3/80',
        )}
      >
        {children}
      </span>
      <span className="max-w-[68px] truncate">{label}</span>
    </button>
  );
}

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

  return (
    <li className="relative overflow-hidden rounded-xl border border-white/10 bg-[#11151f]">
      <div className="relative aspect-[4/3] w-full">
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-white/10 font-display text-sm font-semibold text-white/80">
            {initialsFor(participant.name)}
          </span>
        </div>
        {participant.cameraEnabled ? (
          <video
            ref={videoRef}
            className={cn('absolute inset-0 h-full w-full object-cover', participant.isLocal && '-scale-x-100')}
            autoPlay
            playsInline
            muted={participant.isLocal}
            aria-label={`${participant.name} camera`}
          />
        ) : null}
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2 py-1.5 text-[11px] text-white">
          <span className="truncate font-medium">
            {participant.name}
            {participant.isLocal ? ' (you)' : ''}
          </span>
          <span
            className={cn(
              'inline-flex size-5 shrink-0 items-center justify-center rounded-full',
              participant.micEnabled ? 'bg-white/15 text-white' : 'bg-danger/85 text-white',
            )}
            aria-label={participant.micEnabled ? 'Microphone on' : 'Microphone muted'}
            title={participant.micEnabled ? 'Microphone on' : 'Microphone muted'}
          >
            {participant.micEnabled ? <Mic className="size-3" aria-hidden /> : <MicOff className="size-3" aria-hidden />}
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
  initialPreference = 'off',
}: {
  roomId: string;
  token: string;
  displayName: string;
  initialPreference?: MediaDefault;
}) {
  const [provider] = useState(getPanelProvider);
  const subscribe = useCallback((listener: () => void) => provider.subscribe(listener), [provider]);
  const getSnapshot = useCallback(() => provider.getSnapshot(), [provider]);
  const media = useSyncExternalStore(subscribe, getSnapshot, () => INITIAL_SNAPSHOT);

  const [busy, setBusy] = useState(false);
  // Privacy first: devices stay off until the player explicitly turns them on.
  const [micOn, setMicOn] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [audioOnly, setAudioOnly] = useState(initialPreference === 'audio');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [lobbyAudioId, setLobbyAudioId] = useState<string | null>(null);
  const [lobbyVideoId, setLobbyVideoId] = useState<string | null>(null);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  const inCall =
    media.state === 'connecting' || media.state === 'connected' || media.state === 'reconnecting';
  const local = media.participants.find((participant) => participant.isLocal);
  const micEnabled = Boolean(local?.micEnabled);
  const cameraEnabled = Boolean(local?.cameraEnabled);
  const participantCount = media.participants.length;

  const selectedAudioId = lobbyAudioId ?? media.selectedAudioInput ?? '';
  const selectedVideoId = lobbyVideoId ?? media.selectedVideoInput ?? '';

  useEffect(() => {
    void provider.refreshDevices();
  }, [provider]);

  // Camera preview lives only while the lobby is visible and the camera toggle is on.
  useEffect(() => {
    if (inCall || !cameraOn || audioOnly) {
      setPreviewStream(null);
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    setPreviewError(null);
    requestCameraPreview(selectedVideoId || null)
      .then((next) => {
        if (cancelled) {
          stopMediaStream(next);
          return;
        }
        stream = next;
        setPreviewStream(next);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setPreviewError(friendlyPreviewError(error));
        setCameraOn(false);
      });
    return () => {
      cancelled = true;
      stopMediaStream(stream);
      setPreviewStream(null);
    };
  }, [inCall, cameraOn, audioOnly, selectedVideoId]);

  useEffect(() => {
    const element = previewVideoRef.current;
    if (!element) return;
    element.srcObject = previewStream;
    if (previewStream) void element.play().catch(() => undefined);
    return () => {
      if (element.srcObject === previewStream) element.srcObject = null;
    };
  }, [previewStream, cameraOn, inCall]);

  function resetLobbyState() {
    setMicOn(false);
    setCameraOn(false);
    setAudioOnly(initialPreference === 'audio');
    setPreviewError(null);
    setSettingsOpen(false);
    setLobbyAudioId(null);
    setLobbyVideoId(null);
  }

  async function joinCall() {
    if (busy) return;
    setBusy(true);
    setPreviewError(null);
    try {
      const response = await roomApi<MediaTokenResponse>(`/api/rooms/${encodeURIComponent(roomId)}/media-token`, {
        method: 'POST',
        token,
      });
      if (!response.configured) {
        provider.setUnavailable(response.reason);
        return;
      }
      // Release the preview camera before LiveKit opens the call tracks.
      stopMediaStream(previewStream);
      setPreviewStream(null);
      await provider.connect({
        url: response.url,
        token: response.token,
        roomName: response.roomName,
        displayName,
        audioOnly,
        microphoneEnabled: micOn,
        cameraEnabled: cameraOn && !audioOnly,
        audioInputId: selectedAudioId || null,
        videoInputId: selectedVideoId || null,
      });
    } catch (error) {
      provider.setUnavailable(error instanceof Error ? error.message : 'Audio and video are unavailable right now.');
    } finally {
      setBusy(false);
    }
  }

  function toggleAudioOnly(next: boolean) {
    setAudioOnly(next);
    if (next) setCameraOn(false);
    if (inCall) void provider.setAudioOnly(next);
  }

  function toggleInCallMic() {
    void provider.setMicrophoneEnabled(!micEnabled);
  }

  function toggleInCallCamera() {
    if (audioOnly) return;
    const next = !cameraEnabled;
    if (next) setAudioOnly(false);
    void provider.setCameraEnabled(next);
  }

  async function leaveCall() {
    await provider.disconnect();
    resetLobbyState();
  }

  const statusTone =
    media.state === 'connected'
      ? media.quality === 'poor'
        ? 'warning'
        : 'good'
      : media.state === 'connecting' || media.state === 'reconnecting'
        ? 'accent'
        : media.state === 'failed'
          ? 'warning'
          : 'muted';

  const statusLabel =
    media.state === 'disabled'
      ? 'Not joined'
      : media.state === 'failed'
        ? 'Unavailable'
        : media.state === 'connecting'
          ? 'Connecting…'
          : media.state === 'reconnecting'
            ? 'Reconnecting…'
            : media.quality === 'poor'
              ? 'Poor connection'
              : 'Connected';

  const preferenceHint =
    initialPreference === 'video' && !audioOnly
      ? 'Room preference: video first. Turn your camera on above when you are ready.'
      : initialPreference === 'audio' || audioOnly
        ? 'Room preference: audio first. Camera stays off in audio-only mode.'
        : null;

  const devicePanel = (
    <div className="mt-3 rounded-xl border border-border bg-surface-2/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium tracking-wide text-muted uppercase">Audio &amp; video devices</p>
        <button
          type="button"
          onClick={() => void provider.refreshDevices()}
          aria-label="Refresh devices"
          title="Refresh devices"
          className="inline-flex size-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-3 hover:text-text"
        >
          <RefreshCw className="size-3.5" aria-hidden />
        </button>
      </div>
      <div className="mt-2 grid gap-2">
        <label className="block text-[11px] text-muted">
          Microphone
          <Select
            className="mt-1 h-9 w-full text-xs"
            value={selectedAudioId}
            onChange={(event) => {
              const deviceId = event.target.value;
              if (inCall) {
                if (deviceId) void provider.switchDevice('audioinput', deviceId);
              } else {
                setLobbyAudioId(deviceId || null);
              }
            }}
            aria-label="Microphone device"
            data-testid="media-mic-device"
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
            className="mt-1 h-9 w-full text-xs"
            value={selectedVideoId}
            onChange={(event) => {
              const deviceId = event.target.value;
              if (inCall) {
                if (deviceId) void provider.switchDevice('videoinput', deviceId);
              } else {
                setLobbyVideoId(deviceId || null);
              }
            }}
            disabled={audioOnly}
            aria-label="Camera device"
            data-testid="media-video-device"
          >
            {media.videoInputs.length === 0 ? <option value="">Default camera</option> : null}
            {media.videoInputs.map((device, index) => (
              <option key={device.deviceId || index} value={device.deviceId}>
                {device.label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface/60 px-3 py-2 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <AudioLines className="size-3.5" aria-hidden />
            Audio-only mode
          </span>
          <input
            type="checkbox"
            checked={audioOnly}
            onChange={(event) => toggleAudioOnly(event.target.checked)}
            className="accent-[var(--accent)]"
            data-testid="media-audio-only"
          />
        </label>
      </div>
    </div>
  );

  return (
    <Card
      className={cn('overflow-hidden transition-shadow', inCall && 'ring-1 ring-good/25')}
      data-testid="media-panel"
      data-state={media.state}
      aria-label="Optional call"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Volume2 className="size-4 text-accent" aria-hidden />
          Call
          <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-medium text-muted">Optional</span>
        </h2>
        <Badge tone={statusTone}>
          {media.state === 'connected' ? (
            media.quality === 'poor' ? (
              <SignalLow className="size-3" aria-hidden />
            ) : (
              <Signal className="size-3" aria-hidden />
            )
          ) : null}
          {statusLabel}
        </Badge>
      </div>

      {!inCall ? (
        /* ── Pre-join lobby (Zoom-style preview & explicit choices) ───────── */
        <div className="p-4 pt-3">
          <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0e15] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <div className="relative aspect-video w-full">
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5">
                <span className="flex size-14 items-center justify-center rounded-full border border-white/10 bg-white/10 font-display text-lg font-semibold text-white/85">
                  {initialsFor(displayName)}
                </span>
                <span className="text-xs font-medium text-white/60">
                  {cameraOn && !audioOnly ? 'Starting camera…' : audioOnly ? 'Audio-only call' : 'Camera is off'}
                </span>
              </div>
              {cameraOn && !audioOnly ? (
                <video
                  ref={previewVideoRef}
                  className="absolute inset-0 h-full w-full -scale-x-100 object-cover"
                  autoPlay
                  playsInline
                  muted
                  aria-label="Camera preview"
                />
              ) : null}
              <span className="absolute top-2.5 left-2.5 rounded-full border border-white/15 bg-black/45 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white/85 uppercase backdrop-blur">
                Preview
              </span>
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent px-3 py-2 text-[11px] text-white">
                <span className="truncate font-medium">
                  {displayName} <span className="text-white/60">(you)</span>
                </span>
                <span className="inline-flex items-center gap-1 text-white/75">
                  {micOn ? <Mic className="size-3.5" aria-hidden /> : <MicOff className="size-3.5" aria-hidden />}
                  {micOn ? 'Mic on' : 'Mic off'}
                </span>
              </div>
            </div>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-muted text-pretty">
            Check your camera and mic before joining. Nothing is enabled until you turn it on, and audio/video is
            completely optional — the board and clocks work without it.
          </p>
          {preferenceHint ? (
            <p className="mt-2 rounded-lg border border-accent/20 bg-accent-soft/60 px-2.5 py-1.5 text-[11px] leading-relaxed text-accent">
              {preferenceHint}
            </p>
          ) : null}

          {media.state === 'failed' || media.error || previewError ? (
            <Alert tone="warning" className="mt-3 text-xs">
              {previewError ?? media.error ?? 'Audio and video are unavailable right now. Chess is unaffected.'}
            </Alert>
          ) : null}

          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMicOn((value) => !value)}
              aria-pressed={micOn}
              data-testid="media-mic-toggle"
              className={cn(
                'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors',
                micOn
                  ? 'border-accent/50 bg-accent-soft text-text'
                  : 'border-border bg-surface-2/50 text-muted hover:border-border-strong hover:text-text',
              )}
            >
              <span className="inline-flex items-center gap-2">
                {micOn ? <Mic className="size-4 text-accent" aria-hidden /> : <MicOff className="size-4" aria-hidden />}
                Microphone
              </span>
              <span className="text-[10px] tracking-wide uppercase">{micOn ? 'On' : 'Off'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (audioOnly) return;
                setCameraOn((value) => !value);
              }}
              aria-pressed={cameraOn}
              disabled={audioOnly}
              data-testid="media-camera-toggle"
              className={cn(
                'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
                cameraOn && !audioOnly
                  ? 'border-accent/50 bg-accent-soft text-text'
                  : 'border-border bg-surface-2/50 text-muted hover:border-border-strong hover:text-text',
              )}
            >
              <span className="inline-flex items-center gap-2">
                {cameraOn && !audioOnly ? (
                  <Camera className="size-4 text-accent" aria-hidden />
                ) : (
                  <CameraOff className="size-4" aria-hidden />
                )}
                Camera
              </span>
              <span className="text-[10px] tracking-wide uppercase">
                {audioOnly ? 'Off' : cameraOn ? 'On' : 'Off'}
              </span>
            </button>
          </div>

          <Button
            variant="primary"
            size="lg"
            className="auth-cta mt-3 w-full rounded-xl font-semibold"
            onClick={() => void joinCall()}
            loading={busy}
            data-testid="media-join-button"
          >
            <Phone className="size-4" aria-hidden />
            {media.state === 'failed' ? 'Try again' : 'Join now'}
          </Button>

          <button
            type="button"
            onClick={() => setSettingsOpen((value) => !value)}
            aria-expanded={settingsOpen}
            className="mt-2.5 flex w-full items-center justify-between rounded-lg px-1 py-1 text-[11px] font-medium text-muted transition-colors hover:text-text"
          >
            <span className="inline-flex items-center gap-1.5">
              <Settings2 className="size-3.5" aria-hidden />
              Audio &amp; video settings
            </span>
            <ChevronDown className={cn('size-3.5 transition-transform', settingsOpen && 'rotate-180')} aria-hidden />
          </button>
          {settingsOpen ? devicePanel : null}

          <p className="mt-3 border-t border-border pt-2.5 text-[11px] leading-relaxed text-muted">
            Joining the call never resigns, pauses the clock, or leaves the chess room.
          </p>
        </div>
      ) : (
        /* ── In-call stage (participant grid + Zoom-style controls) ────────── */
        <div className="p-4 pt-3">
          <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0e15] p-1.5">
            {participantCount === 0 ? (
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 text-white/65">
                <Users className="size-6" aria-hidden />
                <p className="text-xs">{media.state === 'connecting' ? 'Connecting to the call…' : 'Waiting for participants…'}</p>
              </div>
            ) : (
              <ul
                className={cn('grid gap-1.5', participantCount === 1 ? 'grid-cols-1' : 'grid-cols-2')}
                aria-label="Call participants"
              >
                {media.participants.map((participant) => (
                  <MediaVideoTile key={participant.identity} participant={participant} provider={provider} />
                ))}
              </ul>
            )}
            {media.state === 'reconnecting' ? (
              <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
                <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-medium text-white">
                  <RefreshCw className="size-3.5 animate-spin" aria-hidden />
                  Reconnecting media…
                </span>
              </div>
            ) : null}
          </div>

          {media.error ? (
            <Alert tone="warning" className="mt-3 text-xs">
              {media.error}
            </Alert>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn(
                  'size-2 rounded-full',
                  media.state === 'connected' ? (media.quality === 'poor' ? 'bg-warning' : 'bg-good') : 'animate-pulse bg-accent',
                )}
                aria-hidden
              />
              {media.state === 'connected'
                ? `${participantCount} ${participantCount === 1 ? 'person' : 'people'} in call${audioOnly ? ' · audio only' : ''}`
                : statusLabel}
            </span>
            <span className="inline-flex items-center gap-1.5">
              {media.quality === 'poor' ? (
                <>
                  <SignalLow className="size-3.5 text-warning" aria-hidden />
                  Poor connection
                </>
              ) : (
                <>
                  <Video className="size-3.5" aria-hidden />
                  Media is optional
                </>
              )}
            </span>
          </div>

          <div className="mt-3 flex items-start justify-center gap-1 rounded-2xl border border-border bg-surface-2/50 p-2">
            <CallControl
              label={micEnabled ? 'Mute mic' : 'Enable mic'}
              onClick={toggleInCallMic}
              pressed={!micEnabled}
              testId="media-mic-toggle"
            >
              {micEnabled ? <Mic className="size-[18px]" aria-hidden /> : <MicOff className="size-[18px]" aria-hidden />}
            </CallControl>
            <CallControl
              label={audioOnly ? 'Audio only' : cameraEnabled ? 'Stop video' : 'Start video'}
              onClick={toggleInCallCamera}
              pressed={audioOnly || !cameraEnabled}
              disabled={audioOnly}
              testId="media-camera-toggle"
            >
              {cameraEnabled && !audioOnly ? (
                <Camera className="size-[18px]" aria-hidden />
              ) : (
                <CameraOff className="size-[18px]" aria-hidden />
              )}
            </CallControl>
            <CallControl
              label="Settings"
              onClick={() => setSettingsOpen((value) => !value)}
              pressed={settingsOpen}
              testId="media-settings-toggle"
            >
              <Settings2 className="size-[18px]" aria-hidden />
            </CallControl>
            <CallControl label="Leave" onClick={() => void leaveCall()} danger testId="media-leave-button">
              <PhoneOff className="size-[18px]" aria-hidden />
            </CallControl>
          </div>

          {settingsOpen ? devicePanel : null}

          <p className="mt-3 border-t border-border pt-2.5 text-[11px] leading-relaxed text-muted">
            Leaving the call never resigns, pauses the clock, or leaves the chess room. Chess keeps running if media
            drops.
          </p>
        </div>
      )}
    </Card>
  );
}
