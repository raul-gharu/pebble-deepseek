/** Enemy behaviours: Frostbot ledge patrol, Snowhopper telegraphed hop, Aqua Bot underwater charge. */
import { describe, expect, it } from 'vitest';
import {
  HOP_CROUCH_FRAC,
  HOP_HOP_TIME,
  createEnemy,
  enemyCentre,
  enemyOverlap,
  resetEnemy,
  updateEnemies,
  type EnemyCtx,
} from '../../src/sim/enemies';
import { DIFFICULTIES } from '../../src/config/difficulty';
import { FIXED_DT } from '../../src/config/physics';
import type { SimEvent } from '../../src/sim/types';
import type { EnemyDef } from '../../src/levels/schema';

const ctx = (over: Partial<EnemyCtx> = {}): EnemyCtx => ({
  dt: FIXED_DT,
  playerX: -9999,
  playerY: -9999,
  playerInWater: false,
  playerWaterId: -1,
  playerSwimming: false,
  telegraphScale: DIFFICULTIES.standard.telegraphScale,
  speedScale: DIFFICULTIES.standard.aggression,
  exposureScale: DIFFICULTIES.standard.exposureScale,
  ...over,
});

function run(e: ReturnType<typeof createEnemy>, seconds: number, waterIds: number[] = [-1], c = ctx()) {
  const events: SimEvent[] = [];
  const list = [e];
  const frames = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < frames; i++) updateEnemies(list, c, waterIds, events);
  return events;
}

describe('Frostbot', () => {
  const def: EnemyDef = { id: 'f1', type: 'frostbot', x: 1000, y: 300, range: 80, speed: 55 };

  it('patrols back and forth along its ledge and reverses at the limits', () => {
    const e = createEnemy(def, 0);
    let min = Infinity;
    let max = -Infinity;
    let flips = 0;
    let lastDir = e.dir;
    // Two full back-and-forth legs (e.t counts distance travelled: span = 2 × range).
    for (let i = 0; i < Math.floor((160 * 2) / 55 / FIXED_DT) - 2; i++) {
      updateEnemies([e], ctx(), [-1], []);
      min = Math.min(min, e.x);
      max = Math.max(max, e.x);
      expect(e.y).toBe(300);
      if (e.dir !== lastDir) {
        flips += 1;
        lastDir = e.dir;
      }
    }
    expect(min).toBeGreaterThanOrEqual(1000 - 80 - 0.001);
    expect(max).toBeLessThanOrEqual(1000 + 80 + 0.001);
    expect(max - min).toBeGreaterThan(150);
    expect(flips).toBe(3);
  });

  it('resetEnemy restores its authored state', () => {
    const e = createEnemy(def, 0);
    run(e, 3);
    e.alive = false;
    resetEnemy(e);
    expect(e.alive).toBe(true);
    expect(e.x).toBe(1000);
    expect(e.dir).toBe(1);
    expect(e.t).toBe(0);
  });
});

describe('Snowhopper', () => {
  const def: EnemyDef = {
    id: 'h1',
    type: 'snowhopper',
    x: 500,
    y: 320,
    range: 60,
    hopHeight: 46,
    hopPeriod: 1.6,
  };

  it('telegraphs with a crouch before every hop', () => {
    const e = createEnemy(def, 0);
    const events: SimEvent[] = [];
    let sawCrouchBeforeHop = false;
    let hopStartX = 0;
    for (let i = 0; i < 60 * 4; i++) {
      const prev = e.hopState;
      updateEnemies([e], ctx(), [-1], events);
      if (prev === 'crouch' && e.hopState === 'hop') {
        expect(events.some((ev) => ev.type === 'enemyTelegraph' && ev.kind === 'snowhopper')).toBe(true);
        sawCrouchBeforeHop = true;
        hopStartX = e.x;
      }
      if (prev === 'hop' && e.hopState === 'land') {
        // A full hop moves it one range horizontally.
        expect(Math.abs(Math.abs(e.x - hopStartX) - 60)).toBeLessThan(3);
        expect(e.y).toBe(320);
      }
    }
    expect(sawCrouchBeforeHop).toBe(true);
  });

  it('crouches for HOP_CROUCH_FRAC of its period (scaled by difficulty) and hops an arc of hopHeight', () => {
    const e = createEnemy(def, 0);
    e.t = 0;
    // Advance to the crouch.
    while (e.hopState !== 'crouch') updateEnemies([e], ctx(), [-1], []);
    let crouchTicks = 0;
    while (e.hopState === 'crouch') {
      updateEnemies([e], ctx(), [-1], []);
      crouchTicks += 1;
    }
    expect(crouchTicks * FIXED_DT).toBeCloseTo(HOP_CROUCH_FRAC * 1.6, 1);
    // Easy mode telegraphs are longer.
    const e2 = createEnemy(def, 0);
    const easy = ctx({ telegraphScale: DIFFICULTIES.easy.telegraphScale });
    while (e2.hopState !== 'crouch') updateEnemies([e2], easy, [-1], []);
    let easyCrouch = 0;
    while (e2.hopState === 'crouch') {
      updateEnemies([e2], easy, [-1], []);
      easyCrouch += 1;
    }
    expect(easyCrouch).toBeGreaterThan(crouchTicks);
    // Hop arc apex.
    let maxRise = 0;
    let hopTicks = 0;
    while (e.hopState === 'hop') {
      updateEnemies([e], ctx(), [-1], []);
      hopTicks += 1;
      maxRise = Math.max(maxRise, 320 - e.y);
    }
    expect(hopTicks * FIXED_DT).toBeCloseTo(HOP_HOP_TIME, 1);
    expect(maxRise).toBeGreaterThan(43);
    expect(maxRise).toBeLessThanOrEqual(46.01);
  });

  it('bounces between home − range and home + range', () => {
    const e = createEnemy(def, 0);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 60 * 8; i++) {
      updateEnemies([e], ctx(), [-1], []);
      min = Math.min(min, e.x);
      max = Math.max(max, e.x);
    }
    expect(min).toBeGreaterThanOrEqual(440 - 0.01);
    expect(max).toBeLessThanOrEqual(560 + 0.01);
    expect(max - min).toBeGreaterThan(100);
  });
});

