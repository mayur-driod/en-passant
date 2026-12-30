import { SOUND_CONFIG } from '@/lib/config';
import type { Tone } from '@/lib/types';

/**
 * V2 sound taxonomy. Every event maps to either a synthesized cue or an
 * explicit silent rule. No audio assets are downloaded, so provenance is
 * "generated locally with WebAudio" for every sound.
 */
export const SOUND_EVENTS = [
  'piece.move',
  'piece.capture',
  'position.check',
  'game.checkmate',
  'move.castle',
  'move.promotion',
  'move.illegal',
  'coach.correct',
  'coach.reveal',
  'pip.state',
  'goal.complete',
  'ui.navigate',
  'ui.toggle',
  'room.invite',
  'room.event',
] as const;

export type SoundEvent = (typeof SOUND_EVENTS)[number];
export type SoundCategory = 'game' | 'coach' | 'ui' | 'system';

export interface ToneSpec {
  frequency: number;
  /** Start offset in milliseconds. */
  startMs: number;
  durationMs: number;
  gain: number;
  type: OscillatorType;
}

export interface NoiseSpec {
  startMs: number;
  durationMs: number;
  gain: number;
  filterHz: number;
}

export interface SoundRecipe {
  tones: ToneSpec[];
  noise?: NoiseSpec;
}

export interface SoundEventMeta {
  category: SoundCategory;
  priority: number;
  cooldownMs: number;
  /** Essential cues still play in reduced-sensory mode (at reduced gain). */
  essential: boolean;
  /** Once-per-session cues (checkmate, goal complete). */
  oncePerSession?: boolean;
  /** Silent when Pip's tone is "quiet". */
  quietToneSilent?: boolean;
  description: string;
}

export const SOUND_EVENT_META: Record<SoundEvent, SoundEventMeta> = {
  'piece.move': { category: 'game', priority: 30, cooldownMs: 40, essential: true, description: 'Soft wooden/ivory tap' },
  'piece.capture': { category: 'game', priority: 50, cooldownMs: 50, essential: true, description: 'Weightier muted click' },
  'position.check': { category: 'game', priority: 80, cooldownMs: 150, essential: true, description: 'Subtle check cue' },
  'game.checkmate': { category: 'game', priority: 100, cooldownMs: 1000, essential: true, oncePerSession: true, description: 'Short resolved chord' },
  'move.castle': { category: 'game', priority: 65, cooldownMs: 80, essential: true, description: 'Two-part castle flourish' },
  'move.promotion': { category: 'game', priority: 70, cooldownMs: 80, essential: true, description: 'Restrained promotion sparkle' },
  'move.illegal': { category: 'game', priority: 40, cooldownMs: 180, essential: true, description: 'Soft muted knock' },
  'coach.correct': { category: 'coach', priority: 60, cooldownMs: 120, essential: true, quietToneSilent: true, description: 'Warm confirmation chime' },
  'coach.reveal': { category: 'coach', priority: 50, cooldownMs: 120, essential: false, quietToneSilent: false, description: 'Quiet paper/wood reveal cue' },
  'pip.state': { category: 'coach', priority: 20, cooldownMs: 400, essential: false, quietToneSilent: true, description: 'Tiny Pip cue (idle is silent)' },
  'goal.complete': { category: 'coach', priority: 90, cooldownMs: 1000, essential: false, oncePerSession: true, description: 'Short completion motif' },
  'ui.navigate': { category: 'ui', priority: 10, cooldownMs: 30, essential: false, description: 'Light navigation tick' },
  'ui.toggle': { category: 'ui', priority: 10, cooldownMs: 40, essential: false, description: 'Light toggle tick' },
  'room.invite': { category: 'system', priority: 85, cooldownMs: 500, essential: false, description: 'Incoming room invite cue' },
  'room.event': { category: 'system', priority: 45, cooldownMs: 250, essential: false, description: 'Room event cue' },
};

