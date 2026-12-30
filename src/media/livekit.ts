import type * as LK from 'livekit-client';
import {
  initialMediaSnapshot,
  type MediaConnectOptions,
  type MediaDeviceOption,
  type MediaProvider,
  type MediaSnapshot,
} from './types';

type LiveKitModule = typeof import('livekit-client');
type TrackLike = Pick<LK.Track, 'attach' | 'detach'>;

function friendlyPermissionError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Permission was denied. Allow camera or microphone access in your browser settings, or keep playing without media.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No matching camera or microphone was found. You can keep playing without media.';
  }
  if (name === 'NotReadableError') {
    return 'Your camera or microphone is busy in another app. Close it there or keep playing without media.';
  }
  return 'Audio or video could not connect. Chess is unaffected; you can retry the call anytime.';
}

/**
 * LiveKit MediaProvider adapter. Tokens are always minted by the server; this
 * adapter only handles tracks, local controls and connection UI state.
 */
export class LiveKitMediaProvider implements MediaProvider {
  private snapshot: MediaSnapshot = initialMediaSnapshot();
  private listeners = new Set<() => void>();
  private room: LK.Room | null = null;
  private module: LiveKitModule | null = null;
  private videoTracks = new Map<string, TrackLike>();
  private audioElements = new Map<string, HTMLAudioElement>();
  private audioOnly = false;

