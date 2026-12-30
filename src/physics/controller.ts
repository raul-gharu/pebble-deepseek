/**
 * Pebble's player controller — a pure, deterministic simulation step that has
 * no dependency on Phaser or the DOM.
 *
 * Three movement modes:
 *  - ground: the player is attached to a surface chain at arc-length coordinate
 *            `s`, with signed tangential speed `v` (px/s along the chain). Gravity,
 *            input, friction and braking act in the local tangent frame. Curves are
 *            followed continuously; adhesion fails when the track would need to pull.
 *  - air:    free flight with world-down gravity, air control, variable jump height,
 *            one dive per airborne period, and substepped collision.
 *  - swim:   inside an authored water volume; 8-directional acceleration, drag,
 *            no oxygen limit, launch out of the surface with jump.
 *
 * Contact state (`move`), action state (`sliding`, `diving`) and damage
 * invulnerability (`invuln`) are independent fields so they can overlap freely.
 */
import {
  ADHESION_TOLERANCE,
  AIR_ACCEL,
  CONTACT_SKIN,
  COYOTE_TIME,
  DIVE_IMPULSE_X,
  DIVE_IMPULSE_Y,
  DIVE_RESULTANT_CAP,
  GRAVITY,
  GROUND_ACCEL,
  GROUND_BRAKING,
  JUMP_BUFFER_TIME,
  JUMP_CUT_SPEED,
  JUMP_IMPULSE,
  JUNCTION_MIN_DOT,
  LAND_MIN_UP_NORMAL,
  MIN_LAND_IMPACT,
  MAX_FALL_SPEED,
  MAX_SUBSTEP_DISTANCE,
  PLAYER_RADIUS,
  ROLL_MAX_SPEED,
  RUN_MAX_SPEED,
  SAFETY_MAX_SPEED,
  SLIDE_MAX_SPEED,
  SLIDE_MIN_SPEED,
  SLOPE_GRAVITY_SCALE,
  SWIM_ACCEL,
  SWIM_DRAG_IDLE,
  SWIM_DRAG_MOVING,
  SWIM_ENTRY_RETENTION,
  SWIM_EXIT_RETENTION,
  SWIM_LAUNCH_DEPTH,
  SWIM_LAUNCH_SPEED,
  SWIM_SPEED,
  WATER_HYSTERESIS,
  WATER_REENTRY_COOLDOWN,
  tractionFor,
} from '../config/physics';
import { GeometryIndex, circleVsSolid, findChainContact, queryNearbySolids } from './collision';
import type { ChainContact } from './collision';
import { Chain, chainEnd, chainStart, closestOnChain, sampleChain, wrapS } from './surfaces';
import { clamp, posMod } from './math';

/** Normalised action snapshot consumed by the simulation. One tick = FIXED_DT. */
export interface InputFrame {
  /** -1..1 horizontal input. */
  x: number;
  /** -1..1 vertical input (swimming only; -1 is up). */
  y: number;
  jumpPressed: boolean;
  jumpHeld: boolean;
  jumpReleased: boolean;
  slidePressed: boolean;
  slideHeld: boolean;
  slideReleased: boolean;
}

export function emptyInput(): InputFrame {
  return {
    x: 0,
    y: 0,
    jumpPressed: false,
    jumpHeld: false,
    jumpReleased: false,
    slidePressed: false,
    slideHeld: false,
    slideReleased: false,
  };
}

export type MoveState = 'ground' | 'air' | 'swim';

export interface WaterVolume {
  index: number;
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tags: string[];
}

export interface LevelBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Falling below this y is fatal. */
  deathY: number;
}

export interface WorldQuery {
  geo: GeometryIndex;
  waters: WaterVolume[];
  bounds: LevelBounds;
}

export type PlayerEvent =
  'jump' | 'land' | 'dive' | 'splash' | 'exitWater' | 'slideStart' | 'skid' | 'bump' | 'detach' | 'fell';