/** Locally synthesized recipes. Frequencies in Hz, gains relative to event volume. */
export const SOUND_RECIPES: Record<SoundEvent, SoundRecipe> = {
  'piece.move': {
    tones: [{ frequency: 280, startMs: 0, durationMs: 55, gain: 0.045, type: 'triangle' }],
    noise: { startMs: 0, durationMs: 35, gain: 0.025, filterHz: 1400 },
  },
  'piece.capture': {
    tones: [{ frequency: 190, startMs: 0, durationMs: 80, gain: 0.06, type: 'triangle' }],
    noise: { startMs: 0, durationMs: 55, gain: 0.045, filterHz: 900 },
  },
  'position.check': {
    tones: [
      { frequency: 659.25, startMs: 0, durationMs: 90, gain: 0.04, type: 'sine' },
      { frequency: 880, startMs: 80, durationMs: 130, gain: 0.035, type: 'sine' },
    ],
  },
  'game.checkmate': {
    tones: [
      { frequency: 392, startMs: 0, durationMs: 180, gain: 0.045, type: 'sine' },
      { frequency: 493.88, startMs: 70, durationMs: 220, gain: 0.045, type: 'sine' },
      { frequency: 587.33, startMs: 140, durationMs: 280, gain: 0.05, type: 'sine' },
    ],
  },
  'move.castle': {
    tones: [
      { frequency: 240, startMs: 0, durationMs: 55, gain: 0.045, type: 'triangle' },
      { frequency: 320, startMs: 85, durationMs: 65, gain: 0.045, type: 'triangle' },
    ],
  },
  'move.promotion': {
    tones: [
      { frequency: 523.25, startMs: 0, durationMs: 90, gain: 0.04, type: 'sine' },
      { frequency: 659.25, startMs: 70, durationMs: 90, gain: 0.04, type: 'sine' },
      { frequency: 783.99, startMs: 140, durationMs: 140, gain: 0.04, type: 'sine' },
    ],
  },
  'move.illegal': {
    tones: [{ frequency: 130, startMs: 0, durationMs: 80, gain: 0.05, type: 'triangle' }],
    noise: { startMs: 0, durationMs: 45, gain: 0.025, filterHz: 600 },
  },
  'coach.correct': {
    tones: [
      { frequency: 523.25, startMs: 0, durationMs: 110, gain: 0.05, type: 'sine' },
      { frequency: 783.99, startMs: 90, durationMs: 160, gain: 0.055, type: 'sine' },
    ],
  },
  'coach.reveal': {
    tones: [{ frequency: 440, startMs: 0, durationMs: 110, gain: 0.035, type: 'sine' }],
    noise: { startMs: 0, durationMs: 60, gain: 0.02, filterHz: 2200 },
  },
  'pip.state': {
    tones: [{ frequency: 700, startMs: 0, durationMs: 45, gain: 0.025, type: 'square' }],
  },
  'goal.complete': {
    tones: [
      { frequency: 523.25, startMs: 0, durationMs: 100, gain: 0.045, type: 'sine' },
      { frequency: 659.25, startMs: 80, durationMs: 100, gain: 0.045, type: 'sine' },
      { frequency: 783.99, startMs: 160, durationMs: 160, gain: 0.05, type: 'sine' },
    ],
  },
  'ui.navigate': {
    tones: [{ frequency: 520, startMs: 0, durationMs: 35, gain: 0.025, type: 'sine' }],
  },
  'ui.toggle': {
    tones: [{ frequency: 620, startMs: 0, durationMs: 30, gain: 0.025, type: 'sine' }],
  },
  'room.invite': {
    tones: [
      { frequency: 587.33, startMs: 0, durationMs: 120, gain: 0.045, type: 'sine' },
      { frequency: 739.99, startMs: 110, durationMs: 180, gain: 0.05, type: 'sine' },
    ],
  },
  'room.event': {
    tones: [{ frequency: 480, startMs: 0, durationMs: 70, gain: 0.035, type: 'sine' }],
  },
};

export interface MoveSoundFlags {
  capture?: boolean;
  check?: boolean;
  checkmate?: boolean;
  castle?: boolean;
  promotion?: boolean;
  illegal?: boolean;
}

/**
 * One move emits one cue. Checkmate wins over everything, then illegal,
 * promotion/castle, check, capture and finally an ordinary move — so castle
 * and promotion never stack with the generic move sound.
 */
export function resolveMoveSound(flags: MoveSoundFlags): SoundEvent | null {
  if (flags.illegal) return 'move.illegal';
  if (flags.checkmate) return 'game.checkmate';
  if (flags.promotion) return 'move.promotion';
  if (flags.castle) return 'move.castle';
  if (flags.check) return 'position.check';
  if (flags.capture) return 'piece.capture';
  return 'piece.move';
}

