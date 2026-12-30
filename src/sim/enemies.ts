/**
 * Enemy behaviours. Pure functions over EnemyState; positions are in world px.
 *
 * - frostbot    patrols a ledge at constant speed, turning at its patrol limits.
 * - snowhopper  rests, crouches (telegraph), leaps an arc, lands, repeats.
 * - aquabot     patrols underwater; when it spots the player it telegraphs,
 *               charges along a straight line, then is dazed and vulnerable.
 *
 * Land enemies use `y` as their feet (ground contact). Aqua Bots use `y` as
 * their body centre.
 */
import type { EnemyDef } from '../levels/schema';
import type { EnemyState, SimEvent } from './types';

export const FROSTBOT_W = 22;
export const FROSTBOT_H = 24;
export const SNOWHOPPER_W = 22;
export const SNOWHOPPER_H = 20;
export const AQUABOT_W = 26;
export const AQUABOT_H = 22;

export const HOP_REST = 0.55;
export const HOP_HOP_TIME = 0.48;
export const HOP_LAND = 0.22;
export const HOP_CROUCH_FRAC = 0.34;

export function createEnemy(def: EnemyDef, index: number): EnemyState {
  const kind = def.type;
  const e: EnemyState = {
    index,
    def,
    kind,
    alive: true,
    defeatedT: 0,
    x: def.x,
    y: def.y,
    homeX: def.x,
    homeY: def.y,
    dir: 1,
    t: 0,
    hopState: 'rest',
    hopFromX: def.x,
    hopToX: def.x,
    mode: 'patrol',
    modeT: 0,
    vx: 0,
    vy: 0,
    bob: index * 1.7,
    vulnerable: false,
  };
  return e;
}

export function createEnemies(defs: EnemyDef[]): EnemyState[] {
  return defs.map((d, i) => createEnemy(d, i));
}

/** Restore an enemy to its authored state (used on respawn / full reset). */
export function resetEnemy(e: EnemyState): void {
  e.alive = true;
  e.defeatedT = 0;
  e.x = e.homeX;
  e.y = e.homeY;
  e.dir = 1;
  e.t = e.kind === 'frostbot' ? 0 : 0.15;
  e.hopState = 'rest';
  e.hopFromX = e.homeX;
  e.hopToX = e.homeX;
  e.mode = 'patrol';
  e.modeT = 0;
  e.vx = 0;
  e.vy = 0;
  e.bob = e.index * 1.7;
  e.vulnerable = false;
}

/** Body centre for collision tests. */
export function enemyCentre(e: EnemyState): { x: number; y: number; hw: number; hh: number } {
  if (e.kind === 'aquabot') return { x: e.x, y: e.y, hw: AQUABOT_W / 2, hh: AQUABOT_H / 2 };
  if (e.kind === 'snowhopper') {
    // Crouching lowers the body slightly.
    const squash = e.hopState === 'crouch' ? 4 : 0;
    return {
      x: e.x,
      y: e.y - SNOWHOPPER_H / 2 + squash,
      hw: SNOWHOPPER_W / 2,
      hh: SNOWHOPPER_H / 2 - squash,
    };
  }
  return { x: e.x, y: e.y - FROSTBOT_H / 2, hw: FROSTBOT_W / 2, hh: FROSTBOT_H / 2 };
}

export interface EnemyCtx {
  dt: number;
  playerX: number;
  playerY: number;
  playerInWater: boolean;
  playerWaterId: number;
  playerSwimming: boolean;
  telegraphScale: number;
  speedScale: number;
  exposureScale: number;
}