export interface PlayerState {
  /** Collider centre in world px. */
  x: number;
  y: number;
  /** World velocity (px/s); kept in sync with the tangent frame while grounded. */
  vx: number;
  vy: number;
  move: MoveState;
  /** Grounded transport data. */
  chain: number;
  s: number;
  v: number;
  facing: 1 | -1;
  sliding: boolean;
  diving: boolean;
  diveAvailable: boolean;
  /** Seconds since last touching ground (airborne time). */
  airTime: number;
  coyoteTimer: number;
  jumpBufferTimer: number;
  jumpCutArmed: boolean;
  jumped: boolean;
  lastGroundTx: number;
  lastGroundTy: number;
  lastGroundNx: number;
  lastGroundNy: number;
  lastGroundChain: number;
  lastGroundS: number;
  waterId: number;
  waterCooldown: number;
  /** Damage invulnerability remaining (simulation seconds). */
  invuln: number;
  dead: boolean;
  /** Tangent angle of the supporting surface (radians) for rendering. */
  angle: number;
  /** Last adhesion margin (px/s²): negative means the track is pulling. */
  adhesion: number;
  lowCeiling: boolean;
  speed: number;
}

/** Visual standing height above the collider support, used for ceiling clearance probes (px). */
const STANDING_LIFT = 10;

const scratchChains: number[] = [];
const scratchSolids: number[] = [];

export function createPlayerState(): PlayerState {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    move: 'air',
    chain: 0,
    s: 0,
    v: 0,
    facing: 1,
    sliding: false,
    diving: false,
    diveAvailable: true,
    airTime: 0,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    jumpCutArmed: false,
    jumped: false,
    lastGroundTx: 1,
    lastGroundTy: 0,
    lastGroundNx: 0,
    lastGroundNy: -1,
    lastGroundChain: 0,
    lastGroundS: 0,
    waterId: -1,
    waterCooldown: 0,
    invuln: 0,
    dead: false,
    angle: 0,
    adhesion: 0,
    lowCeiling: false,
    speed: 0,
  };
}

/** A resolved, validated place to stand: a chain, an arc-length coordinate and a facing. */
export interface SpawnAnchor {
  chain: number;
  s: number;
  v?: number;
  facing?: 1 | -1;
}

/**
 * Find the best ground anchor for an authored spawn point: the nearest chain
 * point whose surface is roughly floor-like. Used when loading levels and when
 * validating spawn data.
 */
export function findSpawnAnchor(geo: GeometryIndex, x: number, y: number): SpawnAnchor | null {
  let best: { chain: number; s: number; score: number } | null = null;
  for (const chain of geo.chains) {
    if (chain.dynamic) continue;
    const c = closestOnChain(chain, x, y);
    // Prefer surfaces whose playable side faces up (floors rather than walls/ceilings).
    const upness = -c.sny;
    if (upness < 0.2) continue;
    const score = c.dist + (1 - upness) * 40;
    if (!best || score < best.score) best = { chain: chain.index, s: c.s, score };
  }
  if (!best) return null;
  return { chain: best.chain, s: best.s, v: 0, facing: 1 };
}

/** Place the player standing on a chain point (used for spawns, checkpoints, resets and tests). */
export function placeOnGround(p: PlayerState, geo: GeometryIndex, anchor: SpawnAnchor): void {
  const chain = geo.chains[anchor.chain];
  const s = chain.closed ? posMod(anchor.s, chain.length) : clamp(anchor.s, 0, chain.length);
  const f = sampleChain(chain, s);
  p.x = f.x + f.nx * PLAYER_RADIUS;
  p.y = f.y + f.ny * PLAYER_RADIUS;
  p.move = 'ground';
  p.chain = anchor.chain;
  p.s = s;
  p.v = anchor.v ?? 0;
  p.facing = anchor.facing ?? 1;
  p.vx = f.tx * p.v;
  p.vy = f.ty * p.v;
  p.angle = Math.atan2(f.ty, f.tx);
  p.sliding = false;
  p.diving = false;
  p.diveAvailable = true;
  p.airTime = 0;
  p.coyoteTimer = COYOTE_TIME;
  p.jumpBufferTimer = 0;
  p.jumpCutArmed = false;
  p.jumped = false;
  p.lastGroundTx = f.tx;
  p.lastGroundTy = f.ty;
  p.lastGroundNx = f.nx;
  p.lastGroundNy = f.ny;
  p.lastGroundChain = anchor.chain;
  p.lastGroundS = s;
  p.waterId = -1;
  p.waterCooldown = 0;
  p.dead = false;
  p.adhesion = 0;
  p.lowCeiling = false;
  p.speed = Math.abs(p.v);
}

