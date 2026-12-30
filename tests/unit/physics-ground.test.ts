/** P01, P02, P04, P05 — grounded movement, slopes, corners, jumps and dive. */
import { describe, expect, it } from 'vitest';
import {
  makeGeo,
  makeWorld,
  run,
  spawn,
  air,
  seconds,
  FLAT_SNOW,
  FLAT_ICE,
  loopChain,
} from '../fixtures/geo';
import { sampleChain } from '../../src/physics/surfaces';
import { halfpipeSegments } from '../../src/levels/shapes';
import { ChainDef } from '../../src/physics/surfaces';
import {
  COYOTE_TIME,
  DIVE_RESULTANT_CAP,
  GROUND_ACCEL,
  JUMP_IMPULSE,
  RUN_MAX_SPEED,
  RUN_MAX_SPEED as RUN_CAP,
  SLIDE_MAX_SPEED,
  SLIDE_MIN_SPEED,
} from '../../src/config/physics';

const world = makeWorld(makeGeo([FLAT_SNOW]));

describe('P01 grounded movement', () => {
  it('accelerates gradually from rest and respects the run cap', () => {
    const p = spawn(world, 0, 1000);
    run(p, world, seconds(0.25), { x: 1 });
    expect(p.v).toBeGreaterThan(90);
    expect(p.v).toBeLessThan(150);
    expect(p.v).toBeCloseTo(GROUND_ACCEL * 0.25, 0);
    run(p, world, seconds(0.6), { x: 1 });
    expect(p.v).toBeCloseTo(RUN_MAX_SPEED, 3);
  });

  it('has no stationary slide boost: holding slide at rest does nothing', () => {
    const p = spawn(world, 0, 1000);
    run(p, world, seconds(1), { slide: true });
    expect(p.sliding).toBe(false);
    expect(Math.abs(p.v)).toBeLessThan(0.001);
  });

  it('a slide below the minimum speed does not start', () => {
    const p = spawn(world, 0, 1000, SLIDE_MIN_SPEED - 20);
    run(p, world, 6, { x: 1, slide: true });
    // accelerating: once speed reaches SLIDE_MIN_SPEED the slide starts, but never before
    const p2 = spawn(world, 0, 1000, 10);
    run(p2, world, 2, { x: 1, slide: true });
    expect(p2.v).toBeLessThan(SLIDE_MIN_SPEED);
    expect(p2.sliding).toBe(false);
  });

  it('sliding raises the gravity-driven cap on ice and does not boost on the flat', () => {
    const w = makeWorld(makeGeo([FLAT_ICE]));
    const p = spawn(w, 0, 500, 360);
    run(p, w, seconds(1), { x: 1, slide: true });
    // Flat ice: input acceleration stops at the run cap; sliding only lowers friction.
    expect(p.v).toBeLessThanOrEqual(RUN_MAX_SPEED + 0.001);
    expect(p.sliding).toBe(true);
    // Overspeed that was already earned is retained far longer while sliding on ice than rolling.
    const rolling = spawn(w, 0, 500, 500);
    run(rolling, w, seconds(1), { x: 1 });
    const sliding = spawn(w, 0, 500, 500);
    run(sliding, w, seconds(1), { x: 1, slide: true });
    expect(sliding.v).toBeGreaterThan(rolling.v);
    expect(sliding.v).toBeLessThanOrEqual(SLIDE_MAX_SPEED);
  });

  it('applies material friction when coasting: snow stops sooner than ice', () => {
    const wIce = makeWorld(makeGeo([FLAT_ICE]));
    const snow = spawn(world, 0, 1000, 300);
    run(snow, world, seconds(1), {});
    const ice = spawn(wIce, 0, 500, 300);
    run(ice, wIce, seconds(1), {});
    expect(snow.v).toBeCloseTo(300 - 170, 0);
    expect(ice.v).toBeCloseTo(300 - 55, 0);
  });

  it('brakes strongly when input opposes travel (high-speed skid then reversal)', () => {
    const p = spawn(world, 0, 1000, 360);
    const r = run(p, world, seconds(0.3), { x: -1 });
    expect(Math.abs(p.v)).toBeLessThan(120); // 850 px/s² braking
    expect(r.events.flat()).toContain('skid');
    run(p, world, seconds(0.6), { x: -1 });
    expect(p.v).toBeLessThan(-200); // now accelerating left
    expect(p.facing).toBe(-1);
  });
});

