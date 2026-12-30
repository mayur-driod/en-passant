/**
 * Small browser-only helpers for the pre-join camera preview. Media stays
 * optional: every failure maps to a calm explanation and the player can join
 * with the camera off or skip the call entirely.
 */

function namedError(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

export function hasMediaDevicesSupport(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
}

export async function requestCameraPreview(deviceId?: string | null): Promise<MediaStream> {
  if (!hasMediaDevicesSupport()) throw namedError('NotFoundError');
  const constraints: MediaStreamConstraints = {
    video: deviceId ? { deviceId: { exact: deviceId } } : true,
    audio: false,
  };
  return navigator.mediaDevices.getUserMedia(constraints);
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Stopping a track is best-effort.
    }
  }
}

export function friendlyPreviewError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera permission was denied. Allow camera access in your browser settings, or join with the camera off.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No matching camera was found. You can join without video.';
  }
  if (name === 'NotReadableError') {
    return 'Your camera is busy in another app. Close it there or join without video.';
  }
  return 'Camera preview could not start. You can still join without video.';
}