describe('Aqua Bot', () => {
  const def: EnemyDef = { id: 'a1', type: 'aquabot', x: 2000, y: 400, range: 150, speed: 70 };

  it('patrols underwater and ignores a player on dry land', () => {
    const e = createEnemy(def, 0);
    run(e, 2, [3], ctx({ playerX: 2000, playerY: 400, playerInWater: false, playerSwimming: false }));
    expect(e.mode).toBe('patrol');
    expect(e.vulnerable).toBe(false);
    expect(Math.abs(e.y - 400)).toBeLessThanOrEqual(6.01);
  });

  it('telegraphs, charges the swimmer and is vulnerable while dazed', () => {
    const e = createEnemy(def, 0);
    const events: SimEvent[] = [];
    const c = ctx({
      playerX: 2100,
      playerY: 404,
      playerInWater: true,
      playerWaterId: 3,
      playerSwimming: true,
    });
    updateEnemies([e], c, [3], events);
    expect(e.mode).toBe('tell');
    expect(events.some((ev) => ev.type === 'enemyTelegraph' && ev.kind === 'aquabot')).toBe(true);
    expect(e.dir).toBe(1);
    // Tell lasts 0.45 s × telegraphScale, then it charges.
    let tellTicks = 0;
    while (e.mode === 'tell') {
      updateEnemies([e], c, [3], events);
      tellTicks += 1;
    }
    expect(tellTicks * FIXED_DT).toBeCloseTo(0.45, 1);
    expect(e.mode).toBe('charge');
    expect(e.vulnerable).toBe(false);
    const x0 = e.x;
    const y0 = e.y;
    let chargeTicks = 0;
    while (e.mode === 'charge') {
      updateEnemies([e], c, [3], events);
      chargeTicks += 1;
    }
    expect(chargeTicks * FIXED_DT).toBeCloseTo(0.85, 1);
    expect(e.x - x0).toBeGreaterThan(120);
    expect(Math.hypot(e.x - x0, e.y - y0)).toBeGreaterThan(150);
    expect(e.mode).toBe('cooldown');
    expect(e.vulnerable).toBe(true);
    // Dazed: drifts back toward home, then resumes patrol.
    let cdTicks = 0;
    while (e.mode === 'cooldown') {
      updateEnemies([e], c, [3], events);
      cdTicks += 1;
    }
    expect(cdTicks * FIXED_DT).toBeCloseTo(1.15, 1);
    expect(e.mode).toBe('patrol');
    expect(e.vulnerable).toBe(false);
    expect(e.x).toBeLessThan(x0 + 260);
  });

  it('uses different water ids to decide who it can see', () => {
    const e = createEnemy(def, 0);
    const c = ctx({
      playerX: 2100,
      playerY: 404,
      playerInWater: true,
      playerWaterId: 9,
      playerSwimming: true,
    });
    updateEnemies([e], c, [3], []);
    expect(e.mode).toBe('patrol');
  });
});

describe('enemy hit boxes', () => {
  it('land enemies stand on their feet; the Aqua Bot is centred on its body', () => {
    const frost = createEnemy({ id: 'f', type: 'frostbot', x: 100, y: 200 }, 0);
    expect(enemyCentre(frost)).toMatchObject({ x: 100, y: 188, hw: 11, hh: 12 });
    const hop = createEnemy({ id: 'h', type: 'snowhopper', x: 100, y: 200 }, 1);
    expect(enemyCentre(hop)).toMatchObject({ x: 100, y: 190 });
    const aqua = createEnemy({ id: 'a', type: 'aquabot', x: 100, y: 200 }, 2);
    expect(enemyCentre(aqua)).toMatchObject({ x: 100, y: 200, hw: 13, hh: 11 });
  });

  it('overlaps only within the circle radius and can stomp from above', () => {
    const frost = createEnemy({ id: 'f', type: 'frostbot', x: 100, y: 200 }, 0);
    expect(enemyOverlap(frost, 100, 188, 6)).toBe(true);
    expect(enemyOverlap(frost, 100 + 11 + 5.9, 188, 6)).toBe(true);
    expect(enemyOverlap(frost, 100 + 11 + 6.1, 188, 6)).toBe(false);
    expect(enemyOverlap(frost, 100, 200 - 24 - 5, 6)).toBe(true);
    expect(enemyOverlap(frost, 100, 200 - 24 - 7, 6)).toBe(false);
  });
});