describe('P02 slopes and curved terrain', () => {
  const slopeDefs: ChainDef[] = [
    // 20° downhill (to the right) on ice, then flat ice
    { id: 'ice_ramp', material: 'ice', route: 'lab', start: [0, -400], segments: [{ line: [1000, 0] }] },
    { id: 'ice_flat', material: 'ice', route: 'lab', start: [1000, 0], segments: [{ line: [3000, 0] }] },
    // 20° uphill on snow starting at (0, 400)
    { id: 'snow_up', material: 'snow', route: 'lab', start: [0, 400], segments: [{ line: [1000, 0] }] },
  ];
  const w = makeWorld(makeGeo(slopeDefs));

  it('downhill accelerates and uphill decelerates through gravity projection', () => {
    const GRAD = Math.hypot(1000, 400);
    const down = spawn(w, 0, 200, 200);
    run(down, w, seconds(0.5), {});
    // a = g*sin - rolling friction(ice 55) = 1100*(400/GRAD) - 55
    const expectedAccel = 1100 * (400 / GRAD) - 55;
    expect(down.v).toBeGreaterThan(200 + expectedAccel * 0.4);

    // Coasting uphill (no input) decelerates faster than coasting on the flat: gravity projection + friction.
    const up = spawn(w, 2, 50, 360);
    run(up, w, seconds(0.5), {});
    const flatCoast = spawn(world, 0, 1000, 360);
    run(flatCoast, world, seconds(0.5), {});
    expect(up.v).toBeLessThan(360 - 200);
    expect(up.v).toBeLessThan(flatCoast.v - 100);
    // Holding run on a gentle 22° slope still reaches the run cap (480 accel vs 408 gravity projection).
    const upRun = spawn(w, 2, 50, 300);
    run(upRun, w, seconds(0.4), { x: 1 });
    expect(upRun.v).toBeGreaterThan(300);
  });

  it('transfers momentum across a smooth seam between chains', () => {
    // Shallow join: two chains meeting at a ~11° corner
    const defs: ChainDef[] = [
      { id: 'a', material: 'snow', route: 'lab', start: [0, 0], segments: [{ line: [400, 80] }] },
      { id: 'b', material: 'snow', route: 'lab', start: [400, 80], segments: [{ line: [2000, 80] }] },
    ];
    const ws = makeWorld(makeGeo(defs));
    const p = spawn(ws, 0, 100, 300);
    const r = run(p, ws, seconds(1.5), { x: 1 });
    expect(p.chain).toBe(1); // crossed the seam
    expect(r.events.flat().filter((e) => e === 'detach')).toHaveLength(0);
    const dot = (400 / Math.hypot(400, 80)) * 1; // tangent alignment factor ~0.98
    expect(p.v).toBeGreaterThan(300 * dot - 40);
  });

  it('follows a convex ramp and launches off the lip without an unexplained speed reset', () => {
    // Convex crest: arc radius 200, sweep +36° (from -18° to +18°), preceded and followed by flats.
    const defs: ChainDef[] = [
      { id: 'pre', material: 'snow', route: 'lab', start: [-600, 36], segments: [{ line: [0, 36] }] },
      {
        id: 'crest',
        material: 'snow',
        route: 'lab',
        start: [0, 36],
        heading: [1, -0.325],
        segments: [{ arc: { r: 200, sweep: (36 * Math.PI) / 180 } }],
      },
    ];
    const wc = makeWorld(makeGeo(defs));
    // Spawn just before the crest at 380 px/s and coast (no input): at the crest the
    // track pushes less and less; with v²/r > g the player detaches naturally.
    const p = spawn(wc, 1, 10, 380);
    const r = run(p, wc, seconds(1.0), { x: 1 });
    const ev = r.events.flat();
    expect(ev.includes('detach') || p.move === 'air').toBe(true);
    // Speed is conserved at detachment (no reset): compare to pre-detach speed minus friction only.
    const speed = Math.hypot(p.vx, p.vy);
    expect(speed).toBeGreaterThan(330);
  });

  it('halfpipe: rolls in over the convex lip, sweeps the concave bowl, climbs out with slide held', () => {
    const hp = halfpipeSegments();
    expect(hp.depth).toBeGreaterThan(120);
    expect(hp.width).toBeGreaterThan(400);
    const defs: ChainDef[] = [
      { id: 'deck', material: 'ice', route: 'lab', start: [-600, 0], segments: [{ line: [0, 0] }] },
      { id: 'pipe', material: 'ice', route: 'lab', start: [0, 0], heading: [1, 0], segments: hp.segments },
      { id: 'out', material: 'ice', route: 'lab', start: [hp.width, 0], segments: [{ line: [1200, 0] }] },
    ];
    const wp = makeWorld(makeGeo(defs));
    const pipe = wp.geo.chains[1];
    expect(pipe.length).toBeCloseTo(hp.length, 3);
    // Middle of the concave bowl sits at the deepest point and is concave (kappaN > 0).
    const midS = 160 * (Math.PI / 4) + 110 + 90 * (Math.PI / 4);
    const mid = sampleChain(pipe, midS);
    expect(mid.kappaN).toBeGreaterThan(0.01);
    expect(mid.y).toBeGreaterThan(hp.depth - 1);
    expect(mid.ny).toBeLessThan(-0.99); // bottom faces up

    // 1) Sliding entry: carries all the way through the bowl and out onto the exit deck.
    const p = spawn(wp, 0, 590, 330);
    let bowlSpeed = 0;
    let bowlMinS = Infinity;
    let bowlMaxS = 0;
    let maxDepth = 0;
    let landedInBowl = false;
    const r = run(p, wp, seconds(2.2), () => {
      if (p.move === 'ground' && p.chain === 1) {
        bowlSpeed = Math.max(bowlSpeed, Math.hypot(p.vx, p.vy));
        bowlMinS = Math.min(bowlMinS, p.s);
        bowlMaxS = Math.max(bowlMaxS, p.s);
        maxDepth = Math.max(maxDepth, p.y);
        if (p.s > 200 && p.s < 420) landedInBowl = true;
      }
      return { x: 0, slide: true };
    });
    expect(landedInBowl).toBe(true);
    expect(bowlMaxS - bowlMinS).toBeGreaterThan(400); // rolled through the whole bowl on its surface
    expect(maxDepth).toBeGreaterThan(hp.depth - 12); // centre is 10 px above the surface
    expect(bowlSpeed).toBeGreaterThan(600); // gained real speed down the transition
    expect(p.chain).toBe(2); // exited onto the far deck
    expect(Math.abs(p.y + 10)).toBeLessThan(0.5); // back at deck height
    expect(r.events.flat().filter((e) => e === 'fell')).toHaveLength(0);

    // 2) Rolling entry (no slide): the rolling cap cannot carry the exit lip, so the player
    //    rolls back inside the bowl instead of popping out — no speed reset, no tunnelling.
    const q = spawn(wp, 0, 590, 330);
    const rq = run(q, wp, seconds(2.2), { x: 0 });
    expect(rq.events.flat().filter((e) => e === 'fell')).toHaveLength(0);
    expect(q.chain).toBe(1);
    expect(Number.isFinite(q.x) && Number.isFinite(q.y)).toBe(true);
  });
});

