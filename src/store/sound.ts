import { useSettingsStore } from './settings';

export type SoundKind = 'move' | 'select' | 'correct' | 'wrong' | 'success';

interface Tone {
  frequency: number;
  startMs: number;
  durationMs: number;
  gain: number;
  type: OscillatorType;
}

const SOUNDS: Record<SoundKind, Tone[]> = {
  select: [{ frequency: 520, startMs: 0, durationMs: 40, gain: 0.03, type: 'sine' }],
  move: [{ frequency: 320, startMs: 0, durationMs: 70, gain: 0.05, type: 'triangle' }],
  correct: [
    { frequency: 523.25, startMs: 0, durationMs: 110, gain: 0.06, type: 'sine' },
    { frequency: 783.99, startMs: 90, durationMs: 160, gain: 0.07, type: 'sine' },
  ],
  wrong: [
    { frequency: 196, startMs: 0, durationMs: 140, gain: 0.06, type: 'triangle' },
    { frequency: 155.56, startMs: 110, durationMs: 180, gain: 0.05, type: 'triangle' },
  ],
  success: [
    { frequency: 523.25, startMs: 0, durationMs: 100, gain: 0.06, type: 'sine' },
    { frequency: 659.25, startMs: 90, durationMs: 100, gain: 0.06, type: 'sine' },
    { frequency: 783.99, startMs: 180, durationMs: 180, gain: 0.07, type: 'sine' },
  ],
};

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioContext) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioContext = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioContext.state === 'suspended') void audioContext.resume().catch(() => undefined);
  return audioContext;
}

/** Play a small generated tone. Silently does nothing when sound is off or blocked. */
export function playSound(kind: SoundKind): void {
  if (typeof window === 'undefined') return;
  if (!useSettingsStore.getState().settings.sound) return;
  const context = getAudioContext();
  if (!context) return;
  try {
    const now = context.currentTime;
    for (const tone of SOUNDS[kind]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = tone.type;
      oscillator.frequency.setValueAtTime(tone.frequency, now + tone.startMs / 1000);
      gain.gain.setValueAtTime(0.0001, now + tone.startMs / 1000);
      gain.gain.exponentialRampToValueAtTime(tone.gain, now + tone.startMs / 1000 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (tone.startMs + tone.durationMs) / 1000);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(now + tone.startMs / 1000);
      oscillator.stop(now + (tone.startMs + tone.durationMs + 20) / 1000);
    }
  } catch {
    // Audio is a progressive enhancement.
  }
}
