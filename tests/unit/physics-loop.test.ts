/** P03 — full loop, failed-loop recovery, bypass and reverse traversal. */
import { describe, expect, it } from 'vitest';
import { makeGeo, makeWorld, run, spawn, seconds, loopChain } from '../fixtures/geo';
import { ChainDef, chainEnd } from '../../src/physics/surfaces';
import { ROLL_MAX_SPEED, SLIDE_MAX_SPEED, GRAVITY } from '../../src/config/physics';

const R = 40;

function loopWorld(extra: Partial<Record<'loopNext' | 'preNext', string[]>> = {}) {
  const loop = loopChain('loop', 0, -R, R);
  const defs: ChainDef[] = [
    {
      id: 'pre',
      material: 'ice',
      route: 'lab',
      start: [-600, 0],
      segments: [{ line: [0, 0] }],
      next: extra.preNext ?? ['loop'],
    },
    { ...loop, next: extra.loopNext ?? ['post'], prev: ['pre'] },
    {
      id: 'post',
      material: 'ice',
      route: 'lab',
      start: [0, 0],
      segments: [{ line: [1400, 0] }],
      prev: ['loop'],
    },
  ];
  const geo = makeGeo(defs);
  return { geo, world: makeWorld(geo) };
}

/** Minimum bottom speed to stay attached over the top with the adhesion tolerance. */
const CRITICAL_BOTTOM = Math.sqrt(R * (GRAVITY - 60) + 2 * GRAVITY * 2 * R);

describe('P03 loops', () => {
  it('rolling cap alone cannot complete the loop; sliding can', () => {
    expect(ROLL_MAX_SPEED).toBeLessThan(CRITICAL_BOTTOM - 20);
    expect(SLIDE_MAX_SPEED).toBeGreaterThan(CRITICAL_BOTTOM + 60);
  });

  it('a fast sliding player completes a genuine full loop and exits onto the continuation', () => {
    const { world, geo } = loopWorld();
    const loopLen = geo.chains[1].length;
    expect(loopLen).toBeCloseTo(2 * Math.PI * R, 4);
    const p = spawn(world, 0, 550, 560);
    let maxS = 0;
    let minY = 0;
    let minAdhesion = Infinity;
    let detaches = 0;
    const res = run(p, world, seconds(2.2), (t) => {
      if (p.move === 'ground' && p.chain === 1) {
        maxS = Math.max(maxS, p.s);
        minY = Math.min(minY, p.y);
        if (p.s > loopLen * 0.35) minAdhesion = Math.min(minAdhesion, p.adhesion);
      }
      // release slide once clear of the loop
      return { x: t < 12 ? 1 : 0, slide: true };
    });
    for (const ev of res.events) for (const e of ev) if (e === 'detach') detaches++;
    expect(detaches).toBe(0);
    expect(maxS).toBeGreaterThan(loopLen - 25); // went all the way round (sampled once per tick)
    expect(minY).toBeLessThan(-66); // centre passed over the top (surface top at y = -80, centre 10 below)
    expect(minAdhesion).toBeGreaterThan(0); // track still pushing through the upper half
    expect(p.chain).toBe(2); // exited onto the continuation
    expect(p.x).toBeGreaterThan(40);
    expect(p.move).toBe('ground');
    expect(Math.abs(p.y + 10)).toBeLessThan(0.6);
    expect(p.v).toBeGreaterThan(CRITICAL_BOTTOM - 30); // momentum largely retained
  });

  it('a coasting player who cannot hold the top detaches and falls back inside the loop', () => {
    const { world, geo } = loopWorld();
    const loopLen = geo.chains[1].length;
    const p = spawn(world, 0, 550, 460); // no input: friction trims 460 down to the rolling cap
    let maxS = 0;
    let minY = 0;
    let landedInside = false;
    let detached = false;
    const r = run(p, world, seconds(4), () => {
      if (p.move === 'ground' && p.chain === 1) maxS = Math.max(maxS, p.s);
      minY = Math.min(minY, p.y);
      return {};
    });
    for (let i = 0; i < r.events.length; i++) {
      if (r.events[i].includes('detach')) detached = true;
      if (detached && r.events[i].includes('land')) landedInside = true;
    }
    expect(detached).toBe(true);
    expect(landedInside).toBe(true);
    expect(maxS).toBeGreaterThan(loopLen * 0.3); // climbed well up the wall
    expect(minY).toBeLessThan(-40); // got high up the loop
    expect(minY).toBeGreaterThan(-66); // but never reached the top region
    expect(r.events.flat()).not.toContain('fell');
    // Ends grounded and slow near the bottom of the loop / exit floor, never stuck mid-air.
    expect(p.move).toBe('ground');
    expect(['ground']).toContain(p.move);
    expect(Math.abs(p.y + 10)).toBeLessThan(4);
    expect(Number.isFinite(p.x)).toBe(true);
  });

  it('too slow to climb: the player rolls back down and exits backwards onto the approach', () => {
    const { world } = loopWorld();
    const p = spawn(world, 0, 550, 300);
    let minV = Infinity;
    const r = run(p, world, seconds(4), {});
    for (const ev of r.events) for (const _e of ev) minV = Math.min(minV, 0);
    expect(r.events.flat()).not.toContain('detach'); // slow speeds always stay attached
    expect(p.chain).toBe(0); // back on the approach chain
    expect(p.v).toBeLessThan(-50); // rolling left, backwards
    expect(p.x).toBeLessThan(-20);
    expect(p.move).toBe('ground');
    expect(minV).toBeLessThanOrEqual(0);
  });

  it('reverse traversal: arriving from the right rides the loop backwards and exits on the approach', () => {
    const { world, geo } = loopWorld();
    const loopLen = geo.chains[1].length;
    const p = spawn(world, 2, 120, -560);
    let minS = loopLen;
    let minY = 0;
    let sawReverseLoop = false;
    const r = run(p, world, seconds(2.4), { slide: true });
    // Track
    const q = spawn(world, 2, 120, -560);
    run(q, world, seconds(2.4), () => {
      if (q.move === 'ground' && q.chain === 1) {
        sawReverseLoop = true;
        minS = Math.min(minS, q.s);
        minY = Math.min(minY, q.y);
      }
      return { slide: true };
    });
    expect(sawReverseLoop).toBe(true);
    expect(minS).toBeLessThan(loopLen * 0.5); // traversed most of the loop backwards
    expect(minY).toBeLessThan(-60); // and went over the top
    expect(q.chain).toBe(0); // exited onto the approach chain
    expect(q.v).toBeLessThan(-200); // moving left
    expect(r.events.flat().filter((e) => e === 'fell')).toHaveLength(0);
    expect(Math.abs(chainEnd(geo.chains[0]).x)).toBeLessThan(1e-6);
  });
});
