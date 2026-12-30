/** P06 — swimming, surface behaviour, entry retention and breach launch. */
import { describe, expect, it } from 'vitest';
import { air, makeGeo, makeWorld, run, spawn, seconds } from '../fixtures/geo';
import { ChainDef } from '../../src/physics/surfaces';
import { WaterVolume } from '../../src/physics/controller';
import {
  SWIM_ACCEL,
  SWIM_LAUNCH_DEPTH,
  SWIM_LAUNCH_SPEED,
  SWIM_SPEED,
  WATER_HYSTERESIS,
  WATER_REENTRY_COOLDOWN,
} from '../../src/config/physics';

const BASIN_FLOOR_Y = 240;
const WATER_TOP = 100;
const WATER_BOTTOM = 252; // overlaps the basin floor (y = 240) so the edge is never on a seam

const floor: ChainDef = {
  id: 'basin_floor',
  material: 'rock',
  route: 'lab',
  start: [-500, BASIN_FLOOR_Y],
  segments: [{ line: [4000, BASIN_FLOOR_Y] }],
};

function waterAt(index = 0): WaterVolume {
  return { index, id: 'pool', x: -100, y: WATER_TOP, w: 800, h: WATER_BOTTOM - WATER_TOP, tags: ['water'] };
}

function makeBasin(vols: WaterVolume[] = [waterAt()]) {
  const geo = makeGeo([floor]);
  return makeWorld(geo, vols);
}

/** Drop the player from the air so they enter the pool from above. */
function dropIntoPool(x = 100, vy = 300) {
  const w = makeBasin();
  const p = air(spawn(w, 0, 100), x, WATER_TOP - 80, 0, vy);
  return { w, p };
}

