/**
 * Global game constants shared by simulation, rendering and UI.
 * Logical viewport is 424x240 (16:9); everything on screen is drawn in these
 * units and scaled with nearest-neighbour filtering.
 */
export const GAME_TITLE = 'Pebble the Penguin';
export const LEVEL_SUBTITLE = 'Frostfall Coast';

export const VIEW_W = 424;
export const VIEW_H = 240;
export const TILE = 16;

/** Internal render scale used for crisp integer-ish upscaling. */
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 6;

/** Palette (see GAME_DESIGN §10). Keys are used by the renderer and CSS. */
export const PALETTE = {
  navy: '#233B5D',
  featherHi: '#426487',
  belly: '#F1F0DF',
  shadow: '#121E30',
  scarf: '#D63845',
  scarfHi: '#F05257',
  beak: '#F3A244',
  beakDark: '#C8762E',
  coast: '#72C9ED',
  icePale: '#B8E7F5',
  snow: '#F3FAFC',
  stone: '#41718D',
  cavernDeep: '#172B4D',
  cavernMid: '#427BBA',
  crystalTeal: '#62DCCD',
  crystalViolet: '#A685E8',
  waterDeep: '#153F71',
  waterMid: '#29ADC0',
  waterHi: '#73D9D7',
  coral: '#D591BE',
  harbourDark: '#28384C',
  harbourMid: '#536A7B',
  harbourLamp: '#E3A44A',
  sunsetPeach: '#F7B27A',
  sunsetAmber: '#E8834A',
  sunsetLavender: '#8E7BB5',
  gold: '#FFD447',
  white: '#FFFFFF',
  black: '#0B1420',
} as const;

/** localStorage keys (versioned inside the payload as well). */
export const STORAGE_KEYS = {
  settings: 'pebble.settings',
  intro: 'pebble.introSeen',
  run: 'pebble.run',
} as const;

export const SAVE_VERSION = 1;

/** Maximum number of simultaneously active SFX voices. */
export const MAX_SFX_VOICES = 5;

/** Frame budget after which the auto-quality controller steps down. */
export const QUALITY_SAMPLE_MS = 2000;
