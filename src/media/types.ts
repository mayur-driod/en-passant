export type MediaConnectionState =
  | 'disabled'
  | 'requested'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed';

export type MediaQuality = 'unknown' | 'good' | 'poor';

export interface MediaParticipantView {
  identity: string;
  name: string;
  isLocal: boolean;
  micEnabled: boolean;
  cameraEnabled: boolean;
}

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
}

export interface MediaSnapshot {
  state: MediaConnectionState;
  error: string | null;
  quality: MediaQuality;
  participants: MediaParticipantView[];
  audioInputs: MediaDeviceOption[];
  videoInputs: MediaDeviceOption[];
  selectedAudioInput: string | null;
  selectedVideoInput: string | null;
}

export interface MediaConnectOptions {
  url: string;
  token: string;
  roomName: string;
  displayName: string;
  /** Audio-only mode disables video while keeping microphone and chess available. */
  audioOnly?: boolean;
  /** Explicit pre-join lobby choice: publish the microphone after connecting. */
  microphoneEnabled?: boolean;
  /** Explicit pre-join lobby choice: publish the camera after connecting (unless audio-only). */
  cameraEnabled?: boolean;
  /** Device picked in the pre-join lobby, applied before tracks are published. */
  audioInputId?: string | null;
  videoInputId?: string | null;
}

/**
 * Provider abstraction over the realtime media layer. The room UI and tests
 * depend only on this interface, never on provider classes. Media state is
 * ephemeral and never authoritative for chess state.
 */
export interface MediaProvider {
  getSnapshot(): MediaSnapshot;
  subscribe(listener: () => void): () => void;
  connect(options: MediaConnectOptions): Promise<void>;
  disconnect(): Promise<void>;
  setMicrophoneEnabled(enabled: boolean): Promise<void>;
  setCameraEnabled(enabled: boolean): Promise<void>;
  setAudioOnly(enabled: boolean): Promise<void>;
  refreshDevices(): Promise<void>;
  switchDevice(kind: 'audioinput' | 'videoinput', deviceId: string): Promise<void>;
  /** Attach the latest video track for a participant to a video element. */
  attachVideo(identity: string, element: HTMLVideoElement | null): void;
  /** Explain a failure without attempting to connect (e.g. server not configured). */
  setUnavailable(reason: string): void;
}

export function initialMediaSnapshot(): MediaSnapshot {
  return {
    state: 'disabled',
    error: null,
    quality: 'unknown',
    participants: [],
    audioInputs: [],
    videoInputs: [],
    selectedAudioInput: null,
    selectedVideoInput: null,
  };
}
