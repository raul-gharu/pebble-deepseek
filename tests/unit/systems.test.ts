/** Versioned persistence (settings, introSeen, one unfinished run) and score constants. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SAVE_VERSION, STORAGE_KEYS } from '../../src/config/game';
import { EXTRA_LIFE_EVERY, SCORE } from '../../src/config/scoring';
import { DIFFICULTIES } from '../../src/config/difficulty';
import {
  DEFAULT_SETTINGS,
  SETTINGS_VERSION,
  sanitizeSettings,
  type Settings,
} from '../../src/systems/settings';
import { SaveStore, _memoryStorage, sanitizeRun, type RunSnapshot } from '../../src/systems/save';
import { InputManager } from '../../src/input/InputManager';

function store(): { storage: ReturnType<typeof _memoryStorage>; save: SaveStore } {
  const storage = _memoryStorage();
  return { storage, save: new SaveStore(storage) };
}

const validRun: Omit<RunSnapshot, 'version' | 'savedAt'> = {
  levelId: 'frostfall-coast',
  contentVersion: '1',
  difficulty: 'standard',
  anchor: 'cp2',
  hearts: 2,
  lives: 4,
  score: 1300,
  pebbles: ['g0001', 'g0002'],
  health: ['h1'],
  time: 93.5,
};

describe('scoring defaults', () => {
  it('matches the design defaults', () => {
    expect(SCORE).toMatchObject({ gem: 100, enemy: 200, boss: 1000 });
    expect(EXTRA_LIFE_EVERY).toBe(100);
  });

  it('defines the two difficulty rule sets', () => {
    expect(DIFFICULTIES.standard).toMatchObject({ maxHearts: 3, lives: 5, checkpointRespawn: false });
    expect(DIFFICULTIES.easy).toMatchObject({ maxHearts: 5, lives: -1, checkpointRespawn: true });
    expect(DIFFICULTIES.easy.telegraphScale).toBeGreaterThan(DIFFICULTIES.standard.telegraphScale);
    expect(DIFFICULTIES.easy.projectileSpeedScale).toBeLessThan(DIFFICULTIES.standard.projectileSpeedScale);
  });
});

describe('sanitizeSettings', () => {
  it('returns defaults for missing or garbage input', () => {
    for (const bad of [undefined, null, 42, 'x', [], {}]) {
      const s = sanitizeSettings(bad);
      expect(s).toEqual(DEFAULT_SETTINGS);
      expect(s).not.toBe(DEFAULT_SETTINGS);
    }
  });

  it('clamps volumes, text scale, touch size and opacity into range', () => {
    const s = sanitizeSettings({
      masterVolume: 9,
      musicVolume: -3,
      sfxVolume: 'loud',
      textScale: 99,
      touchScale: 0,
      touchOpacity: 5,
    });
    expect(s.masterVolume).toBe(1);
    expect(s.musicVolume).toBe(0);
    expect(s.sfxVolume).toBe(DEFAULT_SETTINGS.sfxVolume);
    expect(s.textScale).toBe(1.6);
    expect(s.touchScale).toBe(0.7);
    expect(s.touchOpacity).toBe(1);
  });

  it('coerces enums, booleans and bindings to safe values', () => {
    const s = sanitizeSettings({
      version: 0,
      difficulty: 'nightmare',
      renderQuality: 'ultra',
      muted: 'yes',
      reducedMotion: true,
      screenShake: 0,
      highContrast: true,
      toggleSlide: true,
      touchLayout: 'wheel',
      touchLeftHanded: true,
      touchAlways: 1,
      keyBindings: { left: 'KeyA', right: '', jump: 7, slide: 'KeyS', pause: 'KeyP', up: 'KeyW' },
      padBindings: { jump: 99, slide: -4, pause: 2.6 },
    });
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.difficulty).toBe('standard');
    expect(s.renderQuality).toBe('auto');
    expect(s.muted).toBe(false);
    expect(s.reducedMotion).toBe(true);
    expect(s.screenShake).toBe(true);
    expect(s.highContrast).toBe(true);
    expect(s.toggleSlide).toBe(true);
    expect(s.touchLayout).toBe('joystick');
    expect(s.touchLeftHanded).toBe(true);
    expect(s.touchAlways).toBe(false);
    expect(s.keyBindings).toEqual({
      left: 'KeyA',
      right: 'ArrowRight',
      up: 'KeyW',
      down: 'ArrowDown',
      jump: 'Space',
      slide: 'KeyS',
      pause: 'KeyP',
    });
    expect(s.padBindings).toEqual({ jump: 19, slide: 0, pause: 3 });
    const custom: Settings = { ...DEFAULT_SETTINGS, difficulty: 'easy', renderQuality: 'low', muted: true };
    expect(sanitizeSettings(custom)).toEqual(custom);
  });
});

describe('sanitizeRun', () => {
  it('accepts a well-formed run and fills defaults', () => {
    const run = sanitizeRun({ ...validRun, version: SAVE_VERSION, savedAt: 1234 });
    expect(run).toEqual({ ...validRun, version: SAVE_VERSION, savedAt: 1234 });
    const noLists = sanitizeRun({ ...validRun, version: SAVE_VERSION, pebbles: 'nope' });
    expect(noLists?.pebbles).toEqual([]);
    expect(noLists?.health).toEqual(['h1']);
    expect(noLists?.savedAt).toBe(0);
  });

  it('rejects wrong versions, unknown anchors, bad types and negative numbers', () => {
    const ok = { ...validRun, version: SAVE_VERSION };
    expect(sanitizeRun(null)).toBeNull();
    expect(sanitizeRun('x')).toBeNull();
    expect(sanitizeRun({ ...ok, version: SAVE_VERSION + 1 })).toBeNull();
    expect(sanitizeRun({ ...ok, anchor: 'moon' })).toBeNull();
    expect(sanitizeRun({ ...ok, difficulty: 'hard' })).toBeNull();
    expect(sanitizeRun({ ...ok, levelId: 5 })).toBeNull();
    expect(sanitizeRun({ ...ok, hearts: 0 })).toBeNull();
    expect(sanitizeRun({ ...ok, lives: -2 })).toBeNull();
    expect(sanitizeRun({ ...ok, score: -1 })).toBeNull();
    expect(sanitizeRun({ ...ok, time: Number.NaN })).toBeNull();
  });

  it('drops non-string pebble ids and caps the list', () => {
    const big = Array.from({ length: 2500 }, (_, i) => `g${i}`);
    const run = sanitizeRun({ ...validRun, version: SAVE_VERSION, pebbles: [...big, 3, null, 'g'] });
    expect(run?.pebbles.length).toBe(2000);
    expect(run?.pebbles.every((p) => typeof p === 'string')).toBe(true);
  });
});

describe('SaveStore', () => {
  it('round-trips settings, introSeen and one unfinished run', () => {
    const { storage, save } = store();
    expect(save.loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(save.loadIntroSeen()).toBe(false);
    expect(save.loadRun()).toBeNull();

    const custom: Settings = {
      ...DEFAULT_SETTINGS,
      difficulty: 'easy',
      musicVolume: 0.25,
      textScale: 1.3,
      highContrast: true,
    };
    save.saveSettings(custom);
    expect(save.loadSettings()).toEqual(custom);

    save.saveIntroSeen(true);
    expect(save.loadIntroSeen()).toBe(true);
    expect(JSON.parse(storage.getItem(STORAGE_KEYS.intro) as string)).toEqual({
      version: SAVE_VERSION,
      seen: true,
    });

    save.saveRun(validRun);
    const loaded = save.loadRun();
    expect(loaded).toMatchObject(validRun);
    expect(loaded?.version).toBe(SAVE_VERSION);
    expect(typeof loaded?.savedAt).toBe('number');

    // Only one unfinished run is kept: saving again overwrites it.
    save.saveRun({ ...validRun, anchor: 'chase', score: 2000 });
    expect(save.loadRun()).toMatchObject({ anchor: 'chase', score: 2000 });

    save.clearRun();
    expect(save.loadRun()).toBeNull();
    save.clearRun(); // idempotent
  });

  it('ignores corrupted or truncated storage entries instead of throwing', () => {
    const { storage, save } = store();
    storage.setItem(STORAGE_KEYS.settings, '{not json');
    storage.setItem(STORAGE_KEYS.intro, '"yes"');
    storage.setItem(STORAGE_KEYS.run, '{"version":1');
    expect(save.loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(save.loadIntroSeen()).toBe(false);
    expect(save.loadRun()).toBeNull();
    storage.setItem(STORAGE_KEYS.intro, JSON.stringify({ version: 1, seen: 'true' }));
    expect(save.loadIntroSeen()).toBe(false);
  });

  it('migrates settings written by an older schema version and persists the new shape', () => {
    const { storage, save } = store();
    storage.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify({ version: 0, difficulty: 'easy', masterVolume: 0.5, mysteryFlag: true }),
    );
    const s = save.loadSettings();
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.difficulty).toBe('easy');
    expect(s.masterVolume).toBe(0.5);
    expect((s as unknown as Record<string, unknown>).mysteryFlag).toBeUndefined();
    const persisted = JSON.parse(storage.getItem(STORAGE_KEYS.settings) as string);
    expect(persisted.version).toBe(SETTINGS_VERSION);
    expect(persisted.mysteryFlag).toBeUndefined();
  });

  it('degrades to memory when storage throws (private browsing / quota)', () => {
    const broken = {
      getItem: (): string | null => {
        throw new Error('denied');
      },
      setItem: (): void => {
        throw new Error('quota');
      },
      removeItem: (): void => {
        throw new Error('denied');
      },
    };
    const save = new SaveStore(broken);
    expect(save.loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(save.loadRun()).toBeNull();
    expect(() => save.saveSettings(DEFAULT_SETTINGS)).not.toThrow();
    expect(() => save.saveRun(validRun)).not.toThrow();
    expect(() => save.clearRun()).not.toThrow();
  });

  it('never persists a run whose version or anchor is invalid', () => {
    const { storage, save } = store();
    storage.setItem(STORAGE_KEYS.run, JSON.stringify({ ...validRun, version: 99 }));
    expect(save.loadRun()).toBeNull();
  });
});

describe('gamepad remap capture', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reports the first freshly pressed button, ignores held ones and stops when cancelled', () => {
    vi.useFakeTimers();
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false }));
    const pad = {
      connected: true,
      id: 'Test Pad',
      index: 0,
      mapping: 'standard',
      buttons,
      axes: [0, 0, 0, 0],
    };
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const input = new InputManager(() => DEFAULT_SETTINGS);

    buttons[0].pressed = true; // already held when the player clicks the remap button
    const seen: number[] = [];
    input.captureNextPad((i) => seen.push(i));
    vi.advanceTimersByTime(48);
    expect(seen).toEqual([]);
    buttons[0].pressed = false;
    vi.advanceTimersByTime(48);
    buttons[2].pressed = true; // X
    vi.advanceTimersByTime(48);
    expect(seen).toEqual([2]);
    buttons[5].pressed = true; // capture has ended, so later presses are ignored
    vi.advanceTimersByTime(48);
    expect(seen).toEqual([2]);

    // a second capture can be started, and a keyboard capture cancels it
    const second: number[] = [];
    input.captureNextPad((i) => second.push(i));
    vi.advanceTimersByTime(20);
    input.captureNextKey(() => undefined);
    buttons[1].pressed = true;
    vi.advanceTimersByTime(48);
    expect(second).toEqual([]);
    input.cancelCapture();

    // and a capture can be cancelled explicitly without picking anything up
    const third: number[] = [];
    input.captureNextPad((i) => third.push(i));
    vi.advanceTimersByTime(20);
    input.cancelCapture();
    buttons[3].pressed = true;
    vi.advanceTimersByTime(48);
    expect(third).toEqual([]);
  });
});
