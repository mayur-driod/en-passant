import { create } from 'zustand';
import {
  SOUND_RECIPES,
  createSoundGateState,
  effectiveGain,
  evaluateSound,
  recordSoundPlayed,
  resolveMoveSound,
  type MoveSoundFlags,
  type SoundEvent,
  type SoundGateState,
  type SoundRecipe,
  type SoundBlockReason,
} from '@/lib/sound/policy';
import { useSettingsStore } from './settings';

/** Legacy names kept for existing callers; new code should emit taxonomy events. */
export type SoundKind = 'move' | 'select' | 'correct' | 'wrong' | 'success' | SoundEvent;

const LEGACY_MAP: Record<'move' | 'select' | 'correct' | 'wrong' | 'success', SoundEvent> = {
  move: 'piece.move',
  select: 'ui.toggle',
  correct: 'coach.correct',
  wrong: 'move.illegal',
  success: 'goal.complete',
};

interface SoundUiState {
  /** True once the browser has accepted audio after a user gesture. */
  unlocked: boolean;
  /** True when the browser blocked audio; never shown as an app error. */
  autoplayBlocked: boolean;
  lastEvent: SoundEvent | null;
  lastBlockedReason: SoundBlockReason | null;
}

export const useSoundStore = create<SoundUiState>()(() => ({
  unlocked: false,
  autoplayBlocked: false,
  lastEvent: null,
  lastBlockedReason: null,
}));

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const candidate =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  return candidate ?? null;
}

interface ScheduledSource {
  stop: () => void;
}

/**
 * Single SoundManager for the whole app. Feature code emits semantic events;
 * this service owns the AudioContext, user-gesture unlock, mute, volume,
 * cooldowns, overlap policy and browser autoplay fallback.
 */
class SoundManager {
  private context: AudioContext | null = null;
  private gate: SoundGateState = createSoundGateState();
  private active: ScheduledSource[] = [];
  private gestureListenersAttached = false;

  attachGestureListeners(): void {
    if (typeof window === 'undefined' || this.gestureListenersAttached) return;
    this.gestureListenersAttached = true;
    const unlock = () => {
      void this.unlock();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    window.addEventListener('touchend', unlock, { passive: true });
  }

  async unlock(): Promise<boolean> {
    const context = this.ensureContext();
    if (!context) {
      useSoundStore.setState({ autoplayBlocked: true, unlocked: false });
      return false;
    }
    try {
      if (context.state !== 'running') await context.resume();
      const running = context.state === 'running';
      useSoundStore.setState({ unlocked: running, autoplayBlocked: !running });
      return running;
    } catch {
      useSoundStore.setState({ unlocked: false, autoplayBlocked: true });
      return false;
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.context) return this.context;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      this.context = new Ctor();
    } catch {
      return null;
    }
    return this.context;
  }

  /** Immediately silence active/queued sounds (used by mute and reset). */
  stopAll(): void {
    for (const source of this.active) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
    this.active = [];
  }

  resetGate(): void {
    this.stopAll();
    this.gate = createSoundGateState();
  }

