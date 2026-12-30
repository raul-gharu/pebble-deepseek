/** Difficulty rules (GAME_DESIGN §8). Physics is identical in both modes. */
export type DifficultyId = 'standard' | 'easy';

export interface DifficultyConfig {
  id: DifficultyId;
  label: string;
  maxHearts: number;
  /** Starting lives; -1 means unlimited (displayed as ∞). */
  lives: number;
  /** Multiplier on enemy / boss telegraph durations (>1 = more warning). */
  telegraphScale: number;
  /** Multiplier on projectile speeds (<1 = slower projectiles). */
  projectileSpeedScale: number;
  /** Multiplier on boss exposure duration. */
  exposureScale: number;
  /** Multiplier on enemy patrol / attack speed. */
  aggression: number;
  /** Checkpoint behaviour: 'heal' (one-time refill, no respawn) or 'respawn'. */
  checkpointRespawn: boolean;
  /** Seconds of input lock after a death before the reset is applied. */
  deathLock: number;
}

export const DIFFICULTIES: Record<DifficultyId, DifficultyConfig> = {
  standard: {
    id: 'standard',
    label: 'Standard',
    maxHearts: 3,
    lives: 5,
    telegraphScale: 1,
    projectileSpeedScale: 1,
    exposureScale: 1,
    aggression: 1,
    checkpointRespawn: false,
    deathLock: 1.1,
  },
  easy: {
    id: 'easy',
    label: 'Easy',
    maxHearts: 5,
    lives: -1,
    telegraphScale: 1.35,
    projectileSpeedScale: 0.78,
    exposureScale: 1.3,
    aggression: 0.8,
    checkpointRespawn: true,
    deathLock: 1.1,
  },
};

export function difficultyFor(id: string | undefined | null): DifficultyConfig {
  return id === 'easy' ? DIFFICULTIES.easy : DIFFICULTIES.standard;
}
