/** Numeric colour palette for procedural drawing (mirrors PALETTE in src/config/game.ts). */
export interface ZoneTint {
  waterDeep: number;
  waterMid: number;
  waterHi: number;
  accent: number;
  bg: number;
}

export const ZONE_HINT: Record<string, ZoneTint> = {
  coast: { waterDeep: 0x1a5a8f, waterMid: 0x29adc0, waterHi: 0x73d9d7, accent: 0xffd447, bg: 0x162b4a },
  cavern: { waterDeep: 0x102c57, waterMid: 0x1f86b8, waterHi: 0x62dccd, accent: 0xa685e8, bg: 0x0e1e3a },
  sunset: { waterDeep: 0x3a2f63, waterMid: 0x8a5c8c, waterHi: 0xf7b27a, accent: 0xffd447, bg: 0x2a1e44 },
  lab: { waterDeep: 0x153f71, waterMid: 0x29adc0, waterHi: 0x73d9d7, accent: 0x62dccd, bg: 0x101a2c },
};

export const COLORS = {
  navy: 0x233b5d,
  shadow: 0x121e30,
  white: 0xffffff,
  snow: 0xf3fafc,
  gold: 0xffd447,
  scarf: 0xd63845,
  scarfHi: 0xf05257,
  crystalTeal: 0x62dccd,
  crystalViolet: 0xa685e8,
  red: 0xe8443a,
  lamp: 0xe3a44a,
  steel: 0x9fb4c4,
  steelDark: 0x5f7789,
  harbourDark: 0x28384c,
  harbourMid: 0x536a7b,
  icePale: 0xb8e7f5,
  coral: 0xd591be,
  peach: 0xf7b27a,
  black: 0x0b1420,
  green: 0x6fcf7a,
} as const;

/** Convert an '#RRGGBB' string to a 0xRRGGBB number. */
export function hexNum(hex: string): number {
  return parseInt(hex.replace('#', ''), 16);
}