/** Place the player airborne (spawn presets, lab fixtures). */
export function placeInAir(p: PlayerState, x: number, y: number, vx: number, vy: number): void {
  p.x = x;
  p.y = y;
  p.vx = vx;
  p.vy = vy;
  p.move = 'air';
  p.v = 0;
  p.sliding = false;
  p.diving = false;
  p.diveAvailable = true;
  p.airTime = 0;
  p.coyoteTimer = 0;
  p.jumpBufferTimer = 0;
  p.jumpCutArmed = false;
  p.jumped = true;
  p.waterId = -1;
  p.waterCooldown = 0;
  p.dead = false;
  p.speed = Math.hypot(vx, vy);
}

// ---------------------------------------------------------------------------
// Public step
// ---------------------------------------------------------------------------

export function stepPlayer(
  p: PlayerState,
  input: InputFrame,
  world: WorldQuery,
  dt: number,
  events: PlayerEvent[],
): void {
  if (p.dead) return;
  const ix = clamp(input.x, -1, 1);
  const iy = clamp(input.y, -1, 1);

  if (p.jumpBufferTimer > 0) p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
  if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);
  if (p.waterCooldown > 0) p.waterCooldown = Math.max(0, p.waterCooldown - dt);
  if (input.jumpPressed) p.jumpBufferTimer = JUMP_BUFFER_TIME;

  if (p.move === 'ground') {
    const water = waterContaining(world.waters, p.x, p.y);
    if (water && p.waterCooldown <= 0) enterWater(p, water, events);
    else stepGround(p, input, ix, world, dt, events);
  } else if (p.move === 'air') {
    stepAir(p, input, ix, world, dt, events);
    if (!p.dead && p.move === 'air' && p.waterCooldown <= 0) {
      const water = waterContaining(world.waters, p.x, p.y);
      if (water) enterWater(p, water, events);
    }
  } else {
    stepSwim(p, input, ix, iy, world, dt, events);
  }

  p.speed = Math.hypot(p.vx, p.vy);

  // Out-of-world: fatal fall handled by the run rules.
  const b = world.bounds;
  if (!p.dead && (p.y > b.deathY || p.x < b.minX - 400 || p.x > b.maxX + 400 || p.y < b.minY - 3000)) {
    p.dead = true;
    events.push('fell');
  }
}

// ---------------------------------------------------------------------------
// Water helpers
// ---------------------------------------------------------------------------

export function waterContaining(waters: WaterVolume[], x: number, y: number): WaterVolume | null {
  for (const w of waters) {
    if (x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h) return w;
  }
  return null;
}

function enterWater(p: PlayerState, water: WaterVolume, events: PlayerEvent[]): void {
  p.move = 'swim';
  p.waterId = water.index;
  p.sliding = false;
  p.diving = false;
  p.v = 0;
  p.vx *= SWIM_ENTRY_RETENTION;
  p.vy *= SWIM_ENTRY_RETENTION;
  p.diveAvailable = true;
  p.jumped = false;
  p.jumpCutArmed = false;
  p.coyoteTimer = 0;
  p.airTime = 0;
  events.push('splash');
}

function exitWater(p: PlayerState, events: PlayerEvent[], keep: number): void {
  p.move = 'air';
  p.waterId = -1;
  p.waterCooldown = WATER_REENTRY_COOLDOWN;
  p.vx *= keep;
  p.vy *= keep;
  p.sliding = false;
  p.diving = false;
  p.diveAvailable = true;
  p.jumped = false;
  p.airTime = 0;
  p.coyoteTimer = 0;
  events.push('exitWater');
}

// ---------------------------------------------------------------------------
// Ground
// ---------------------------------------------------------------------------

function frictionToward(v: number, decel: number, dt: number, floor: number): number {
  const amount = decel * dt;
  if (v > 0) {
    const nv = v - amount;
    return nv < floor ? Math.max(floor, 0) : nv;
  }
  if (v < 0) {
    const nv = v + amount;
    return nv > -floor ? Math.min(-floor, 0) : nv;
  }
  return 0;
}

/** Standing-height clearance probe: true when there is room under any ceiling to stand. */
export function hasStandingClearance(p: PlayerState, chain: Chain, geo: GeometryIndex): boolean {
  const f = sampleChain(chain, p.s);
  const lift = PLAYER_RADIUS + STANDING_LIFT;
  const px = f.x + f.nx * lift;
  const py = f.y + f.ny * lift;
  const probeR = PLAYER_RADIUS - 2;
  const c = findChainContact(geo, px, py, probeR, 0, scratchChains);
  if (c) return false;
  const ids = queryNearbySolids(geo, px, py, probeR + 2, scratchSolids);
  for (const id of ids) {
    if (circleVsSolid(geo.solids[id], px, py, probeR)) return false;
  }
  return true;
}

