/**
 * Asset manifest + Phaser loading/animation helpers.
 * Every file listed here is produced by scripts/generate-assets.py and
 * scripts/generate-audio.py (see ASSET_LICENSES.md).
 */
import type Phaser from 'phaser';
import pebbleMeta from './pebbleAnimations.json';

// Absolute asset base so URLs also resolve when used from CSS custom properties
export const BASE =
  typeof document !== 'undefined' ? new URL('./assets/', document.baseURI).href : './assets/';

export interface SheetSpec {
  file: string;
  frameWidth: number;
  frameHeight: number;
}

export const SHEETS: Record<string, SheetSpec> = {
  pebble: { file: 'characters/pebble.png', frameWidth: 48, frameHeight: 48 },
  frostbot: { file: 'enemies/frostbot.png', frameWidth: 32, frameHeight: 32 },
  snowhopper: { file: 'enemies/snowhopper.png', frameWidth: 32, frameHeight: 32 },
  aquabot: { file: 'enemies/aquabot.png', frameWidth: 40, frameHeight: 32 },
  boss: { file: 'bosses/captain-blubber.png', frameWidth: 96, frameHeight: 72 },
  gems: { file: 'items/gems.png', frameWidth: 16, frameHeight: 16 },
  health: { file: 'items/health.png', frameWidth: 16, frameHeight: 16 },
  fx: { file: 'items/fx.png', frameWidth: 16, frameHeight: 16 },
  hearts: { file: 'ui/hearts.png', frameWidth: 12, frameHeight: 12 },
  icons: { file: 'ui/icons.png', frameWidth: 16, frameHeight: 16 },
  props: { file: 'environments/props.png', frameWidth: 32, frameHeight: 48 },
  font: { file: 'fonts/pixel5x7.png', frameWidth: 6, frameHeight: 8 },
};

export const IMAGES: Record<string, string> = {
  logo: 'ui/logo.png',
  sky_coast: 'backgrounds/coast_sky.png',
  far_coast: 'backgrounds/coast_far.png',
  mid_coast: 'backgrounds/coast_mid.png',
  sky_cavern: 'backgrounds/cavern_sky.png',
  far_cavern: 'backgrounds/cavern_far.png',
  mid_cavern: 'backgrounds/cavern_mid.png',
  sky_sunset: 'backgrounds/sunset_sky.png',
  mid_sunset: 'backgrounds/sunset_mid.png',
  sky_title: 'backgrounds/title_sky.png',
  fg_title: 'backgrounds/title_fg.png',
  intro_1: 'intro/intro_1.png',
  intro_2: 'intro/intro_2.png',
  intro_3: 'intro/intro_3.png',
  intro_4: 'intro/intro_4.png',
  intro_5: 'intro/intro_5.png',
};

/** Prop names in atlas order (8 columns, 32x48 cells). */
export const PROP_NAMES = [
  'snow_tuft',
  'spire',
  'colony',
  'crystal_cluster',
  'crystal_flower',
  'crate',
  'lamp',
  'banner',
  'ruin_pillar',
  'frozen_fall',
  'arch',
  'ruin_arch',
  'crane',
  'beacon',
  'signpost',
  'penguin_flag',
] as const;
export type PropName = (typeof PROP_NAMES)[number];
export const PROP_INDEX: Record<string, number> = Object.fromEntries(PROP_NAMES.map((n, i) => [n, i]));

export const MUSIC_TRACKS = {
  title: { file: 'music/title.wav', loop: true, bpm: 120 },
  frostfall: { file: 'music/frostfall.wav', loop: true, bpm: 150 },
  boss: { file: 'music/boss.wav', loop: true, bpm: 160 },
  intro: { file: 'music/intro.wav', loop: false, bpm: 100 },
  victory: { file: 'music/victory.wav', loop: false, bpm: 132 },
  gameover: { file: 'music/gameover.wav', loop: false, bpm: 112 },
} as const;
export type MusicId = keyof typeof MUSIC_TRACKS;

export const SFX_KEYS = [
  'jump',
  'land',
  'dive',
  'splash',
  'exit_water',
  'slide_start',
  'skid',
  'bump',
  'detach',
  'gem',
  'health',
  'extra_life',
  'checkpoint',
  'hurt',
  'death',
  'respawn',
  'telegraph',
  'enemy_defeat',
  'enemy_hurt',
  'icicle_telegraph',
  'icicle_fall',
  'icicle_shatter',
  'machine_slam',
  'collapse_crack',
  'collapse_break',
  'collapse_respawn',
  'chase_warn',
  'snow_burst',
  'snowball_warn',
  'boss_tell',
  'boss_attack',
  'boss_land',
  'boss_hit',
  'boss_block',
  'boss_defeat',
  'boss_charge',
  'boss_volley',
  'finish',
  'arena',
  'hint',
  'results',
  'gameover',
  'ui_move',
  'ui_select',
  'ui_back',
  'pause',
] as const;
export type SfxKey = (typeof SFX_KEYS)[number];

/** Pebble animation table from the generator manifest. */
export const PEBBLE_ANIMS = pebbleMeta.animations as Record<string, { row: number; frames: number }>;
export const PEBBLE_COLS = 8;

export const PEBBLE_ANIM_DEFS: Record<
  string,
  { row: number; frames: number; frameRate: number; repeat: number }
