/** P07 — fixed-step accumulator: frame-rate independence, clamping, recovery. */
import { describe, expect, it } from 'vitest';
import { FixedStepper } from '../../src/sim/fixedStep';
import { FIXED_DT, MAX_STEPS_PER_FRAME } from '../../src/config/physics';
import { makeGeo, makeWorld, run, spawn, spawn as spawnPlayer, FLAT_SNOW } from '../fixtures/geo';
import { InputFrame, PlayerState, emptyInput, stepPlayer } from '../../src/physics/controller';
import { ChainDef } from '../../src/physics/surfaces';

describe('P07 fixed-step stepper', () => {
  it('always steps at 60 Hz regardless of render frame rate', () => {
    for (const hz of [30, 50, 60, 75, 120, 144, 240]) {
      const stepper = new FixedStepper();
      const frames = Math.round(hz * 10); // 10 seconds
      let steps = 0;
      for (let i = 0; i < frames; i++) steps += stepper.advance(1 / hz);
      expect(Math.abs(steps - 600)).toBeLessThanOrEqual(1);
      expect(stepper.alpha).toBeGreaterThanOrEqual(0);
      expect(stepper.alpha).toBeLessThan(1);
    }
  });

  it('clamps huge frame times (tab switch / lag spike) to at most 5 steps', () => {
    const stepper = new FixedStepper();
    expect(stepper.advance(0.5)).toBe(MAX_STEPS_PER_FRAME);
    expect(stepper.advance(5)).toBe(MAX_STEPS_PER_FRAME);
    // The backlog is dropped rather than replayed in slow motion.
    expect(stepper.advance(FIXED_DT)).toBe(1);
  });

  it('ignores negative / NaN frame times safely', () => {
    const stepper = new FixedStepper();
    expect(stepper.advance(-1)).toBe(0);
    expect(stepper.advance(Number.NaN)).toBe(0);
    expect(stepper.advance(FIXED_DT * 0.99)).toBe(0);
    expect(stepper.advance(FIXED_DT * 0.02)).toBe(1);
  });

  it('reset() clears partial time', () => {
    const stepper = new FixedStepper();
    stepper.advance(FIXED_DT * 0.6);
    stepper.reset();
    expect(stepper.alpha).toBe(0);
    expect(stepper.advance(FIXED_DT * 0.5)).toBe(0);
  });

  it('produces identical simulation state at 30, 60, 144 and 240 Hz for the same timed script', () => {
    // A timed input script (function of simulated seconds) sampled once per fixed step.
    const script = (t: number): Partial<{ x: number; y: number; jump: boolean; slide: boolean }> => ({
      x: t > 0.1 && t < 2.2 ? 1 : 0,
      jump: (t > 0.5 && t < 0.9) || (t > 1.6 && t < 2.0),
      slide: t > 2.4 && t < 3.4,
    });
    const def = FLAT_SNOW;
    const world = makeWorld(makeGeo([def as ChainDef]));

    const simulate = (hz: number): PlayerState => {
      const stepper = new FixedStepper();
      const p = spawnPlayer(world, 0, 100);
      let simTick = 0;
      const prevHeld = { jump: false, slide: false };
      const frames = Math.round(hz * 4.0);
      for (let i = 0; i < frames; i++) {
        const steps = stepper.advance(1 / hz);
        for (let k = 0; k < steps; k++) {
          const t = simTick * FIXED_DT;
          const held = script(t);
          const jump = !!held.jump;
          const slide = !!held.slide;
          const frame: InputFrame = {
            ...emptyInput(),
            x: held.x ?? 0,
            y: held.y ?? 0,
            jumpPressed: jump && !prevHeld.jump,
            jumpHeld: jump,
            jumpReleased: !jump && prevHeld.jump,
            slidePressed: slide && !prevHeld.slide,
            slideHeld: slide,
            slideReleased: !slide && prevHeld.slide,
          };
          const ev: Parameters<typeof stepPlayer>[4] = [];
          stepPlayer(p, frame, world, FIXED_DT, ev);
          prevHeld.jump = jump;
          prevHeld.slide = slide;
          simTick++;
        }
      }
      return p;
    };

    const ref = simulate(60);
    for (const hz of [30, 144, 240]) {
      const other = simulate(hz);
      expect(other.x).toBeCloseTo(ref.x, 6);
      expect(other.y).toBeCloseTo(ref.y, 6);
      expect(other.vx).toBeCloseTo(ref.vx, 6);
      expect(other.vy).toBeCloseTo(ref.vy, 6);
      expect(other.move).toBe(ref.move);
      expect(other.chain).toBe(ref.chain);
    }
  });

  it('deterministic fixtures: replaying the same script twice is bit-identical', () => {
    const world = makeWorld(makeGeo([FLAT_SNOW]));
    const a = spawn(world, 0, 100);
    const b = spawn(world, 0, 100);
    const mk = (p: PlayerState) =>
      run(p, world, 600, (t) => ({ x: Math.sin(t / 11), jump: t % 70 < 12, slide: t % 90 < 25 }));
    const ra = mk(a);
    const rb = mk(b);
    expect(a.x).toBe(b.x);
    expect(a.y).toBe(b.y);
    expect(a.vx).toBe(b.vx);
    expect(a.vy).toBe(b.vy);
    expect(ra.events.map((e) => e.join(',')).join('|')).toBe(rb.events.map((e) => e.join(',')).join('|'));
  });
});