  private async schedule(
    event: SoundEvent,
    recipe: SoundRecipe,
    gainMultiplier: number,
    bypassGate: boolean,
    volumeOverride?: { soundVolume: number; gameVolume: number; uiVolume: number; soundPreset: 'balanced' | 'quiet' | 'off'; reducedSensory: boolean },
  ): Promise<boolean> {
    const windowEnabled = typeof window !== 'undefined';
    if (!windowEnabled) return false;
    const settings = useSettingsStore.getState().settings;
    if (!bypassGate) {
      if (!settings.sound || settings.soundPreset === 'off' || settings.soundVolume <= 0) return false;
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const context = this.ensureContext();
    if (!context) {
      useSoundStore.setState({ autoplayBlocked: true, unlocked: false });
      return false;
    }
    try {
      if (context.state !== 'running') {
        await context.resume();
      }
      if (context.state !== 'running') {
        useSoundStore.setState({ autoplayBlocked: true, unlocked: false });
        return false;
      }
    } catch {
      useSoundStore.setState({ autoplayBlocked: true, unlocked: false });
      return false;
    }
    useSoundStore.setState({ unlocked: true, autoplayBlocked: false });

    if (!bypassGate) {
      const check = evaluateSound(event, this.gate, {
        now,
        tone: settings.tone,
        reducedSensory: settings.reducedSensory,
      });
      if (!check.allowed) {
        useSoundStore.setState({ lastBlockedReason: check.reason ?? null });
        return false;
      }
      this.gate = recordSoundPlayed(event, this.gate, now);
    }

    try {
      this.scheduleRecipe(context, recipe, event, gainMultiplier, volumeOverride);
      useSoundStore.setState({ lastEvent: event, lastBlockedReason: null });
      return true;
    } catch {
      // Audio is a progressive enhancement; failure is never an app error.
      return false;
    }
  }

  private scheduleRecipe(
    context: AudioContext,
    recipe: SoundRecipe,
    event: SoundEvent,
    gainMultiplier: number,
    volumeOverride?: { soundVolume: number; gameVolume: number; uiVolume: number; soundPreset: 'balanced' | 'quiet' | 'off'; reducedSensory: boolean },
  ): void {
    const baseSettings = useSettingsStore.getState().settings;
    const settings = volumeOverride ? { ...baseSettings, ...volumeOverride } : baseSettings;
    const startAt = context.currentTime + 0.01;
    const base = settings.soundVolume;
    for (const tone of recipe.tones) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const gainValue =
        effectiveGain({
          event,
          masterVolume: base,
          gameVolume: settings.gameVolume,
          uiVolume: settings.uiVolume,
          reducedSensory: settings.reducedSensory,
          preset: settings.soundPreset,
          recipeGain: tone.gain,
        }) * gainMultiplier;
      const when = startAt + tone.startMs / 1000;
      oscillator.type = tone.type;
      oscillator.frequency.setValueAtTime(tone.frequency, when);
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainValue), when + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + tone.durationMs / 1000);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(when);
      oscillator.stop(when + tone.durationMs / 1000 + 0.02);
      const source: ScheduledSource = {
        stop: () => {
          try {
            oscillator.stop();
          } catch {
            // already stopped
          }
          try {
            oscillator.disconnect();
          } catch {
            // already disconnected
          }
        },
      };
      this.active.push(source);
      oscillator.onended = () => {
        this.active = this.active.filter((item) => item !== source);
        try {
          oscillator.disconnect();
          gain.disconnect();
        } catch {
          // already disconnected
        }
      };
    }
    if (recipe.noise) {
      const durationSeconds = recipe.noise.durationMs / 1000;
      const frames = Math.max(1, Math.floor(context.sampleRate * durationSeconds));
      const buffer = context.createBuffer(1, frames, context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frames; i += 1) {
        // Deterministic-ish decaying noise; avoids harsh clicks at the tail.
        data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
      }
      const sourceNode = context.createBufferSource();
      sourceNode.buffer = buffer;
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(recipe.noise.filterHz, startAt);
      const gain = context.createGain();
      const gainValue =
        effectiveGain({
          event,
          masterVolume: base,
          gameVolume: settings.gameVolume,
          uiVolume: settings.uiVolume,
          reducedSensory: settings.reducedSensory,
          preset: settings.soundPreset,
          recipeGain: recipe.noise.gain,
        }) * gainMultiplier;
      const when = startAt + recipe.noise.startMs / 1000;
      gain.gain.setValueAtTime(Math.max(0.0002, gainValue), when);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + durationSeconds);
      sourceNode.connect(filter);
      filter.connect(gain);
      gain.connect(context.destination);
      sourceNode.start(when);
      sourceNode.stop(when + durationSeconds + 0.02);
      const source: ScheduledSource = {
        stop: () => {
          try {
            sourceNode.stop();
          } catch {
            // already stopped
          }
        },
      };
      this.active.push(source);
      sourceNode.onended = () => {
        this.active = this.active.filter((item) => item !== source);
        try {
          sourceNode.disconnect();
          filter.disconnect();
          gain.disconnect();
        } catch {
          // already disconnected
        }
      };
    }
  }

  async play(event: SoundEvent): Promise<boolean> {
    const recipe = SOUND_RECIPES[event];
    return this.schedule(event, recipe, 1, false);
  }

  /** Preview a cue from settings. Requires an explicit click and works even if the master gate is off. */
  async preview(event: SoundEvent): Promise<boolean> {
    const recipe = SOUND_RECIPES[event];
    const settings = useSettingsStore.getState().settings;
    // Preview is an intentional gesture; if sound is off, use balanced volumes just for the preview.
    const override =
      !settings.sound || settings.soundPreset === 'off' || settings.soundVolume <= 0
        ? { soundVolume: 0.7, gameVolume: 0.8, uiVolume: 0.55, soundPreset: 'balanced' as const, reducedSensory: settings.reducedSensory }
        : undefined;
    return this.schedule(event, recipe, 1, true, override);
  }

  /** Public for tests: current gate snapshot. */
  snapshotGate(): SoundGateState {
    return this.gate;
  }
}

export const soundManager = new SoundManager();

function normalizeKind(kind: SoundKind): SoundEvent {
  if (kind in SOUND_RECIPES) return kind as SoundEvent;
  return LEGACY_MAP[kind as keyof typeof LEGACY_MAP] ?? 'ui.toggle';
}

/** Play a semantic cue (or one of the V1 legacy kind names). Never throws. */
export function playSound(kind: SoundKind): void {
  if (typeof window === 'undefined') return;
  void soundManager.play(normalizeKind(kind)).catch(() => undefined);
}

/** Play exactly one cue for a chess move, with checkmate/promotion/castling precedence. */
export function playMoveSound(flags: MoveSoundFlags): void {
  const event = resolveMoveSound(flags);
  if (!event) return;
  if (typeof window === 'undefined') return;
  void soundManager.play(event).catch(() => undefined);
}

/** Play a cue for an action chosen by the user (browser gesture is fresh). */
export function playSoundNow(kind: SoundKind): void {
  if (typeof window === 'undefined') return;
  const event = normalizeKind(kind);
  void (async () => {
    await soundManager.unlock();
    await soundManager.play(event);
  })().catch(() => undefined);
}

if (typeof window !== 'undefined') {
  useSettingsStore.subscribe((state, previous) => {
    if (!state.settings.sound || state.settings.soundPreset === 'off') {
      if (state.settings.sound !== previous.settings.sound || state.settings.soundPreset !== previous.settings.soundPreset) {
        soundManager.stopAll();
      }
    }
    if (state.settings.soundVolume === 0) soundManager.stopAll();
  });
}