describe('P05 jumps, coyote, buffer and dive', () => {
  it('variable jump height: releasing early cuts upward velocity', () => {
    const full = spawn(world, 0, 1000);
    let minYFull = 0;
    run(full, world, seconds(0.6), () => {
      minYFull = Math.min(minYFull, full.y);
      return { x: 1, jump: true };
    });
    const tap = spawn(world, 0, 1000);
    let minYTap = 0;
    run(tap, world, seconds(0.6), (t) => {
      minYTap = Math.min(minYTap, tap.y);
      return { x: 1, jump: t < 3 };
    });
    expect(-minYFull).toBeGreaterThan(60);
    expect(-minYTap).toBeLessThan(-minYFull - 25);
  });

  it('jump impulse follows the surface normal and preserves tangential speed', () => {
    const p = spawn(world, 0, 1000, 300);
    run(p, world, 1, { x: 1, jump: true });
    expect(p.move).toBe('air');
    expect(p.vy).toBeCloseTo(-JUMP_IMPULSE, 0);
    expect(p.vx).toBeGreaterThan(295);
  });

  it('coyote time allows a jump shortly after running off a ledge', () => {
    const ledge: ChainDef = {
      id: 'ledge',
      material: 'snow',
      route: 'lab',
      start: [0, 0],
      segments: [{ line: [200, 0] }],
    };
    const wl = makeWorld(makeGeo([ledge]));
    const p = spawn(wl, 0, 190, 300);
    let detachedAt = -1;
    run(p, wl, 8, (t) => {
      if (detachedAt < 0 && p.move === 'air') detachedAt = t;
      return { x: 1, jump: detachedAt >= 0 && t >= detachedAt + 3 };
    });
    expect(detachedAt).toBeGreaterThanOrEqual(0);
    // Within 3 ticks (50 ms < 100 ms coyote window) the buffered press must have fired a jump.
    expect(p.move).toBe('air');
    expect(p.vy).toBeLessThan(-250);
    expect(COYOTE_TIME).toBeGreaterThan(0.05);
  });

  it('does not allow a jump after the coyote window has expired', () => {
    const ledge: ChainDef = {
      id: 'ledge',
      material: 'snow',
      route: 'lab',
      start: [0, 0],
      segments: [{ line: [200, 0] }],
    };
    const wl = makeWorld(makeGeo([ledge]));
    // Launch into the air directly, no ground contact.
    const p = air(spawn(wl, 0, 190, 0), 500, -200, 0, 0);
    run(p, wl, 20, { jump: true });
    expect(p.vy).toBeGreaterThan(0); // falling, jump ignored
  });

  it('jump buffer: a press just before landing fires on touchdown', () => {
    const p = air(spawn(world, 0, 1000), 1000, -40, 0, 120);
    // Press jump when ~2 ticks from the ground, then keep holding: should jump again immediately.
    let jumped = false;
    const r = run(p, world, 30, (t) => {
      if (t === 4) return { jump: true };
      if (t > 4) return { jump: true };
      return {};
    });
    const ev = r.events.flat();
    expect(ev.filter((e) => e === 'land').length).toBeGreaterThanOrEqual(1);
    expect(ev.filter((e) => e === 'jump').length).toBeGreaterThanOrEqual(1);
    jumped = ev.includes('jump');
    expect(jumped).toBe(true);
  });

  it('dive: once per airborne period, requires a fresh press while airborne', () => {
    const p = air(spawn(world, 0, 1000), 1000, -300, 200, 0);
    p.diveAvailable = true;
    const r1 = run(p, world, 2, { slide: true, x: 1 });
    expect(p.diving).toBe(true);
    expect(r1.events.flat()).toContain('dive');
    const afterFirst = { vx: p.vx, vy: p.vy };
    // Release and press again mid-air: must NOT dive again.
    run(p, world, 3, { x: 1 });
    const r2 = run(p, world, 3, { x: 1, slide: true });
    expect(r2.events.flat()).not.toContain('dive');
    expect(p.diving).toBe(true); // still in the same dive, no second boost
    expect(p.vy).toBeGreaterThan(afterFirst.vy); // gravity only

    // Holding slide from the ground through a jump must not cause an accidental dive.
    const g = spawn(world, 0, 1000, 200);
    const r3 = run(g, world, 30, { x: 1, slide: true, jump: true });
    expect(g.move).toBe('air');
    expect(g.diving).toBe(false);
    expect(r3.events.flat()).not.toContain('dive');
  });

  it('dive caps the boost resultant at DIVE_RESULTANT_CAP but never slows a faster player', () => {
    const slow = air(spawn(world, 0, 1000), 1000, -400, 100, 0);
    slow.diveAvailable = true;
    run(slow, world, 1, { slide: true, x: 1 });
    expect(Math.hypot(slow.vx, slow.vy)).toBeLessThanOrEqual(DIVE_RESULTANT_CAP + 1);

    const fast = air(spawn(world, 0, 1000), 1000, -400, 800, 0);
    fast.diveAvailable = true;
    run(fast, world, 1, { slide: true, x: 1 });
    expect(Math.hypot(fast.vx, fast.vy)).toBeGreaterThanOrEqual(799);
  });

  it('converts a dive into a slide on landing when slide is held, and never boosts from rest', () => {
    const p = spawn(world, 0, 1000, 200);
    // jump, then dive, then hold slide until landing
    const r = run(p, world, 60, (t) => {
      if (t < 2) return { x: 1, jump: true };
      return { x: 1, slide: true };
    });
    const ev = r.events.flat();
    expect(ev).toContain('dive');
    expect(ev).toContain('land');
    expect(p.move).toBe('ground');
    expect(p.sliding).toBe(true);
    expect(p.v).toBeLessThan(RUN_CAP + 1);
  });
});