/** Advance every living enemy. `waterOf(e)` returns the water id the enemy swims in (-1 if none). */
export function updateEnemies(
  enemies: EnemyState[],
  ctx: EnemyCtx,
  waterIds: number[],
  events: SimEvent[],
): void {
  const dt = ctx.dt;
  for (const e of enemies) {
    if (!e.alive) {
      if (e.defeatedT > 0) e.defeatedT = Math.max(0, e.defeatedT - dt);
      continue;
    }
    const def = e.def;
    if (e.kind === 'frostbot') {
      const range = def.range ?? 80;
      const speed = def.speed ?? 55;
      e.t += speed * dt;
      const span = 2 * range;
      let m = e.t % span;
      if (m < 0) m += span;
      if (m <= range) {
        e.x = e.homeX - range + m;
        e.dir = 1;
      } else {
        e.x = e.homeX + range - (m - range);
        e.dir = -1;
      }
      e.y = e.homeY;
      continue;
    }
    if (e.kind === 'snowhopper') {
      const range = def.range ?? 60;
      const hopH = def.hopHeight ?? 46;
      const period = def.hopPeriod ?? 1.6;
      const crouch = Math.min(0.7, HOP_CROUCH_FRAC * period * ctx.telegraphScale);
      // Total cycle: rest + crouch + hop + land = period.
      const rest = Math.max(0.15, period - crouch - HOP_HOP_TIME - HOP_LAND);
      if (e.hopState === 'rest') {
        e.x = e.hopFromX;
        e.y = e.homeY;
        e.t += dt;
        if (e.t >= rest) {
          e.t = 0;
          e.hopState = 'crouch';
          // Hops bounce between home - range and home + range, one range per hop.
          let target = e.hopFromX + e.dir * range;
          if (target > e.homeX + range + 0.01 || target < e.homeX - range - 0.01) {
            e.dir = -e.dir as 1 | -1;
            target = e.hopFromX + e.dir * range;
          }
          e.hopToX = Math.max(e.homeX - range, Math.min(e.homeX + range, target));
          events.push({ type: 'enemyTelegraph', kind: 'snowhopper', x: e.x, y: e.y });
        }
      } else if (e.hopState === 'crouch') {
        e.t += dt;
        if (e.t >= crouch) {
          e.t = 0;
          e.hopState = 'hop';
        }
      } else if (e.hopState === 'hop') {
        e.t += dt;
        const u = Math.min(1, e.t / HOP_HOP_TIME);
        e.x = e.hopFromX + (e.hopToX - e.hopFromX) * u;
        e.y = e.homeY - hopH * 4 * u * (1 - u);
        if (u >= 1) {
          e.t = 0;
          e.hopState = 'land';
          e.hopFromX = e.hopToX;
          e.y = e.homeY;
        }
      } else {
        e.t += dt;
        if (e.t >= HOP_LAND) {
          e.t = 0;
          e.hopState = 'rest';
        }
      }
      continue;
    }
    // --- Aqua Bot -------------------------------------------------------------
    const range = def.range ?? 150;
    const speed = def.speed ?? 70;
    e.bob += dt;
    if (e.mode === 'patrol') {
      e.x += e.dir * speed * dt;
      if (e.x > e.homeX + range) {
        e.x = e.homeX + range;
        e.dir = -1;
      } else if (e.x < e.homeX - range) {
        e.x = e.homeX - range;
        e.dir = 1;
      }
      e.y = e.homeY + Math.sin(e.bob * 2.1) * 6;
      e.vulnerable = false;
      const wid = waterIds[e.index] ?? -1;
      const dx = ctx.playerX - e.x;
      const dy = ctx.playerY - e.y;
      if (ctx.playerSwimming && ctx.playerWaterId === wid && Math.abs(dx) < 150 && Math.abs(dy) < 56) {
        e.mode = 'tell';
        e.modeT = 0.45 * ctx.telegraphScale;
        e.dir = dx >= 0 ? 1 : -1;
        events.push({ type: 'enemyTelegraph', kind: 'aquabot', x: e.x, y: e.y });
      }
    } else if (e.mode === 'tell') {
      e.modeT -= dt;
      e.y = e.homeY + Math.sin(e.bob * 2.1) * 6;
      if (e.modeT <= 0) {
        const dx = ctx.playerX - e.x;
        const dy = ctx.playerY - e.y;
        const len = Math.hypot(dx, dy) || 1;
        const sp = 225 * ctx.speedScale;
        e.vx = (dx / len) * sp;
        e.vy = (dy / len) * sp;
        e.mode = 'charge';
        e.modeT = 0.85;
      }
    } else if (e.mode === 'charge') {
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.x = Math.max(e.homeX - range * 1.8, Math.min(e.homeX + range * 1.8, e.x));
      e.modeT -= dt;
      if (e.modeT <= 0) {
        e.mode = 'cooldown';
        e.modeT = 1.15 * ctx.exposureScale;
        e.vulnerable = true;
        e.vx = 0;
        e.vy = 0;
      }
    } else {
      // cooldown: dazed and vulnerable, drift slowly back toward home.
      e.modeT -= dt;
      e.vulnerable = true;
      e.x += Math.sign(e.homeX - e.x) * Math.min(Math.abs(e.homeX - e.x), 22 * dt) + e.vx * dt;
      e.y += (e.homeY - e.y) * Math.min(1, 2.2 * dt) + e.vy * dt;
      e.vx *= 0.9;
      e.vy *= 0.9;
      if (e.modeT <= 0) {
        e.mode = 'patrol';
        e.vulnerable = false;
        e.vx = 0;
        e.vy = 0;
      }
    }
  }
}

/** Circle vs enemy body overlap. */
export function enemyOverlap(e: EnemyState, px: number, py: number, pr: number): boolean {
  const c = enemyCentre(e);
  const nx = Math.max(c.x - c.hw, Math.min(px, c.x + c.hw));
  const ny = Math.max(c.y - c.hh, Math.min(py, c.y + c.hh));
  const dx = px - nx;
  const dy = py - ny;
  return dx * dx + dy * dy <= pr * pr;
}