function penetratesSolid(geo: GeometryIndex, x: number, y: number, radius: number): boolean {
  const ids = queryNearbySolids(geo, x, y, radius + 2, scratchSolids);
  for (const id of ids) {
    if (circleVsSolid(geo.solids[id], x, y, radius)) return true;
  }
  return false;
}

interface TransitionResult {
  chain: number;
  s: number;
  /** Tangent alignment factor applied to speed for sharp corners. */
  dot: number;
}

/** Choose the best forward continuation from the end of `chain`. */
function transitionForward(geo: GeometryIndex, chain: Chain): TransitionResult | null {
  if (chain.next.length === 0) return null;
  const end = chainEnd(chain);
  let best: TransitionResult | null = null;
  for (const idx of chain.next) {
    const cand = geo.chains[idx];
    const st = chainStart(cand);
    const d = end.tx * st.tx + end.ty * st.ty;
    if (d < JUNCTION_MIN_DOT) continue;
    if (!best || d > best.dot) best = { chain: idx, s: 0, dot: d };
  }
  return best;
}

/** Choose the best backward continuation from the start of `chain` (travelling with v < 0). */
function transitionBackward(geo: GeometryIndex, chain: Chain): TransitionResult | null {
  if (chain.prev.length === 0) return null;
  const st = chainStart(chain);
  let best: TransitionResult | null = null;
  for (const idx of chain.prev) {
    const cand = geo.chains[idx];
    const en = chainEnd(cand);
    const d = st.tx * en.tx + st.ty * en.ty;
    if (d < JUNCTION_MIN_DOT) continue;
    if (!best || d > best.dot) best = { chain: idx, s: cand.length, dot: d };
  }
  return best;
}

function doGroundJump(
  p: PlayerState,
  tx: number,
  ty: number,
  nx: number,
  ny: number,
  events: PlayerEvent[],
): void {
  p.vx = tx * p.v + nx * JUMP_IMPULSE;
  p.vy = ty * p.v + ny * JUMP_IMPULSE;
  p.move = 'air';
  p.sliding = false;
  p.diving = false;
  p.diveAvailable = true;
  p.airTime = 0;
  p.coyoteTimer = 0;
  p.jumpCutArmed = true;
  p.jumped = true;
  p.lastGroundTx = tx;
  p.lastGroundTy = ty;
  p.lastGroundNx = nx;
  p.lastGroundNy = ny;
  events.push('jump');
}

function leaveGround(
  p: PlayerState,
  chain: Chain,
  tx: number,
  ty: number,
  v: number,
  events: PlayerEvent[],
): void {
  p.move = 'air';
  p.vx = tx * v;
  p.vy = ty * v;
  p.sliding = false;
  p.diving = false;
  p.diveAvailable = true;
  p.airTime = 0;
  p.jumped = false;
  p.coyoteTimer = COYOTE_TIME;
  p.lastGroundTx = tx;
  p.lastGroundTy = ty;
  p.lastGroundChain = chain.index;
  p.lastGroundS = v >= 0 ? chain.length : 0;
  events.push('detach');
}

function leaveGroundAt(p: PlayerState, chain: Chain, s: number, v: number, events: PlayerEvent[]): void {
  const f = sampleChain(chain, s);
  leaveGround(p, chain, f.tx, f.ty, v, events);
  p.lastGroundNx = f.nx;
  p.lastGroundNy = f.ny;
  p.x = f.x + f.nx * PLAYER_RADIUS;
  p.y = f.y + f.ny * PLAYER_RADIUS;
}