> = {
  idle: { ...PEBBLE_ANIMS.idle, frameRate: 5, repeat: -1 },
  idle_impatient: { ...PEBBLE_ANIMS.idle_impatient, frameRate: 6, repeat: -1 },
  walk: { ...PEBBLE_ANIMS.walk, frameRate: 13, repeat: -1 },
  run: { ...PEBBLE_ANIMS.run, frameRate: 16, repeat: -1 },
  sprint: { ...PEBBLE_ANIMS.sprint, frameRate: 19, repeat: -1 },
  slide: { ...PEBBLE_ANIMS.slide, frameRate: 12, repeat: -1 },
  skid: { ...PEBBLE_ANIMS.skid, frameRate: 12, repeat: -1 },
  jump: { ...PEBBLE_ANIMS.jump, frameRate: 12, repeat: 0 },
  fall: { ...PEBBLE_ANIMS.fall, frameRate: 8, repeat: -1 },
  land: { ...PEBBLE_ANIMS.land, frameRate: 16, repeat: 0 },
  dive: { ...PEBBLE_ANIMS.dive, frameRate: 10, repeat: -1 },
  swim: { ...PEBBLE_ANIMS.swim, frameRate: 10, repeat: -1 },
  swim_fast: { ...PEBBLE_ANIMS.swim_fast, frameRate: 15, repeat: -1 },
  hurt: { ...PEBBLE_ANIMS.hurt, frameRate: 10, repeat: 0 },
  victory: { ...PEBBLE_ANIMS.victory, frameRate: 8, repeat: -1 },
  defeat: { ...PEBBLE_ANIMS.defeat, frameRate: 8, repeat: -1 },
};

/** Load every image/sheet/audio asset into the Phaser caches. */
export function preloadAll(scene: Phaser.Scene): void {
  for (const [key, spec] of Object.entries(SHEETS)) {
    scene.load.spritesheet(key, BASE + spec.file, {
      frameWidth: spec.frameWidth,
      frameHeight: spec.frameHeight,
    });
  }
  for (const [key, file] of Object.entries(IMAGES)) {
    scene.load.image(key, BASE + file);
  }
  for (const [id, t] of Object.entries(MUSIC_TRACKS)) {
    scene.load.audio(`music_${id}`, [BASE + t.file]);
  }
  for (const key of SFX_KEYS) {
    scene.load.audio(`sfx_${key}`, [`${BASE}sounds/${key}.wav`]);
  }
}

function frameRange(row: number, frames: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < frames; i++) out.push(row * PEBBLE_COLS + i);
  return out;
}

/** Create all global sprite animations (idempotent). */
export function createAnims(scene: Phaser.Scene): void {
  const anims = scene.anims;
  if (anims.exists('pebble-idle')) return;
  for (const [name, def] of Object.entries(PEBBLE_ANIM_DEFS)) {
    anims.create({
      key: `pebble-${name}`,
      frames: frameRange(def.row, def.frames).map((frame) => ({ key: 'pebble', frame })),
      frameRate: def.frameRate,
      repeat: def.repeat,
    });
  }
  anims.create({
    key: 'frostbot-move',
    frames: frameRange(0, 4).map((frame) => ({ key: 'frostbot', frame })),
    frameRate: 8,
    repeat: -1,
  });
  anims.create({
    key: 'snowhopper-idle',
    frames: [{ key: 'snowhopper', frame: 0 }],
    frameRate: 1,
    repeat: -1,
  });
  anims.create({
    key: 'aquabot-patrol',
    frames: frameRange(0, 2).map((frame) => ({ key: 'aquabot', frame })),
    frameRate: 5,
    repeat: -1,
  });
  anims.create({ key: 'aquabot-tell', frames: [{ key: 'aquabot', frame: 2 }], frameRate: 1, repeat: -1 });
  anims.create({ key: 'aquabot-dazed', frames: [{ key: 'aquabot', frame: 3 }], frameRate: 1, repeat: -1 });
  anims.create({ key: 'boss-hover', frames: [{ key: 'boss', frame: 0 }], frameRate: 1, repeat: -1 });
  anims.create({ key: 'boss-tell', frames: [{ key: 'boss', frame: 1 }], frameRate: 1, repeat: -1 });
  anims.create({ key: 'boss-recover', frames: [{ key: 'boss', frame: 2 }], frameRate: 1, repeat: -1 });
  anims.create({ key: 'boss-hurt', frames: [{ key: 'boss', frame: 3 }], frameRate: 1, repeat: -1 });
  anims.create({ key: 'boss-defeat', frames: [{ key: 'boss', frame: 4 }], frameRate: 1, repeat: -1 });
  anims.create({
    key: 'gem-shine',
    frames: frameRange(0, 2).map((frame) => ({ key: 'gems', frame })),
    frameRate: 3,
    repeat: -1,
  });
  anims.create({
    key: 'health-bob',
    frames: frameRange(0, 2).map((frame) => ({ key: 'health', frame })),
    frameRate: 3,
    repeat: -1,
  });
  anims.create({ key: 'snowflake', frames: [{ key: 'fx', frame: 3 }], frameRate: 1, repeat: -1 });
  anims.create({ key: 'snowball', frames: [{ key: 'fx', frame: 0 }], frameRate: 1, repeat: -1 });
  anims.create({
    key: 'burst',
    frames: [1, 2].map((frame) => ({ key: 'fx', frame })),
    frameRate: 14,
    repeat: 0,
  });
}
