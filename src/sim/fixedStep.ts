/**
 * Fixed-timestep accumulator. Rendering frames (30/60/120 Hz or irregular) are
 * converted into a whole number of 60 Hz simulation steps, with bounded catch-up
 * and backlog discard so a suspended tab can never spiral. `alpha` is the
 * interpolation factor between the previous and current simulation snapshots.
 */
import { FIXED_DT, MAX_BACKLOG, MAX_STEPS_PER_FRAME } from '../config/physics';

export class FixedStepper {
  private acc = 0;

  constructor(
    public readonly dt: number = FIXED_DT,
    public readonly maxSteps: number = MAX_STEPS_PER_FRAME,
    public readonly maxBacklog: number = MAX_BACKLOG,
  ) {}

  /** Feed a rendered frame duration (seconds). Returns how many fixed steps to run. */
  advance(frameDt: number): number {
    if (!(frameDt > 0) || !Number.isFinite(frameDt)) return 0;
    this.acc += frameDt;
    if (this.acc > this.maxBacklog) this.acc = this.maxBacklog; // discard pathological backlog
    let steps = Math.floor((this.acc + 1e-9) / this.dt);
    const capped = steps > this.maxSteps;
    if (capped) steps = this.maxSteps;
    this.acc -= steps * this.dt;
    if (capped && this.acc > this.dt) this.acc = 0; // never let the debt accumulate
    if (this.acc < 0) this.acc = 0;
    return steps;
  }

  /** Discard any pending time (used on pause / resume / scene change). */
  reset(): void {
    this.acc = 0;
  }

  /** Interpolation factor 0..1 between the last two fixed states. */
  get alpha(): number {
    return this.acc / this.dt;
  }
}