export interface SoundGateState {
  lastPlayedAt: Partial<Record<SoundEvent, number>>;
  recentLowPriorityAt: number[];
  playedOnce: Partial<Record<SoundEvent, boolean>>;
}

export function createSoundGateState(): SoundGateState {
  return { lastPlayedAt: {}, recentLowPriorityAt: [], playedOnce: {} };
}

export type SoundBlockReason = 'cooldown' | 'low-priority-window' | 'once-per-session' | 'quiet-tone' | 'reduced-sensory';

export interface SoundCheckOptions {
  now: number;
  tone: Tone;
  reducedSensory: boolean;
  /** Window for coalescing low-priority events. */
  windowMs?: number;
  blocksPerWindow?: number;
}

export interface SoundCheckResult {
  allowed: boolean;
  reason?: SoundBlockReason;
}

/**
 * Pure playback gate. Mutating state only happens through recordSoundPlayed so
 * UI components and tests can share the exact same rules.
 */
export function evaluateSound(
  event: SoundEvent,
  state: SoundGateState,
  options: SoundCheckOptions,
): SoundCheckResult {
  const meta = SOUND_EVENT_META[event];
  if (options.reducedSensory && !meta.essential) {
    return { allowed: false, reason: 'reduced-sensory' };
  }
  if (options.tone === 'quiet' && meta.quietToneSilent) {
    return { allowed: false, reason: 'quiet-tone' };
  }
  if (meta.oncePerSession && state.playedOnce[event]) {
    return { allowed: false, reason: 'once-per-session' };
  }
  const last = state.lastPlayedAt[event];
  if (last !== undefined && options.now - last < meta.cooldownMs) {
    return { allowed: false, reason: 'cooldown' };
  }
  const windowMs = options.windowMs ?? 250;
  const blocksPerWindow = options.blocksPerWindow ?? SOUND_CONFIG.blocksPerLowPriorityWindow;
  if (meta.priority < 40 && !meta.essential) {
    const recent = state.recentLowPriorityAt.filter((timestamp) => options.now - timestamp < windowMs);
    if (recent.length >= blocksPerWindow) {
      return { allowed: false, reason: 'low-priority-window' };
    }
  }
  return { allowed: true };
}

/** Record a cue that was actually scheduled (after the browser accepted it). */
export function recordSoundPlayed(event: SoundEvent, state: SoundGateState, now: number): SoundGateState {
  const meta = SOUND_EVENT_META[event];
  const windowMs = 250;
  const recentLowPriorityAt =
    meta.priority < 40 && !meta.essential
      ? [...state.recentLowPriorityAt.filter((timestamp) => now - timestamp < windowMs), now]
      : state.recentLowPriorityAt;
  return {
    lastPlayedAt: { ...state.lastPlayedAt, [event]: now },
    recentLowPriorityAt,
    playedOnce: meta.oncePerSession ? { ...state.playedOnce, [event]: true } : state.playedOnce,
  };
}

/** Reduced-sensory mode keeps essential cues but makes them softer and shorter. */
export function gainScaleFor(options: { reducedSensory: boolean; preset: string }): number {
  if (options.reducedSensory) return 0.45;
  if (options.preset === 'quiet') return 0.6;
  return 1;
}

/** Effective gain, clamped to a safe range. Mute is handled by the manager. */
export function effectiveGain(args: {
  event: SoundEvent;
  masterVolume: number;
  gameVolume: number;
  uiVolume: number;
  reducedSensory: boolean;
  preset: string;
  recipeGain: number;
}): number {
  const meta = SOUND_EVENT_META[args.event];
  const channel = meta.category === 'game' ? args.gameVolume : meta.category === 'system' ? args.uiVolume : args.uiVolume;
  const master = clamp01(args.masterVolume);
  const scale = gainScaleFor({ reducedSensory: args.reducedSensory, preset: args.preset });
  return clamp(args.recipeGain * master * clamp01(channel) * scale, 0, 0.25);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clamp01(value: number): number {
  return clamp(Number.isFinite(value) ? value : 0, 0, 1);
}
