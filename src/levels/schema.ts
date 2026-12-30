/**
 * Frostfall Coast level data schema (version 1).
 *
 * A level is one editable JSON document. Collision geometry lives in the
 * `chains` / `solids` arrays; art anchors (`decor`, entity coordinates) are stored
 * separately so collision and visuals can be tuned independently. The validator
 * in `src/levels/validate.ts` checks every rule documented here and the build
 * script `scripts/validate-levels.ts` fails on any error.
 */
import type { ChainDef } from '../physics/surfaces';
import type { SolidDef } from '../physics/collision';

export const LEVEL_SCHEMA_VERSION = 1;

export interface BoundsDef {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  deathY: number;
}

export interface SpawnDef {
  x: number;
  y: number;
  /** Optional initial speed along the surface tangent (lab presets). */
  v?: number;
  facing?: 1 | -1;
}

export interface WaterDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tags?: string[];
}

export interface GemDef {
  id: string;
  x: number;
  y: number;
  /** Optional palette hint 0..3; otherwise derived from the id hash. */
  tint?: number;
}

export interface HealthDef {
  id: string;
  x: number;
  y: number;
}

export interface CheckpointDef {
  id: string;
  x: number;
  y: number;
  order: number;
}

export interface SpikeDef {
  id: string;
  type: 'spikes';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface IcicleDef {
  id: string;
  type: 'icicle';
  x: number;
  y: number;
  /** Vertical distance the icicle falls before shattering (px). */
  drop: number;
  /** Seconds of shaking before it falls. */
  telegraph: number;
  /** Seconds the fallen icicle remains dangerous. */
  exposed: number;
  /** Seconds until it regrows. */
  regrow: number;
  /** Horizontal distance within which the player triggers the telegraph. */
  triggerRange: number;
}

export interface MachineryDef {
  id: string;
  type: 'machinery';
  x: number;
  y: number;
  w: number;
  h: number;
  axis: 'x' | 'y';
  /** Peak travel distance from the base position (px). */
  range: number;
  /** Full cycle period (s). */
  period: number;
  phase: number;
}

export type HazardDef = SpikeDef | IcicleDef | MachineryDef;

export type EnemyType = 'frostbot' | 'snowhopper' | 'aquabot';

export interface EnemyDef {
  id: string;
  type: EnemyType;
  x: number;
  y: number;
  /** Patrol half-extent (px) along the authored axis. */
  range?: number;
  speed?: number;
  /** hop/charge parameters */
  hopHeight?: number;
  hopPeriod?: number;
  axis?: 'x' | 'y';
}

export interface CollapseDef {
  id: string;
  chain: string;
  /** Seconds the tile cracks before breaking once stepped on. */
  delay: number;
  /** Seconds until it reforms. */
  respawn: number;
}

export interface PlatformDef {
  id: string;
  chain: string;
  solid?: string;
  axis: 'x' | 'y';
  range: number;
  period: number;
  phase: number;
}

export interface TriggerDef {
  id: string;
  /** finish: traversal end (starts chase). arena: chase end (starts boss). hint: tutorial text. */
  type: 'finish' | 'arena' | 'hint';
  x: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
}

export interface SignDef {
  id: string;
  x: number;
  y: number;
  text: string;
}

export interface DecorDef {
  id: string;
  kind: string;
  x: number;
  y: number;
  scale?: number;
  flip?: boolean;
  layer?: 'back' | 'front';
}

export interface RouteDef {
  id: string;
  label: string;
  colour: string;
}

export interface ZoneMarkerDef {
  x: number;
  label: string;
}

export interface ArenaDef {
  /** Arena floor span and left/right bounds. */
  x0: number;
  x1: number;
  floorY: number;
  /** World x of the chase start trigger (same as the finish trigger). */
  chaseStartX: number;
  /** World x where the chase ends and the arena fight begins. */
  arenaTriggerX: number;
  /** y band of the chase corridor (snowballs fall through it). */
  chaseTopY: number;
}

export interface ParallaxDef {
  palette: 'coast' | 'cavern' | 'harbour' | 'lab';
  /** World x where sunset blending starts / completes. */
  sunsetX0: number;
  sunsetX1: number;
  /** World x where the cavern palette applies (optional). */
  cavernX0?: number;
  cavernX1?: number;
}

export interface LevelJson {
  schemaVersion: number;
  id: string;
  title: string;
  music: string;
  contentVersion: string;
  bounds: BoundsDef;
  spawn: SpawnDef;
  chains: ChainDef[];
  solids: SolidDef[];
  water: WaterDef[];
  gems: GemDef[];
  health: HealthDef[];
  checkpoints: CheckpointDef[];
  hazards: HazardDef[];
  enemies: EnemyDef[];
  collapsibles?: CollapseDef[];
  platforms?: PlatformDef[];
  triggers: TriggerDef[];
  signs?: SignDef[];
  decor?: DecorDef[];
  routes?: RouteDef[];
  zones?: ZoneMarkerDef[];
  arena?: ArenaDef;
  parallax?: ParallaxDef;
  /** Optional developer notes shown in the lab. */
  notes?: string;
}

export interface LevelIssue {
  level: 'error' | 'warning';
  message: string;
}

/** Allowed material ids (must match rendering + traction tables). */
export const MATERIAL_IDS = ['snow', 'ice', 'rock', 'crystal', 'metal'] as const;
export type MaterialId = (typeof MATERIAL_IDS)[number];

/** Music track ids a level may reference (registry keys in src/audio/tracks.ts). */
export const MUSIC_IDS = ['title', 'frostfall', 'boss', 'intro', 'victory', 'gameover'] as const;