function stepGround(
  p: PlayerState,
  input: InputFrame,
  ix: number,
  world: WorldQuery,
  dt: number,
  events: PlayerEvent[],
): void {
  const geo = world.geo;
  const chain = geo.chains[p.chain];

  // A chain that just collapsed under the player drops them into the air.
  if (geo.disabled.has(p.chain)) {
    const f = sampleChain(chain, p.s);
    p.move = 'air';
    p.vx = f.tx * p.v;
    p.vy = f.ty * p.v;
    p.sliding = false;
    p.diving = false;
    p.diveAvailable = true;
    p.airTime = 0;
    p.jumped = false;
    p.coyoteTimer = 0;
    p.x = f.x + f.nx * PLAYER_RADIUS;
    p.y = f.y + f.ny * PLAYER_RADIUS;
    events.push('detach');
    return;
  }

  // --- Slide state (hold-to-slide; no stationary boost; clearance-aware) -------
  const clearance = hasStandingClearance(p, chain, geo);
  p.lowCeiling = !clearance;
  const speedAbs = Math.abs(p.v);
  let sliding = p.sliding;
  if (input.slideHeld) {
    if (!clearance) sliding = true;
    else if (p.sliding || speedAbs >= SLIDE_MIN_SPEED) sliding = true;
  } else if (clearance) {
    sliding = false; // released with room to stand
  }
  if (!clearance) sliding = true; // must stay low under a ceiling
  if (speedAbs < 2 && clearance) sliding = false;
  if (sliding && !p.sliding) events.push('slideStart');
  p.sliding = sliding;

  // --- Jump (buffered press or fresh press this tick) ---------------------------
  if (p.jumpBufferTimer > 0) {
    const f = sampleChain(chain, p.s);
    p.jumpBufferTimer = 0;
    p.coyoteTimer = COYOTE_TIME;
    p.airTime = 0;
    p.lastGroundChain = p.chain;
    p.lastGroundS = p.s;
    doGroundJump(p, f.tx, f.ty, f.nx, f.ny, events);
    return;
  }
  p.coyoteTimer = COYOTE_TIME;
  p.airTime = 0;

  const f = sampleChain(chain, p.s);
  p.lastGroundTx = f.tx;
  p.lastGroundTy = f.ty;
  p.lastGroundNx = f.nx;
  p.lastGroundNy = f.ny;
  p.lastGroundChain = p.chain;
  p.lastGroundS = p.s;

  const traction = tractionFor(chain.material);
  const fr = sliding ? traction.sliding : traction.rolling;
  const gT = GRAVITY * SLOPE_GRAVITY_SCALE * f.ty; // gravity projected onto the tangent
  const maxSpeed = sliding ? SLIDE_MAX_SPEED : ROLL_MAX_SPEED;
  const vBefore = p.v;
  let v = p.v;

  // --- Input forces in the tangent frame ---------------------------------------
  if (ix > 0.01 || ix < -0.01) {
    const dir = ix > 0 ? 1 : -1;
    p.facing = dir;
    if (v * dir < 0) {
      // Braking then reversal (850 px/s²) — high-speed skid.
      if (Math.abs(v) > 200) events.push('skid');
      v += dir * GROUND_BRAKING * dt;
      if (v * dir > 0) v = 0; // stop cleanly at zero; acceleration resumes from rest
    } else if (Math.abs(v) < RUN_MAX_SPEED) {
      v += dir * GROUND_ACCEL * dt * Math.abs(ix);
      if (Math.abs(v) > RUN_MAX_SPEED && Math.abs(vBefore) <= RUN_MAX_SPEED) {
        v = dir * RUN_MAX_SPEED;
      }
    } else {
      // At or above the run cap in the travel direction: coast with traction,
      // decaying earned overspeed gradually but never below the run cap.
      v = frictionToward(v, fr, dt, RUN_MAX_SPEED);
    }
  } else if (Math.abs(v) > 0) {
    v = frictionToward(v, fr, dt, 0);
  }

  // --- Slope gravity --------------------------------------------------------------
  v += gT * dt;

  // Material/state speed cap (gravity-earned overspeed is limited here, not the input cap).
  if (v > maxSpeed) v = maxSpeed;
  else if (v < -maxSpeed) v = -maxSpeed;

  // Stop numerical drift near zero when there is no input.
  if (ix === 0 && Math.abs(v) < 3) v = 0;
  p.v = v;

  // --- Adhesion: a track can push, not pull -------------------------------------
  // Required acceleration along +N is v² * kappaN. Gravity contributes G·N = g * N.y.
  const nf = v * v * f.kappaN - GRAVITY * f.ny;
  p.adhesion = nf;
  if (nf < -ADHESION_TOLERANCE) {
    p.move = 'air';
    p.vx = f.tx * v;
    p.vy = f.ty * v;
    p.sliding = false;
    p.diving = false;
    p.diveAvailable = true;
    p.airTime = 0;
    p.jumped = false;
    p.coyoteTimer = 0;
    p.x = f.x + f.nx * PLAYER_RADIUS;
    p.y = f.y + f.ny * PLAYER_RADIUS;
    events.push('detach');
    return;
  }

  // --- Integrate arc length, resolving chain junctions ----------------------------
  const oldChain = p.chain;
  const oldS = p.s;
  let s = p.s + v * dt;
  let chainIdx = p.chain;
  let ch = chain;
  let speedFactor = 1;

  if (s >= ch.length) {
    if (ch.next.length > 0) {
      const tr = transitionForward(geo, ch);
      if (!tr) {
        leaveGroundAt(p, ch, ch.length, v, events);
        return;
      }
      chainIdx = tr.chain;
      speedFactor = tr.dot;
      s = s - ch.length;
      ch = geo.chains[chainIdx];
    } else if (ch.closed) {
      s = posMod(s, ch.length);
    } else {
      leaveGroundAt(p, ch, ch.length, v, events);
      return;
    }
  } else if (s < 0) {
    if (ch.prev.length > 0) {
      const tr = transitionBackward(geo, ch);
      if (!tr) {
        leaveGroundAt(p, ch, 0, v, events);
        return;
      }
      chainIdx = tr.chain;
      speedFactor = tr.dot;
      s = tr.s + s; // tr.s is the predecessor's length; s is negative
      ch = geo.chains[chainIdx];
    } else if (ch.closed) {
      s = posMod(s, ch.length);
    } else {
      leaveGroundAt(p, ch, 0, v, events);
      return;
    }
  }
  s = ch.closed ? posMod(s, ch.length) : clamp(s, 0, ch.length);

  const nf2 = sampleChain(ch, s);
  const nx = nf2.x + nf2.nx * PLAYER_RADIUS;
  const ny = nf2.y + nf2.ny * PLAYER_RADIUS;

  // --- Solid blocking: a wall or block stops grounded motion -----------------------
  if (penetratesSolid(geo, nx, ny, PLAYER_RADIUS - 1.2)) {
    const of = sampleChain(chain, oldS);
    p.chain = oldChain;
    p.s = oldS;
    p.v = 0;
    p.vx = 0;
    p.vy = 0;
    p.x = of.x + of.nx * PLAYER_RADIUS;
    p.y = of.y + of.ny * PLAYER_RADIUS;
    p.angle = Math.atan2(of.ty, of.tx);
    events.push('bump');
    return;
  }

  p.chain = chainIdx;
  p.s = s;
  p.v = v * speedFactor;
  p.x = nx;
  p.y = ny;
  p.vx = nf2.tx * p.v;
  p.vy = nf2.ty * p.v;
  p.angle = Math.atan2(nf2.ty, nf2.tx);
}

