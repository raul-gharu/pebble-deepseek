/**
 * Captain Blubber's ice-drilling hovercraft: a five-hit boss state machine.
 *
 *   entrance -> idle -> tell -> attack -> recover (exposed) -> hurt -> ... -> defeat
 *
 * Attacks cycle sweep (charge across the arena floor) -> volley (lobbed snowballs)
 * -> drill (lock on, drop, land with two floor shockwaves). During `recover`
 * the boss is dazed on the floor and takes exactly one hit; everywhere else it
 * cannot be damaged, and touching it during tell/attack hurts the player.
 */
import type { DifficultyConfig } from '../config/difficulty';
import type { BossAttack, BossMode, BossState, Projectile, Shockwave, SimEvent } from './types';

export const BOSS_W = 56;
export const BOSS_H = 44;
export const BOSS_MAX_HP = 5;

export const BOSS_HOVER = 122; // hover clearance above the floor (centre)
export const SHOCKWAVE_SPEED = 215;
export const SHOCKWAVE_HALF_W = 12;
export const SHOCKWAVE_H = 26;

export const BOSS_TIMING = {
  entrance: 2.1,
  idle: 0.85,
  idleAfterHurt: 0.55,
  tellSweep: 0.65,
  tellVolley: 0.55,
  tellDrill: 0.55,
  sweepSpeed: 320,
  drillSpeed: 640,
  recoverSweep: 1.95,
  recoverVolley: 1.8,
  recoverDrill: 1.85,
  hurt: 0.8,
  defeat: 2.4,
  volleyCount: 5,
  volleyInterval: 0.26,
  volleyFlight: 0.85,
  volleyGravity: 760,
  volleySpread: [-46, 40, -22, 26, 0],
};

/**
 * Modest escalation after 2 and 4 hits (GAME_DESIGN §7): tells get slightly
 * shorter, attacks slightly faster and recovery windows slightly tighter.
 * Multipliers are applied on top of the difficulty scales, never instead of them.
 */
export interface BossRage {
  /** Multiplier on tell durations. */
  tell: number;
  /** Multiplier on recovery (exposure) durations. */
  recover: number;
  /** Multiplier on sweep and drill speeds. */
  speed: number;
  /** Multiplier on the gap between snowballs in a volley. */
  volleyInterval: number;
}

export const BOSS_RAGE: readonly BossRage[] = [
  { tell: 1, recover: 1, speed: 1, volleyInterval: 1 },
  { tell: 0.92, recover: 0.94, speed: 1.06, volleyInterval: 0.92 },
  { tell: 0.84, recover: 0.88, speed: 1.12, volleyInterval: 0.85 },
];

/** Rage stage for the boss's current health: 0 hits taken = calm, 2+ = stage 1, 4+ = stage 2. */
export function bossRage(b: BossState): BossRage {
  const hitsTaken = BOSS_MAX_HP - b.hp;
  return BOSS_RAGE[hitsTaken >= 4 ? 2 : hitsTaken >= 2 ? 1 : 0];
}

export interface BossArena {
  x0: number;
  x1: number;
  floorY: number;
}

export interface BossCtx {
  dt: number;
  arena: BossArena;
  player: { x: number; y: number; vx: number; vy: number; onGround: boolean };
  diff: DifficultyConfig;
  events: SimEvent[];
  spawnProjectile: (p: Omit<Projectile, 'id'>) => void;
}

export function createBossState(): BossState {
  return {
    mode: 'dormant',
    t: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    facing: -1,
    hp: BOSS_MAX_HP,
    maxHp: BOSS_MAX_HP,
    nextAttack: 0,
    attack: null,
    fired: 0,
    fireTimer: 0,
    drillTargetX: 0,
    drillHit: false,
    hitsThisWindow: 0,
    shockwaves: [],
    spin: 0,
    glow: 0,
  };
}

/** Reset the boss for a fresh fight. `quick` skips the long entrance. */
export function resetBoss(boss: BossState, arena: BossArena, quick = false): void {
  boss.mode = quick ? 'idle' : 'entrance';
  boss.t = quick ? -0.9 : 0;
  boss.x = arena.x1 - 130;
  boss.y = arena.floorY - 210;
  boss.vx = 0;
  boss.vy = 0;
  boss.facing = -1;
  boss.hp = BOSS_MAX_HP;
  boss.maxHp = BOSS_MAX_HP;
  boss.nextAttack = 0;
  boss.attack = null;
  boss.fired = 0;
  boss.fireTimer = 0;
  boss.drillTargetX = boss.x;
  boss.drillHit = false;
  boss.hitsThisWindow = 0;
  boss.shockwaves.length = 0;
  boss.spin = 0;
  boss.glow = 0;
}

export function bossBox(b: BossState): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: b.x - BOSS_W / 2, y0: b.y - BOSS_H / 2, x1: b.x + BOSS_W / 2, y1: b.y + BOSS_H / 2 };
}

/** Contact with the boss hurts the player during tells and attacks only. */
export function bossContactHurts(b: BossState): boolean {
  return b.mode === 'tell' || b.mode === 'attack';
}

