import { describe, expect, it } from 'vitest';
import {
  SOUND_EVENTS,
  SOUND_EVENT_META,
  SOUND_RECIPES,
  createSoundGateState,
  effectiveGain,
  evaluateSound,
  recordSoundPlayed,
  resolveMoveSound,
} from './policy';

const baseOptions = { now: 1000, tone: 'gentle' as const, reducedSensory: false };

describe('sound taxonomy and mapping', () => {
  it('maps every taxonomy event to metadata and a non-empty recipe or explicit silent rule', () => {
    expect(SOUND_EVENTS.length).toBe(15);
    for (const event of SOUND_EVENTS) {
      expect(SOUND_EVENT_META[event].description.length).toBeGreaterThan(0);
      const recipe = SOUND_RECIPES[event];
      const hasTone = recipe.tones.length > 0;
      const hasNoise = Boolean(recipe.noise);
      expect(hasTone || hasNoise).toBe(true);
      expect(SOUND_EVENT_META[event].cooldownMs).toBeGreaterThanOrEqual(0);
      expect(SOUND_EVENT_META[event].priority).toBeGreaterThan(0);
    }
  });

  it('emits one cue per move, with checkmate and promotion/castling taking precedence', () => {
    expect(resolveMoveSound({})).toBe('piece.move');
    expect(resolveMoveSound({ capture: true })).toBe('piece.capture');
    expect(resolveMoveSound({ capture: true, check: true })).toBe('position.check');
    expect(resolveMoveSound({ capture: true, check: true, castle: true })).toBe('move.castle');
    expect(resolveMoveSound({ castle: true, promotion: true })).toBe('move.promotion');
    expect(resolveMoveSound({ promotion: true, checkmate: true })).toBe('game.checkmate');
    expect(resolveMoveSound({ illegal: true, checkmate: true })).toBe('move.illegal');
    expect(resolveMoveSound({ checkmate: true })).toBe('game.checkmate');
  });
});

describe('cooldowns, overlap and priority', () => {
  it('suppresses duplicate events inside their cooldown and allows them afterwards', () => {
    let state = createSoundGateState();
    expect(evaluateSound('piece.move', state, { ...baseOptions, now: 1000 }).allowed).toBe(true);
    state = recordSoundPlayed('piece.move', state, 1000);
    expect(evaluateSound('piece.move', state, { ...baseOptions, now: 1020 })).toEqual({ allowed: false, reason: 'cooldown' });
    expect(evaluateSound('piece.move', state, { ...baseOptions, now: 1040 }).allowed).toBe(true);
    // Different events have their own cooldown.
    expect(evaluateSound('piece.capture', state, { ...baseOptions, now: 1020 }).allowed).toBe(true);
  });

  it('coalesces rapid low-priority cues inside the window', () => {
    let state = createSoundGateState();
    state = recordSoundPlayed('ui.navigate', state, 1000);
    state = recordSoundPlayed('ui.toggle', state, 1010);
    expect(evaluateSound('ui.navigate', state, { ...baseOptions, now: 1100 })).toEqual({
      allowed: false,
      reason: 'low-priority-window',
    });
    // High-priority cues still pass through.
    expect(evaluateSound('position.check', state, { ...baseOptions, now: 1100 }).allowed).toBe(true);
    expect(evaluateSound('game.checkmate', state, { ...baseOptions, now: 1100 }).allowed).toBe(true);
    // Window slides forward.
    expect(evaluateSound('ui.navigate', state, { ...baseOptions, now: 1300 }).allowed).toBe(true);
  });

  it('plays checkmate and goal completion only once per session', () => {
    let state = createSoundGateState();
    state = recordSoundPlayed('game.checkmate', state, 1000);
    expect(evaluateSound('game.checkmate', state, { ...baseOptions, now: 5000 })).toEqual({
      allowed: false,
      reason: 'once-per-session',
    });
    state = recordSoundPlayed('goal.complete', state, 1000);
    expect(evaluateSound('goal.complete', state, { ...baseOptions, now: 5000 })).toEqual({
      allowed: false,
      reason: 'once-per-session',
    });
  });

  it('keeps Quiet Pip tone silent for coaching narration without muting mechanical board cues', () => {
    const state = createSoundGateState();
    expect(evaluateSound('coach.correct', state, { ...baseOptions, tone: 'quiet' })).toEqual({
      allowed: false,
      reason: 'quiet-tone',
    });
    expect(evaluateSound('pip.state', state, { ...baseOptions, tone: 'quiet' }).allowed).toBe(false);
    expect(evaluateSound('piece.capture', state, { ...baseOptions, tone: 'quiet' }).allowed).toBe(true);
    expect(evaluateSound('position.check', state, { ...baseOptions, tone: 'quiet' }).allowed).toBe(true);
  });

  it('reduced-sensory mode drops non-essential cues but keeps essential ones', () => {
    const state = createSoundGateState();
    const options = { ...baseOptions, reducedSensory: true };
    for (const event of ['pip.state', 'goal.complete', 'ui.navigate', 'ui.toggle', 'coach.reveal'] as const) {
      expect(evaluateSound(event, state, options)).toEqual({ allowed: false, reason: 'reduced-sensory' });
    }
    for (const event of ['piece.move', 'piece.capture', 'position.check', 'game.checkmate', 'move.illegal', 'coach.correct'] as const) {
      expect(evaluateSound(event, state, options).allowed).toBe(true);
    }
  });
});

describe('volume controls', () => {
  it('scales gain by master, channel and reduced-sensory settings and clamps it', () => {
    const base = {
      event: 'piece.move' as const,
      masterVolume: 1,
      gameVolume: 1,
      uiVolume: 1,
      reducedSensory: false,
      preset: 'balanced',
      recipeGain: 0.1,
    };
    expect(effectiveGain(base)).toBeCloseTo(0.1);
    expect(effectiveGain({ ...base, masterVolume: 0.5 })).toBeCloseTo(0.05);
    expect(effectiveGain({ ...base, gameVolume: 0.5 })).toBeCloseTo(0.05);
    expect(effectiveGain({ ...base, masterVolume: 0 })).toBe(0);
    expect(effectiveGain({ ...base, reducedSensory: true })).toBeCloseTo(0.045);
    expect(effectiveGain({ ...base, preset: 'quiet' })).toBeCloseTo(0.06);
    expect(effectiveGain({ ...base, recipeGain: 10 })).toBeLessThanOrEqual(0.25);
    // UI events use the UI channel, not game volume.
    expect(effectiveGain({ ...base, event: 'coach.correct', gameVolume: 0.1, uiVolume: 0.8 })).toBeCloseTo(0.08);
  });
});