// ---------------------------------------------------------------------------
// Air
// ---------------------------------------------------------------------------

function stepAir(
  p: PlayerState,
  input: InputFrame,
  ix: number,
  world: WorldQuery,
  dt: number,
  events: PlayerEvent[],
): void {
  // Coyote jump: a buffered press shortly after walking off a ledge.
  if (p.jumpBufferTimer > 0 && p.coyoteTimer > 0 && !p.jumped) {
    p.jumpBufferTimer = 0;
    p.coyoteTimer = 0;
    p.sliding = false;
    p.diving = false;
    p.diveAvailable = true;
    p.v = p.vx * p.lastGroundTx + p.vy * p.lastGroundTy;
    doGroundJump(p, p.lastGroundTx, p.lastGroundTy, p.lastGroundNx, p.lastGroundNy, events);
  }
  p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
  p.airTime += dt;

  // Variable jump height: releasing jump early cuts upward speed.
  if (p.jumpCutArmed) {
    if (!input.jumpHeld || input.jumpReleased) {
      if (p.vy < -JUMP_CUT_SPEED) p.vy = -JUMP_CUT_SPEED;
      p.jumpCutArmed = false;
    } else if (p.vy >= 0) {
      p.jumpCutArmed = false;
    }
  }

  // Air control: push toward the input direction up to the run cap; never erodes overspeed.
  if (ix > 0.01 || ix < -0.01) {
    const target = ix > 0 ? RUN_MAX_SPEED : -RUN_MAX_SPEED;
    if ((ix > 0 && p.vx < target) || (ix < 0 && p.vx > target)) {
      p.vx += ix * AIR_ACCEL * dt;
      if ((ix > 0 && p.vx > target) || (ix < 0 && p.vx < target)) p.vx = target;
    }
    if (!p.diving) p.facing = ix > 0 ? 1 : -1;
  }

  // Dive: once per airborne period and only on a fresh press while airborne.
  if (input.slidePressed && p.diveAvailable && !p.diving && p.airTime > 0.001) {
    const before = Math.hypot(p.vx, p.vy);
    let nvx = p.vx + p.facing * DIVE_IMPULSE_X;
    let nvy = p.vy + DIVE_IMPULSE_Y;
    const after = Math.hypot(nvx, nvy);
    const cap = Math.max(DIVE_RESULTANT_CAP, before);
    if (after > cap) {
      const k = cap / after;
      nvx *= k;
      nvy *= k;
    }
    p.vx = nvx;
    p.vy = nvy;
    p.diving = true;
    p.diveAvailable = false;
    events.push('dive');
  }

  // World-down gravity.
  p.vy += GRAVITY * dt;
  if (p.vy > MAX_FALL_SPEED) p.vy = MAX_FALL_SPEED;

  // Hard safety cap.
  const sp = Math.hypot(p.vx, p.vy);
  if (sp > SAFETY_MAX_SPEED) {
    const k = SAFETY_MAX_SPEED / sp;
    p.vx *= k;
    p.vy *= k;
  }

  moveAirborne(p, world.geo, dt, events, false);
}