describe('P06 swimming', () => {
  it('entering from a fall splashes in, loses speed and switches to swim mode', () => {
    const { w, p } = dropIntoPool(100, 300);
    const r = run(p, w, 60, {});
    expect(r.events.flat()).toContain('splash');
    expect(p.move).toBe('swim');
    expect(p.waterId).toBe(0);
    expect(p.y).toBeGreaterThan(WATER_TOP); // below the surface
    expect(p.vy).toBeLessThan(300 * 0.8); // impact energy absorbed
    expect(p.dead).toBe(false);
  });

  it('has no oxygen limit: 60 s underwater with no input never harms the player', () => {
    const { w, p } = dropIntoPool(100, 300);
    run(p, w, 40, {});
    expect(p.move).toBe('swim');
    const r = run(p, w, seconds(60), (t) => ({ x: Math.sin(t / 30) * 0.4, y: Math.cos(t / 45) * 0.4 }));
    expect(p.dead).toBe(false);
    expect(['swim', 'air']).toContain(p.move);
    expect(r.events.flat().filter((e) => e === 'fell')).toHaveLength(0);
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });

  it('8-direction thrust: accelerates in any input direction and caps at SWIM_SPEED', () => {
    const { w, p } = dropIntoPool(100, 300);
    run(p, w, 40, {});
    expect(p.move).toBe('swim');
    // Push diagonally up-right for 0.25 s: both axes accelerate together (8-direction thrust).
    run(p, w, seconds(0.25), { x: 1, y: -1 });
    expect(p.vx).toBeGreaterThan(20);
    expect(p.vy).toBeLessThan(-40);
    // Sustained swim: speed saturates at the cap.
    run(p, w, seconds(2), { x: 1, y: 0 });
    expect(Math.hypot(p.vx, p.vy)).toBeLessThanOrEqual(SWIM_SPEED + 0.5);
    expect(Math.hypot(p.vx, p.vy)).toBeGreaterThan(SWIM_SPEED * 0.7);
    // The steady-state speed for constant thrust is accel / drag = SWIM_ACCEL / SWIM_DRAG_MOVING
    expect(SWIM_ACCEL).toBeGreaterThan(0);
  });

  it('the surface is a hard ceiling while swimming and never flickers into air mode', () => {
    const { w, p } = dropIntoPool(100, 300);
    run(p, w, 40, {});
    const r = run(p, w, seconds(2.5), { y: -1 });
    const flat = r.events.flat();
    expect(flat.filter((e) => e === 'splash')).toHaveLength(0); // no re-entry spam
    expect(flat.filter((e) => e === 'exitWater')).toHaveLength(0); // did not pop out by holding up
    expect(p.move).toBe('swim');
    expect(p.y).toBeGreaterThanOrEqual(WATER_TOP + 2 - 1e-6); // held just below the surface
    expect(p.y).toBeLessThan(WATER_TOP + 4 + 0.5);
    expect(p.vy).toBeLessThanOrEqual(0.001); // not moving upward through the surface
  });

  it('idle buoyancy slowly floats the swimmer upward without surfacing by itself', () => {
    const { w, p } = dropIntoPool(100, 300);
    run(p, w, 40, {});
    run(p, w, seconds(1.6), {}); // let entry momentum bleed off; now it settles
    const y0 = p.y;
    run(p, w, seconds(1), {});
    expect(p.y).toBeLessThan(y0); // rising gently
    expect(p.y).toBeGreaterThan(y0 - 40); // but slowly (24 px/s² buoyancy with drag)
    expect(p.move).toBe('swim');
  });

  it('breach launch: a jump press near the surface throws the player out at >= SWIM_LAUNCH_SPEED', () => {
    const { w, p } = dropIntoPool(100, 300);
    run(p, w, 40, {});
    // Float up near the surface first.
    run(p, w, seconds(1.5), { y: -1 });
    expect(p.y - WATER_TOP).toBeLessThanOrEqual(SWIM_LAUNCH_DEPTH);
    const r = run(p, w, 2, { y: -1, jump: true });
    const flat = r.events.flat();
    expect(flat).toContain('exitWater');
    expect(flat).toContain('jump');
    expect(p.move).toBe('air');
    expect(p.vy).toBeLessThanOrEqual(-SWIM_LAUNCH_SPEED + 20); // one tick of gravity already applied
    expect(p.vy).toBeGreaterThanOrEqual(-SWIM_LAUNCH_SPEED - 1);
    // Re-entry is blocked for the cooldown window, so the breach is not swallowed next tick.
    expect(p.waterCooldown).toBeGreaterThan(0);
    expect(WATER_REENTRY_COOLDOWN).toBeGreaterThan(0.15);
    run(p, w, 4, {});
    expect(p.move).toBe('air');
    const topY = p.y;
    expect(topY).toBeLessThan(WATER_TOP); // actually cleared the water
    // Then it falls back in and splashes again after the cooldown.
    const r2 = run(p, w, 40, {});
    expect(r2.events.flat()).toContain('splash');
    expect(p.move).toBe('swim');
  });

  it('a jump press deep underwater does nothing (no launch from depth)', () => {
    const { w, p } = dropIntoPool(100, 300);
    run(p, w, 40, {});
    run(p, w, seconds(0.6), { y: 1 }); // swim down
    expect(p.y - WATER_TOP).toBeGreaterThan(SWIM_LAUNCH_DEPTH);
    const r = run(p, w, 2, { y: 1, jump: true });
    expect(r.events.flat()).not.toContain('exitWater');
    expect(p.move).toBe('swim');
  });

  it('leaving the volume sideways hands control back to air physics', () => {
    const w = makeBasin([waterAt()]);
    const p = spawn(w, 0, 100, 0);
    // Place the player in the water near the right edge, swimming right.
    air(p, -100 + 800 - 30, WATER_TOP + 50, 0, 0);
    run(p, w, 2, {});
    expect(p.move).toBe('swim');
    const r = run(p, w, seconds(1.2), { x: 1, y: 0 });
    expect(r.events.flat()).toContain('exitWater');
    expect(p.x).toBeGreaterThan(-100 + 800 - WATER_HYSTERESIS);
    expect(p.move).not.toBe('swim');
  });

  it('overspeed from a fast fall decays smoothly to the swim cap rather than snapping', () => {
    const { w, p } = dropIntoPool(100, 880);
    run(p, w, 40, {});
    expect(p.move).toBe('swim');
    const afterEntry = Math.hypot(p.vx, p.vy);
    run(p, w, 3, {});
    const after = Math.hypot(p.vx, p.vy);
    expect(after).toBeLessThan(afterEntry + 1);
    expect(after).toBeGreaterThan(Math.min(afterEntry, SWIM_SPEED) * 0.5);
  });
});