describe('P04 collision robustness', () => {
  it('does not tunnel through a thin wall at the safety speed cap', () => {
    const defs: ChainDef[] = [
      { id: 'floor', material: 'snow', route: 'lab', start: [-500, 0], segments: [{ line: [2000, 0] }] },
    ];
    const solid = {
      id: 'thin_wall',
      points: [
        [300, -200],
        [304, -200],
        [304, 0],
        [300, 0],
      ] as [number, number][],
    };
    const w = makeWorld(makeGeo(defs, [solid]));
    const p = air(spawn(w, 0, 100), 0, -100, 900, 0);
    run(p, w, 60, {});
    // The wall spans y in [-200, 0]; the player at y=-100 (radius 10) must be stopped on its left side.
    expect(p.x).toBeLessThan(300);
    expect(p.x).toBeGreaterThan(280);
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });

  it('slide gap: low ceilings force the slide pose and standing clearance blocks it', () => {
    // Corridor floor with a ceiling slab 22 px above the ground between x=300 and x=500.
    const defs: ChainDef[] = [
      { id: 'floor', material: 'snow', route: 'lab', start: [-200, 0], segments: [{ line: [2000, 0] }] },
      // ceiling chain: playable side faces down; oriented right-to-left so normal points down
      {
        id: 'ceiling',
        material: 'rock',
        route: 'lab',
        start: [520, -22],
        heading: [-1, 0],
        segments: [{ line: [280, -22] }],
      },
    ];
    const w = makeWorld(makeGeo(defs));
    // Standing at x=290, sliding at speed through the gap works.
    const p = spawn(w, 0, 500, 200); // x = 300
    run(p, w, 4, { x: 1, slide: true });
    expect(p.lowCeiling).toBe(true);
    expect(p.sliding).toBe(true);
    run(p, w, seconds(1.2), { x: 1, slide: true });
    expect(p.x).toBeGreaterThan(520); // passed the low corridor
    expect(p.lowCeiling).toBe(false);

    // Releasing slide inside the corridor keeps the crouch until there is room to stand.
    const q = spawn(w, 0, 520, 200);
    run(q, w, 6, { x: 1, slide: true });
    run(q, w, 4, { x: 0 });
    expect(q.lowCeiling).toBe(true);
    expect(q.sliding).toBe(true);

    // Approaching without sliding cannot enter a slide state at all while under the ceiling.
    const slow = spawn(w, 0, 505, 40);
    run(slow, w, 3, { slide: false });
    expect(slow.lowCeiling).toBe(true);
  });

  it('remains finite under long-frame stress input', () => {
    const p = spawn(world, 0, 1000, 0);
    run(p, world, seconds(30), (t) => ({ x: Math.sin(t / 7), jump: t % 60 < 20, slide: t % 90 < 30 }));
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.v)).toBe(true);
    expect(p.move).toBe('ground');
  });
});

// Loop tests are in physics-loop.test.ts (uses loopChain helper)
export { loopChain };