/**
 * Substepped motion for air and swim modes. Each substep moves at most
 * MAX_SUBSTEP_DISTANCE (3 px, well under the 10 px collider radius) and resolves
 * chain contacts and convex solids. Air mode lands on floor-like surfaces;
 * swim mode slides along everything.
 */
function moveAirborne(
  p: PlayerState,
  geo: GeometryIndex,
  dt: number,
  events: PlayerEvent[],
  swimming: boolean,
): void {
  const speed = Math.hypot(p.vx, p.vy);
  const steps = Math.min(32, Math.max(1, Math.ceil((speed * dt) / MAX_SUBSTEP_DISTANCE)));
  const h = dt / steps;

  for (let k = 0; k < steps; k++) {
    let nx = p.x + p.vx * h;
    let ny = p.y + p.vy * h;

    for (let iter = 0; iter < 4; iter++) {
      const c = findChainContact(geo, nx, ny, PLAYER_RADIUS, CONTACT_SKIN, scratchChains);
      if (!c) break;
      if (c.dist >= PLAYER_RADIUS) break; // touching within the skin but not penetrating
      const pen = PLAYER_RADIUS - c.dist;
      const vn = p.vx * c.nx + p.vy * c.ny;

      if (!swimming && vn < 0 && -c.sny >= LAND_MIN_UP_NORMAL && isGenuineLanding(c, p, vn)) {
        // Landing on a floor-like surface: project impact velocity onto the tangent.
        const vt = p.vx * c.tx + p.vy * c.ty;
        landOnChain(p, geo, c.chainIndex, c.s, vt, events);
        return;
      }

      // Wall / ceiling / underwater contact: push out and cancel inward velocity.
      nx += c.nx * pen;
      ny += c.ny * pen;
      if (vn < 0) {
        p.vx -= c.nx * vn;
        p.vy -= c.ny * vn;
        if (vn < -260) events.push('bump');
      }
    }

    const sids = queryNearbySolids(geo, nx, ny, PLAYER_RADIUS + 2, scratchSolids);
    for (const sid of sids) {
      const sc = circleVsSolid(geo.solids[sid], nx, ny, PLAYER_RADIUS);
      if (!sc) continue;
      nx += sc.nx * sc.depth;
      ny += sc.ny * sc.depth;
      const vn = p.vx * sc.nx + p.vy * sc.ny;
      if (vn < 0) {
        p.vx -= sc.nx * vn;
        p.vy -= sc.ny * vn;
        if (vn < -260) events.push('bump');
      }
    }

    p.x = nx;
    p.y = ny;
  }
}

/**
 * A floor-like contact only counts as a landing when the free-flight trajectory is
 * really captured by the surface. On a convex crest (kappaN < 0) a fast player's
 * path bends away from the track even though gravity adds a tiny inward normal
 * component each tick; treating that as a landing causes detach/land chattering
 * every tick. Required inward acceleration to hold the track is
 * D'' = g.N - kappaN * v^2 (positive = the surface curves away from the flight path),
 * so when D'' > 0 we only land on a real impact.
 */
