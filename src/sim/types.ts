/** Shared simulation types: game phases, dynamic entities, events. */
import type { EnemyDef, IcicleDef, MachineryDef, CollapseDef } from '../levels/schema';

export type Phase = 'traversal' | 'chase' | 'boss' | 'results' | 'gameover';

// -----------------------------------------------------------------------------
// Enemies
// -----------------------------------------------------------------------------
export type EnemyKind = 'frostbot' | 'snowhopper' | 'aquabot';

export interface EnemyState {
  index: number;
  def: EnemyDef;
  kind: EnemyKind;
  alive: boolean;
  /** Squash fade timer after being knocked out (s). */
  defeatedT: number;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  dir: 1 | -1;
  /** frostbot: distance along patrol from home (px). snowhopper: phase within cycle. */
  t: number;
  /** snowhopper hop sub-state. */
  hopState: 'rest' | 'crouch' | 'hop' | 'land';
  hopFromX: number;
  hopToX: number;
  /** aquabot. */
  mode: 'patrol' | 'tell' | 'charge' | 'cooldown';
  modeT: number;
  vx: number;
  vy: number;
  bob: number;
  /** Set true while the enemy is vulnerable to a hit (aquabot cooldown). */
  vulnerable: boolean;
}

// -----------------------------------------------------------------------------
// Hazards
// -----------------------------------------------------------------------------
export type IciclePhase = 'idle' | 'telegraph' | 'falling' | 'fallen' | 'regrow';

export interface IcicleState {
  index: number;
  def: IcicleDef;
  phase: IciclePhase;
  t: number;
  /** Current offset of the icicle tip below its anchor y. */
  dy: number;
  vy: number;
}

export interface MachineState {
  index: number;
  def: MachineryDef;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  /** True on the tick the head reaches its full extension. */
  slammed: boolean;
}

export type CollapsePhase = 'solid' | 'cracking' | 'broken';

export interface CollapseState {
  index: number;
  def: CollapseDef;
  chainIndex: number;
  phase: CollapsePhase;
  t: number;
  /** True once the player has been warned this attempt at cracking. */
  warned: boolean;
}

// -----------------------------------------------------------------------------
// Projectiles & shockwaves (chase snowballs + boss attacks)
// -----------------------------------------------------------------------------
export interface Projectile {
  id: number;
  kind: 'snowball' | 'shard';
  /** warn: marker on the ground only; falling: airborne; burst: exploding */
  state: 'warn' | 'falling' | 'burst';
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  /** Ground y at which the ball bursts. */
  groundY: number;
  t: number;
  /** Seconds of warning before the ball drops (warn state). */
  warn: number;
  radius: number;
  /** Whether this projectile can hurt the player. */
  harmful: boolean;
}

export interface Shockwave {
  x: number;
  y: number;
  dir: 1 | -1;
  t: number;
  hit: boolean;
}

// -----------------------------------------------------------------------------
// Boss
// -----------------------------------------------------------------------------
export type BossMode = 'dormant' | 'entrance' | 'idle' | 'tell' | 'attack' | 'recover' | 'hurt' | 'defeat';
export type BossAttack = 'sweep' | 'volley' | 'drill';

export interface BossState {
  mode: BossMode;
  /** Seconds in the current mode. */
  t: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  hp: number;
  maxHp: number;
  /** Index of the next attack in the sweep -> volley -> drill cycle. */
  nextAttack: number;
  attack: BossAttack | null;
  /** Sub-state timers for the active attack. */
  fired: number;
  fireTimer: number;
  drillTargetX: number;
  drillHit: boolean;
  hitsThisWindow: number;
  shockwaves: Shockwave[];
  /** Visual spin for the drill / rotors. */
  spin: number;
  /** 0..1 telegraph glow for the renderer. */
  glow: number;
}

// -----------------------------------------------------------------------------
// Chase
// -----------------------------------------------------------------------------
export interface ChaseState {
  frontX: number;
  speed: number;
  snowTimer: number;
  ballsDropped: number;
  active: boolean;
}

// -----------------------------------------------------------------------------
// Simulation events (consumed by renderer / audio / HUD)
// -----------------------------------------------------------------------------
export type SimEvent =
  | { type: 'jump'; x: number; y: number }
  | { type: 'land'; x: number; y: number; impact: number }
  | { type: 'dive'; x: number; y: number }
  | { type: 'splash'; x: number; y: number }
  | { type: 'exitWater'; x: number; y: number }
  | { type: 'slideStart'; x: number; y: number }
  | { type: 'skid'; x: number; y: number }
  | { type: 'bump'; x: number; y: number }
  | { type: 'detach'; x: number; y: number }
  | { type: 'gem'; x: number; y: number; id: string; count: number }
  | { type: 'health'; x: number; y: number }
  | { type: 'hurt'; x: number; y: number; source: string }
  | { type: 'death'; x: number; y: number }
  | { type: 'respawn'; x: number; y: number; anchor: string }
  | { type: 'checkpoint'; id: string; x: number; y: number }
  | { type: 'enemyTelegraph'; kind: EnemyKind; x: number; y: number }
  | { type: 'enemyDefeated'; kind: EnemyKind; x: number; y: number; score: number }
  | { type: 'icicleTelegraph'; x: number; y: number }
  | { type: 'icicleFall'; x: number; y: number }
  | { type: 'icicleShatter'; x: number; y: number }
  | { type: 'machineSlam'; x: number; y: number }
  | { type: 'collapseCrack'; x: number; y: number }
  | { type: 'collapseBreak'; x: number; y: number }
  | { type: 'collapseRespawn'; x: number; y: number }
  | { type: 'extraLife'; lives: number }
  | { type: 'hint'; id: string; text: string }
  | { type: 'finish' }
  | { type: 'arena' }
  | { type: 'chaseWarn'; x: number; groundY: number }
  | { type: 'snowBurst'; x: number; y: number }
  | { type: 'bossTell'; x: number; y: number; attack: BossAttack }
  | { type: 'bossAttack'; x: number; y: number; attack: BossAttack }
  | { type: 'bossLand'; x: number; y: number }
  | { type: 'bossExposed'; x: number; y: number }
  | { type: 'bossHit'; x: number; y: number; hp: number }
  | { type: 'bossHurt'; x: number; y: number }
  | { type: 'bossDefeated'; x: number; y: number }
  | { type: 'bossCharge'; x: number; y: number }
  | { type: 'bossVolley'; x: number; y: number }
  | { type: 'defeat' }
  | { type: 'results' }
  | { type: 'gameover' };
