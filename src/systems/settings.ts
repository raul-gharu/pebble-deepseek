/** Player-facing settings (persisted, validated, with safe defaults). */
import type { DifficultyId } from '../config/difficulty';

export type QualitySetting = 'auto' | 'low' | 'medium' | 'high';
export type TouchLayout = 'joystick' | 'dpad';

export interface Settings {
  /** Schema version of the persisted settings object. */
  version: number;
  difficulty: DifficultyId;
  renderQuality: QualitySetting;
  /** 0..1 linear volumes. */
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  muted: boolean;
  /** Accessibility. */
  reducedMotion: boolean;
  screenShake: boolean;
  /** HUD / dialogue text scale. */
  textScale: number;
  highContrast: boolean;
  /** Toggle-to-slide assist: pressing slide latches it until pressed again. */
  toggleSlide: boolean;
  /** Touch controls. */
  touchScale: number;
  touchOpacity: number;
  touchLayout: TouchLayout;
  /** Swap the left/right hand side of touch controls (left-handed mode). */
  touchLeftHanded: boolean;
  /** Show touch controls even when a keyboard/gamepad is present. */
  touchAlways: boolean;
  /** Keyboard bindings: action -> KeyboardEvent.code. */
  keyBindings: {
    left: string;
    right: string;
    up: string;
    down: string;
    jump: string;
    slide: string;
    pause: string;
  };
  /** Gamepad bindings: action -> button index. */
  padBindings: {
    jump: number;
    slide: number;
    pause: number;
  };
}

export const SETTINGS_VERSION = 1;

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  difficulty: 'standard',
  renderQuality: 'auto',
  masterVolume: 0.8,
  musicVolume: 0.7,
  sfxVolume: 0.8,
  muted: false,
  reducedMotion: false,
  screenShake: true,
  textScale: 1,
  highContrast: false,
  toggleSlide: false,
  touchScale: 1,
  touchOpacity: 0.75,
  touchLayout: 'joystick',
  touchLeftHanded: false,
  touchAlways: false,
  keyBindings: {
    left: 'ArrowLeft',
    right: 'ArrowRight',
    up: 'ArrowUp',
    down: 'ArrowDown',
    jump: 'Space',
    slide: 'ShiftLeft',
    pause: 'Escape',
  },
  padBindings: { jump: 0, slide: 2, pause: 9 },
};

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const str = (v: unknown, fallback: string): string =>
  typeof v === 'string' && v.length > 0 && v.length < 32 ? v : fallback;

/** Validate / coerce any parsed JSON into a complete Settings object. Never throws. */
export function sanitizeSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const kb = (s.keyBindings && typeof s.keyBindings === 'object' ? s.keyBindings : {}) as Record<
    string,
    unknown
  >;
  const pb = (s.padBindings && typeof s.padBindings === 'object' ? s.padBindings : {}) as Record<
    string,
    unknown
  >;
  const q = ['auto', 'low', 'medium', 'high'].includes(String(s.renderQuality))
    ? (s.renderQuality as QualitySetting)
    : d.renderQuality;
  const out: Settings = {
    version: SETTINGS_VERSION,
    difficulty: s.difficulty === 'easy' ? 'easy' : 'standard',
    renderQuality: q,
    masterVolume: clamp01(num(s.masterVolume, d.masterVolume)),
    musicVolume: clamp01(num(s.musicVolume, d.musicVolume)),
    sfxVolume: clamp01(num(s.sfxVolume, d.sfxVolume)),
    muted: bool(s.muted, d.muted),
    reducedMotion: bool(s.reducedMotion, d.reducedMotion),
    screenShake: bool(s.screenShake, d.screenShake),
    textScale: Math.max(0.85, Math.min(1.6, num(s.textScale, d.textScale))),
    highContrast: bool(s.highContrast, d.highContrast),
    toggleSlide: bool(s.toggleSlide, d.toggleSlide),
    touchScale: Math.max(0.7, Math.min(1.5, num(s.touchScale, d.touchScale))),
    touchOpacity: Math.max(0.25, Math.min(1, num(s.touchOpacity, d.touchOpacity))),
    touchLayout: s.touchLayout === 'dpad' ? 'dpad' : 'joystick',
    touchLeftHanded: bool(s.touchLeftHanded, d.touchLeftHanded),
    touchAlways: bool(s.touchAlways, d.touchAlways),
    keyBindings: {
      left: str(kb.left, d.keyBindings.left),
      right: str(kb.right, d.keyBindings.right),
      up: str(kb.up, d.keyBindings.up),
      down: str(kb.down, d.keyBindings.down),
      jump: str(kb.jump, d.keyBindings.jump),
      slide: str(kb.slide, d.keyBindings.slide),
      pause: str(kb.pause, d.keyBindings.pause),
    },
    padBindings: {
      jump: Math.max(0, Math.min(19, Math.round(num(pb.jump, d.padBindings.jump)))),
      slide: Math.max(0, Math.min(19, Math.round(num(pb.slide, d.padBindings.slide)))),
      pause: Math.max(0, Math.min(19, Math.round(num(pb.pause, d.padBindings.pause)))),
    },
  };
  return out;
}