function isGenuineLanding(c: ChainContact, p: PlayerState, vn: number): boolean {
  const vt = p.vx * c.tx + p.vy * c.ty;
  const ddp = GRAVITY * c.ny - c.kappaN * vt * vt;
  if (ddp <= 0) return true;
  return -vn >= MIN_LAND_IMPACT;
}

function landOnChain(
  p: PlayerState,
  geo: GeometryIndex,
  chainIndex: number,
  s: number,
  vt: number,
  events: PlayerEvent[],
): void {
  const chain = geo.chains[chainIndex];
  const cs = chain.closed ? posMod(s, chain.length) : clamp(s, 0, chain.length);
  const f = sampleChain(chain, cs);
  p.move = 'ground';
  p.chain = chainIndex;
  p.s = cs;
  p.v = vt;
  p.sliding = false; // evaluated next tick from held input
  p.diving = false;
  p.airTime = 0;
  p.coyoteTimer = COYOTE_TIME;
  p.diveAvailable = false;
  p.jumped = false;
  p.jumpCutArmed = false;
  p.x = f.x + f.nx * PLAYER_RADIUS;
  p.y = f.y + f.ny * PLAYER_RADIUS;
  p.vx = f.tx * vt;
  p.vy = f.ty * vt;
  p.angle = Math.atan2(f.ty, f.tx);
  p.adhesion = 0;
  events.push('land');
}

// ---------------------------------------------------------------------------
// Swim
// ---------------------------------------------------------------------------

function stepSwim(
  p: PlayerState,
  input: InputFrame,
  ix: number,
  iy: number,
  world: WorldQuery,
  dt: number,
  events: PlayerEvent[],
): void {
  const vol = world.waters[p.waterId];
  if (!vol) {
    exitWater(p, events, 1);
    return;
  }

  let dx = ix;
  let dy = iy;
  const mag = Math.hypot(dx, dy);
  if (mag > 1) {
    dx /= mag;
    dy /= mag;
  }
  const hasInput = mag > 0.05;

  if (hasInput) {
    p.vx += dx * SWIM_ACCEL * dt;
    p.vy += dy * SWIM_ACCEL * dt;
    if (dx > 0.2) p.facing = 1;
    else if (dx < -0.2) p.facing = -1;
  }

  // Exponential water drag and gentle idle buoyancy.
  const drag = hasInput ? SWIM_DRAG_MOVING : SWIM_DRAG_IDLE;
  const decay = Math.exp(-drag * dt);
  p.vx *= decay;
  p.vy *= decay;
  if (!hasInput) p.vy -= 24 * dt;

  // Cap input-driven speed at SWIM_SPEED; overspeed from entry decays smoothly.
  const sp = Math.hypot(p.vx, p.vy);
  if (sp > SWIM_SPEED) {
    const ns = Math.max(SWIM_SPEED, sp - 520 * dt);
    const k = ns / sp;
    p.vx *= k;
    p.vy *= k;
  }

  // Jump near the surface: breach and launch out of the water.
  const depth = p.y - vol.y;
  if (input.jumpPressed && depth <= SWIM_LAUNCH_DEPTH) {
    p.move = 'air';
    p.waterId = -1;
    p.waterCooldown = WATER_REENTRY_COOLDOWN;
    p.vy = Math.min(p.vy * SWIM_EXIT_RETENTION, -SWIM_LAUNCH_SPEED);
    p.vx *= SWIM_EXIT_RETENTION;
    p.diveAvailable = true;
    p.diving = false;
    p.airTime = 0;
    p.coyoteTimer = 0;
    p.jumpCutArmed = false;
    p.jumped = true;
    events.push('exitWater', 'jump');
    return;
  }

  moveAirborne(p, world.geo, dt, events, true);

  // Surface ceiling: the water's top boundary can only be crossed by a jump launch.
  const surfaceY = vol.y + 2;
  if (p.y < surfaceY) {
    p.y = surfaceY;
    if (p.vy < 0) p.vy = 0;
  }

  // Leaving the volume sideways or through its floor returns to air physics.
  const inside =
    p.x >= vol.x && p.x <= vol.x + vol.w && p.y <= vol.y + vol.h + 0.01 && p.y >= vol.y - WATER_HYSTERESIS;
  if (!inside) {
    const keep = p.y < vol.y ? 1 : 0.7;
    exitWater(p, events, keep);
  }
}

/** Utility re-export for tests: wrap a transport coordinate on a chain. */
export function wrapChainS(chain: Chain, s: number): number {
  return wrapS(chain, s);
}
