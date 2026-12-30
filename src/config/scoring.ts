/** Centralised score values (GAME_DESIGN §8). */
export const SCORE = {
  gem: 100,
  enemy: 200,
  boss: 1000,
} as const;

/** Collecting this many pebbles in a Standard attempt awards one extra life. */
export const EXTRA_LIFE_EVERY = 100;

/** Seconds of simulation time the player is invulnerable after taking a hit. */
export const HIT_INVULNERABILITY = 2.0;