/** The boss can be damaged during recovery only, and only once per window. */
export function bossVulnerable(b: BossState): boolean {
  return b.mode === 'recover' && b.hitsThisWindow === 0;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function updateBoss(b: BossState, ctx: BossCtx): void {
  const dt = ctx.dt;
  const a = ctx.arena;
  const d = ctx.diff;
  const floorCentre = a.floorY - BOSS_H / 2;
  const hoverY = a.floorY - BOSS_HOVER;
  const rage = bossRage(b);

  // Shockwaves travel in every mode.
  for (const sw of b.shockwaves) {
    sw.x += sw.dir * SHOCKWAVE_SPEED * dt;
    sw.t += dt;
  }
  b.shockwaves = b.shockwaves.filter((sw) => sw.x > a.x0 - 30 && sw.x < a.x1 + 30);
  b.spin += dt * (b.mode === 'attack' && b.attack === 'drill' ? 22 : 6);

  switch (b.mode) {
    case 'dormant':
      return;
    case 'entrance': {
      b.t += dt;
      const u = clamp(b.t / BOSS_TIMING.entrance, 0, 1);
      const ease = 1 - Math.pow(1 - u, 3);
      b.x = a.x1 - 130 - 60 * ease;
      b.y = a.floorY - 210 + (210 - BOSS_HOVER) * ease;
      b.facing = -1;
      if (u >= 1) {
        b.mode = 'idle';
        b.t = 0;
      }
      return;
    }
    case 'idle': {
      b.t += dt;
      b.y += (hoverY - b.y) * Math.min(1, 6 * dt);
      // After a hit the boss briefly glows (dazed) and re-engages sooner.
      b.glow = Math.max(0, b.glow - (1 / BOSS_TIMING.idleAfterHurt) * dt);
      const target = clamp(ctx.player.x, a.x0 + 80, a.x1 - 80);
      const dx = target - b.x;
      b.x += clamp(dx, -70 * dt, 70 * dt);
      b.facing = ctx.player.x >= b.x ? 1 : -1;
      const idleTime = b.glow > 0 ? BOSS_TIMING.idleAfterHurt : BOSS_TIMING.idle;
      if (b.t >= idleTime) {
        b.attack = (['sweep', 'volley', 'drill'] as BossAttack[])[b.nextAttack % 3];
        b.nextAttack += 1;
        b.mode = 'tell';
        b.t = 0;
        b.fired = 0;
        b.fireTimer = 0;
        b.drillHit = false;
        b.hitsThisWindow = 0;
        if (b.attack === 'drill') {
          b.drillTargetX = clamp(ctx.player.x, a.x0 + 44, a.x1 - 44);
        }
        if (b.attack === 'sweep') {
          // Start the charge from whichever side has more room behind the player.
          const mid = (a.x0 + a.x1) / 2;
          b.facing = ctx.player.x >= mid ? 1 : -1;
        }
        ctx.events.push({ type: 'bossTell', x: b.x, y: b.y, attack: b.attack });
      }
      return;
    }
    case 'tell': {
      b.t += dt;
      b.glow = Math.min(1, b.glow + dt * 3);
      if (b.attack === 'sweep') {
        const dur = BOSS_TIMING.tellSweep * d.telegraphScale * rage.tell;
        const targetY = floorCentre;
        b.y += clamp(targetY - b.y, -320 * dt, 320 * dt);
        const startX = b.facing > 0 ? a.x0 + 44 : a.x1 - 44;
        b.x += clamp(startX - b.x, -420 * dt, 420 * dt);
        b.vx = 0;
        b.vy = 0;
        if (b.t >= dur) {
          b.mode = 'attack';
          b.t = 0;
          b.vx = b.facing * BOSS_TIMING.sweepSpeed * d.projectileSpeedScale * rage.speed;
          ctx.events.push({ type: 'bossCharge', x: b.x, y: b.y });
          ctx.events.push({ type: 'bossAttack', x: b.x, y: b.y, attack: 'sweep' });
        }
      } else if (b.attack === 'volley') {
        const dur = BOSS_TIMING.tellVolley * d.telegraphScale * rage.tell;
        const targetY = a.floorY - 132;
        b.y += clamp(targetY - b.y, -200 * dt, 200 * dt);
        if (b.t >= dur) {
          b.mode = 'attack';
          b.t = 0;
          b.fired = 0;
          b.fireTimer = 0;
          ctx.events.push({ type: 'bossAttack', x: b.x, y: b.y, attack: 'volley' });
        }
      } else if (b.attack === 'drill') {
        const dur = BOSS_TIMING.tellDrill * d.telegraphScale * rage.tell;
        const targetY = a.floorY - 140;
        b.y += clamp(targetY - b.y, -260 * dt, 260 * dt);
        b.x += clamp(b.drillTargetX - b.x, -300 * dt, 300 * dt);
        if (b.t >= dur) {
          b.mode = 'attack';
          b.t = 0;
          b.vy = 0;
          b.y = Math.min(b.y, a.floorY - 140);
          b.x = b.drillTargetX;
          ctx.events.push({ type: 'bossAttack', x: b.x, y: b.y, attack: 'drill' });
        }
      }
      return;
    }
    case 'attack': {
      b.t += dt;
      b.glow = 1;
      if (b.attack === 'sweep') {
        b.x += b.vx * dt;
        b.y = floorCentre;
        const hitWall = (b.vx > 0 && b.x >= a.x1 - 34) || (b.vx < 0 && b.x <= a.x0 + 34);
        if (hitWall) {
          b.x = clamp(b.x, a.x0 + 34, a.x1 - 34);
          b.vx = 0;
          b.mode = 'recover';
          b.t = 0;
          b.glow = 0;
          ctx.events.push({ type: 'bossExposed', x: b.x, y: b.y });
        }
      } else if (b.attack === 'volley') {
        b.fireTimer -= dt;
        if (b.fired < BOSS_TIMING.volleyCount && b.fireTimer <= 0) {
          const spread = BOSS_TIMING.volleySpread[b.fired % BOSS_TIMING.volleySpread.length];
          const fromY = b.y + BOSS_H / 2 - 4;
          const targetX = clamp(ctx.player.x + ctx.player.vx * 0.22 + spread, a.x0 + 12, a.x1 - 12);
          const T = BOSS_TIMING.volleyFlight;
          const g = BOSS_TIMING.volleyGravity;
          const vy = (a.floorY - 6 - fromY - 0.5 * g * T * T) / T;
          const vx = (targetX - b.x) / T;
          ctx.spawnProjectile({
            kind: 'snowball',
            state: 'falling',
            x: b.x,
            y: fromY,
            vx,
            vy,
            gravity: g,
            groundY: a.floorY,
            t: 0,
            warn: 0,
            radius: 9,
            harmful: true,
          });
          b.fired += 1;
          b.fireTimer = BOSS_TIMING.volleyInterval * rage.volleyInterval;
          ctx.events.push({ type: 'bossVolley', x: b.x, y: fromY });
        }
        if (b.fired >= BOSS_TIMING.volleyCount && b.fireTimer <= -0.42) {
          // Drop to the floor, dazed: the recovery window.
          b.y = floorCentre;
          b.mode = 'recover';
          b.t = 0;
          b.glow = 0;
          ctx.events.push({ type: 'bossExposed', x: b.x, y: b.y });
        }
      } else if (b.attack === 'drill') {
        b.x = b.drillTargetX;
        b.vy += 2600 * dt;
        const speed = Math.max(BOSS_TIMING.drillSpeed * d.projectileSpeedScale * rage.speed, b.vy);
        b.y += speed * dt;
        if (b.y >= floorCentre) {
          b.y = floorCentre;
          b.vy = 0;
          b.drillHit = true;
          ctx.events.push({ type: 'bossLand', x: b.x, y: a.floorY });
          const left: Shockwave = { x: b.x - 26, y: a.floorY, dir: -1, t: 0, hit: false };
          const right: Shockwave = { x: b.x + 26, y: a.floorY, dir: 1, t: 0, hit: false };
          b.shockwaves.push(left, right);
          b.mode = 'recover';
          b.t = 0;
          b.glow = 0;
          ctx.events.push({ type: 'bossExposed', x: b.x, y: b.y });
        }
      }
      return;
    }
    case 'recover': {
      b.t += dt;
      b.y = floorCentre;
      b.glow = 0;
      const dur =
        (b.attack === 'drill'
          ? BOSS_TIMING.recoverDrill
          : b.attack === 'volley'
            ? BOSS_TIMING.recoverVolley
            : BOSS_TIMING.recoverSweep) *
        d.exposureScale *
        rage.recover;
      if (b.t >= dur) {
        b.mode = 'idle';
        b.t = 0;
      }
      return;
    }
    case 'hurt': {
      b.t += dt;
      b.x = clamp(b.x + b.vx * dt, a.x0 + 34, a.x1 - 34);
      b.y += (hoverY - b.y) * Math.min(1, 5 * dt);
      b.vx *= Math.max(0, 1 - 3.5 * dt);
      if (b.t >= BOSS_TIMING.hurt) {
        if (b.hp <= 0) {
          b.mode = 'defeat';
          b.t = 0;
          b.vx = 0;
          b.vy = 0;
          ctx.events.push({ type: 'bossDefeated', x: b.x, y: b.y });
        } else {
          b.mode = 'idle';
          b.t = 0;
          b.glow = 1;
        }
      }
      return;
    }
    case 'defeat': {
      b.t += dt;
      b.x += Math.sin(b.t * 31) * 30 * dt;
      b.y = Math.min(a.floorY - BOSS_H / 2, b.y + 60 * dt);
      b.spin += dt * 9;
      return;
    }
  }
}

/** Apply one hit during a recovery window. Returns true if it counted. */
export function hitBoss(b: BossState, playerX: number): boolean {
  if (!bossVulnerable(b)) return false;
  b.hp = Math.max(0, b.hp - 1);
  b.hitsThisWindow += 1;
  b.mode = 'hurt';
  b.t = 0;
  b.vx = (b.x >= playerX ? 1 : -1) * 220;
  return true;
}

export type { BossMode };