  getSnapshot(): MediaSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setSnapshot(patch: Partial<MediaSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  setUnavailable(reason: string): void {
    this.setSnapshot({ state: 'failed', error: reason, participants: [] });
  }

  private readParticipants(): MediaSnapshot['participants'] {
    const room = this.room;
    if (!room || !this.module) return [];
    const { Track } = this.module;
    const list: MediaSnapshot['participants'] = [];
    const local = room.localParticipant;
    const localMic = local.getTrackPublication(Track.Source.Microphone);
    const localCam = local.getTrackPublication(Track.Source.Camera);
    list.push({
      identity: local.identity,
      name: local.name || local.identity,
      isLocal: true,
      micEnabled: Boolean(localMic && !localMic.isMuted),
      cameraEnabled: Boolean(localCam && !localCam.isMuted),
    });
    for (const remote of room.remoteParticipants.values()) {
      const mic = remote.getTrackPublication(Track.Source.Microphone);
      const cam = remote.getTrackPublication(Track.Source.Camera);
      list.push({
        identity: remote.identity,
        name: remote.name || remote.identity,
        isLocal: false,
        micEnabled: Boolean(mic && !mic.isMuted),
        cameraEnabled: Boolean(cam && !cam.isMuted),
      });
    }
    return list;
  }

  private rememberLocalVideoTrack(): void {
    const room = this.room;
    const lk = this.module;
    if (!room || !lk) return;
    const identity = room.localParticipant.identity;
    const publication = room.localParticipant.getTrackPublication(lk.Track.Source.Camera);
    if (publication?.track && !publication.isMuted) {
      this.videoTracks.set(identity, publication.track);
    } else {
      this.videoTracks.delete(identity);
    }
  }

  private syncParticipants(patch: Partial<MediaSnapshot> = {}): void {
    this.rememberLocalVideoTrack();
    this.setSnapshot({ ...patch, participants: this.readParticipants() });
  }

  async connect(options: MediaConnectOptions): Promise<void> {
    if (this.room) await this.disconnect();
    this.audioOnly = Boolean(options.audioOnly);
    this.setSnapshot({ state: 'connecting', error: null, quality: 'unknown' });
    try {
      const lk = await import('livekit-client');
      this.module = lk;
      const room = new lk.Room({ adaptiveStream: true, dynacast: true });
      this.room = room;
      const { RoomEvent, Track } = lk;
      room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
        const identity = participant.identity;
        if (track.kind === Track.Kind.Video) {
          this.videoTracks.set(identity, track);
          this.syncParticipants();
        } else if (track.kind === Track.Kind.Audio && identity !== room.localParticipant.identity) {
          const el = document.createElement('audio');
          el.autoplay = true;
          el.setAttribute('data-remote-audio', identity);
          try {
            track.attach(el);
            document.body.appendChild(el);
            this.audioElements.set(identity, el);
            void el.play().catch(() => {
              // Browser autoplay policy: user can press a button to resume.
            });
          } catch {
            // Audio is optional.
          }
        }
      });
      room.on(RoomEvent.TrackUnsubscribed, (track, _publication, participant) => {
        const identity = participant.identity;
        if (track.kind === Track.Kind.Video) {
          this.videoTracks.delete(identity);
          this.syncParticipants();
        } else if (track.kind === Track.Kind.Audio) {
          const el = this.audioElements.get(identity);
          if (el) {
            try {
              track.detach(el);
            } catch {
              // ignore
            }
            el.remove();
            this.audioElements.delete(identity);
          }
        }
      });
      room.on(RoomEvent.ParticipantConnected, () => this.syncParticipants());
      room.on(RoomEvent.ParticipantDisconnected, (participant) => {
        this.videoTracks.delete(participant.identity);
        const el = this.audioElements.get(participant.identity);
        if (el) {
          el.remove();
          this.audioElements.delete(participant.identity);
        }
        this.syncParticipants();
      });
      room.on(RoomEvent.LocalTrackPublished, () => this.syncParticipants());
      room.on(RoomEvent.LocalTrackUnpublished, () => this.syncParticipants());
      room.on(RoomEvent.TrackMuted, () => this.syncParticipants());
      room.on(RoomEvent.TrackUnmuted, () => this.syncParticipants());
      room.on(RoomEvent.ConnectionQualityChanged, (quality) => {
        this.setSnapshot({ quality: quality === lk.ConnectionQuality.Poor ? 'poor' : 'good' });
      });
      room.on(RoomEvent.Reconnecting, () => this.setSnapshot({ state: 'reconnecting' }));
      room.on(RoomEvent.Reconnected, () => {
        this.syncParticipants({ state: 'connected', error: null });
        void this.refreshDevices();
      });
      room.on(RoomEvent.Disconnected, () => {
        if (this.snapshot.state === 'failed') return;
        this.cleanupTracks();
        this.room = null;
        this.setSnapshot({ state: 'disabled', participants: [], error: null });
      });
      await room.connect(options.url, options.token);
      this.syncParticipants({ state: 'connected', error: null, quality: 'good' });
      // Apply lobby device picks, then publish only devices the player explicitly chose.
      if (options.audioInputId) {
        await room.switchActiveDevice('audioinput', options.audioInputId).catch(() => undefined);
      }
      if (options.videoInputId && !this.audioOnly) {
        await room.switchActiveDevice('videoinput', options.videoInputId).catch(() => undefined);
      }
      if (options.microphoneEnabled) await this.setMicrophoneEnabled(true);
      if (options.cameraEnabled && !this.audioOnly) await this.setCameraEnabled(true);
      await this.refreshDevices();
    } catch (error) {
      await this.disconnect();
      this.setSnapshot({ state: 'failed', error: friendlyPermissionError(error), participants: [] });
    }
  }

  private cleanupTracks(): void {
    this.videoTracks.clear();
    for (const el of this.audioElements.values()) el.remove();
    this.audioElements.clear();
  }

  async disconnect(): Promise<void> {
    const room = this.room;
    this.room = null;
    this.cleanupTracks();
    if (room) {
      try {
        await room.disconnect();
      } catch {
        // Disconnect is best effort; chess continues regardless.
      }
    }
    this.setSnapshot({ state: 'disabled', error: null, participants: [], quality: 'unknown' });
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    if (!this.room) return;
    try {
      await this.room.localParticipant.setMicrophoneEnabled(enabled);
      this.syncParticipants({ error: null });
    } catch (error) {
      this.syncParticipants({ error: friendlyPermissionError(error) });
    }
  }

  async setCameraEnabled(enabled: boolean): Promise<void> {
    if (!this.room) return;
    if (enabled && this.audioOnly) this.audioOnly = false;
    try {
      await this.room.localParticipant.setCameraEnabled(enabled);
      this.syncParticipants({ error: null });
      if (enabled) await this.refreshDevices();
    } catch (error) {
      this.syncParticipants({ error: friendlyPermissionError(error) });
    }
  }

  async setAudioOnly(enabled: boolean): Promise<void> {
    this.audioOnly = enabled;
    if (enabled) {
      await this.setCameraEnabled(false);
    }
  }

  async refreshDevices(): Promise<void> {
    const lk = this.module;
    const room = this.room;
    const toOptions = (devices: MediaDeviceInfo[], fallback: string): MediaDeviceOption[] =>
      devices.map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `${fallback} ${index + 1}`,
      }));
    try {
      const lkModule = lk ?? (await import('livekit-client'));
      this.module = lkModule;
      const audio = await lkModule.Room.getLocalDevices('audioinput', false).catch(() => []);
      const video = await lkModule.Room.getLocalDevices('videoinput', false).catch(() => []);
      const audioInputs = toOptions(audio, 'Microphone');
      const videoInputs = toOptions(video, 'Camera');
      const currentAudio =
        room?.getActiveDevice('audioinput') ?? room?.localParticipant.getTrackPublication(lkModule.Track.Source.Microphone)?.track?.mediaStreamTrack.getSettings().deviceId ?? null;
      const currentVideo =
        room?.getActiveDevice('videoinput') ?? room?.localParticipant.getTrackPublication(lkModule.Track.Source.Camera)?.track?.mediaStreamTrack.getSettings().deviceId ?? null;
      this.setSnapshot({
        audioInputs,
        videoInputs,
        selectedAudioInput: currentAudio ?? audioInputs[0]?.deviceId ?? null,
        selectedVideoInput: currentVideo ?? videoInputs[0]?.deviceId ?? null,
      });
    } catch {
      // Device enumeration can be unavailable before permission is granted.
    }
  }

  async switchDevice(kind: 'audioinput' | 'videoinput', deviceId: string): Promise<void> {
    if (!this.room) return;
    try {
      await this.room.switchActiveDevice(kind, deviceId);
      this.setSnapshot(
        kind === 'audioinput' ? { selectedAudioInput: deviceId, error: null } : { selectedVideoInput: deviceId, error: null },
      );
    } catch (error) {
      this.setSnapshot({ error: friendlyPermissionError(error) });
    }
  }

  attachVideo(identity: string, element: HTMLVideoElement | null): void {
    if (!element) return;
    let track = this.videoTracks.get(identity);
    if (!track && this.room && this.module && identity === this.room.localParticipant.identity) {
      track = this.room.localParticipant.getTrackPublication(this.module.Track.Source.Camera)?.track ?? undefined;
    }
    if (!track) return;
    try {
      element.muted = identity === this.room?.localParticipant.identity;
      element.playsInline = true;
      track.attach(element);
      void element.play().catch(() => {
        // Autoplay may be blocked until interaction; the tile still shows status.
      });
    } catch {
      // Attachment failures must not affect the game.
    }
  }
}

export function createMediaProvider(): MediaProvider {
  return new LiveKitMediaProvider();
}
