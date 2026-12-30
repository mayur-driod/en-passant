import { create } from 'zustand';
import { z } from 'zod';
import { repos } from '@/lib/db';
import { DEFAULT_SETTINGS, type AppSettings, type ThemeSetting } from '@/lib/types';

const volume = z.number().min(0).max(1);

const settingsSchema = z.object({
  theme: z.enum(['dark', 'light', 'system']),
  tone: z.enum(['gentle', 'direct', 'quiet']),
  thinkFirst: z.boolean(),
  depth: z.enum(['quick', 'standard', 'deep']),
  sound: z.boolean(),
  soundPreset: z.enum(['balanced', 'quiet', 'off']),
  soundVolume: volume,
  gameVolume: volume,
  uiVolume: volume,
  reducedSensory: z.boolean(),
  showCoordinates: z.boolean(),
});

export const THEME_STORAGE_KEY = 'ep:theme';
const SETTINGS_STORAGE_KEY = 'ep:settings';

function normalizeSettings(candidate: unknown): AppSettings {
  const parsed = settingsSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  // Recover individual V1 fields when a new V2 field is invalid or missing.
  if (candidate && typeof candidate === 'object') {
    const record = candidate as Record<string, unknown>;
    const merged = { ...DEFAULT_SETTINGS, ...record };
    const next = settingsSchema.safeParse(merged);
    if (next.success) return next.data;
  }
  return DEFAULT_SETTINGS;
}

/** Apply a named sound preset to volumes and the master gate. */
export function presetPatch(preset: AppSettings['soundPreset']): Partial<AppSettings> {
  const values = SOUND_PRESETS[preset];
  return {
    soundPreset: preset,
    sound: preset !== 'off',
    soundVolume: values.volume,
    gameVolume: values.gameVolume,
    uiVolume: values.uiVolume,
  };
}

const SOUND_PRESETS: Record<AppSettings['soundPreset'], { volume: number; gameVolume: number; uiVolume: number }> = {
  balanced: { volume: 0.7, gameVolume: 0.8, uiVolume: 0.55 },
  quiet: { volume: 0.35, gameVolume: 0.5, uiVolume: 0.25 },
  off: { volume: 0, gameVolume: 0, uiVolume: 0 },
};

function readMirror(): Record<string, unknown> | null {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function writeMirror(settings: AppSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be unavailable in private modes; IndexedDB still holds the settings.
  }
}

export type ResolvedTheme = 'dark' | 'light';

export function resolveTheme(theme: ThemeSetting): ResolvedTheme {
  if (theme === 'dark' || theme === 'light') return theme;
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme: ThemeSetting): ResolvedTheme {
  const resolved = resolveTheme(theme);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage can be unavailable in private modes; the theme still applies.
  }
  return resolved;
}

interface SettingsState {
  settings: AppSettings;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  update: (patch: Partial<AppSettings>) => Promise<void>;
  reset: () => void;
}

let systemListenerAttached = false;

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  settings: DEFAULT_SETTINGS,
  hydrated: false,
  hydrate: async () => {
    if (get().hydrated) return;
    let raw: unknown = null;
    try {
      raw = await repos.getSetting<unknown>('app');
    } catch {
      raw = null;
    }
    // The localStorage mirror is written synchronously on every change, so it wins over
    // an IndexedDB write that may have been interrupted by a quick reload.
    const stored = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    const mirror = readMirror();
    const candidate = { ...DEFAULT_SETTINGS, ...(stored ?? {}), ...(mirror ?? {}) };
    const settings = normalizeSettings(candidate);
    set({ settings, hydrated: true });
    applyTheme(settings.theme);

    if (!systemListenerAttached && typeof window !== 'undefined') {
      systemListenerAttached = true;
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      media.addEventListener('change', () => {
        if (get().settings.theme === 'system') applyTheme('system');
      });
    }
  },
  update: async (patch) => {
    const previous = get().settings;
    let next: AppSettings = { ...previous, ...patch };
    // Keep the preset label coherent when the user edits a preset or volume.
    if (patch.soundPreset !== undefined) {
      next = { ...next, ...presetPatch(patch.soundPreset) };
    } else if (patch.sound === false) {
      next = { ...next, soundPreset: 'off' };
    } else if (patch.sound === true && previous.sound === false) {
      next = { ...next, ...presetPatch(previous.soundPreset === 'off' ? 'balanced' : previous.soundPreset) };
    } else if (patch.soundVolume !== undefined || patch.gameVolume !== undefined || patch.uiVolume !== undefined) {
      next = { ...next, soundPreset: 'balanced' };
    }
    set({ settings: next });
    if (patch.theme !== undefined) applyTheme(next.theme);
    writeMirror(next);
    try {
      await repos.setSetting('app', next);
    } catch {
      // Keep the in-memory setting; persistence can fail in restricted modes.
    }
  },
  reset: () => {
    set({ settings: DEFAULT_SETTINGS, hydrated: true });
    const resolved = resolveTheme(DEFAULT_SETTINGS.theme);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
    }
    try {
      window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } catch {
      // Storage can be unavailable in private modes.
    }
  },
}));

export function useSettings(): AppSettings {
  return useSettingsStore((state) => state.settings);
}
