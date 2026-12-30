/**
 * Reusable terrain shape builders. They emit `SegmentDef` lists in the turtle
 * format used by `src/physics/surfaces.ts`:
 *   - `{ line: [x, y] }` is an absolute end point (chain-local coordinates);
 *   - `{ arc: { r, sweep } }` starts at the turtle position/heading; the heading
 *     rotates by `sweep` radians (positive = clockwise on screen, i.e. a convex
 *     hill crest; negative = concave valley / bowl / loop interior).
 * Shared by the level generator, the physics lab fixture and unit tests so that
 * tested shapes are the shapes that ship.
 */
import type { SegmentDef } from '../physics/surfaces';

/** Minimal turtle used only to compute shape end points. */
class Turtle {
  x: number;
  y: number;
  /** Heading angle in radians (screen coordinates, y down). */
  a: number;

  constructor(x: number, y: number, a: number) {
    this.x = x;
    this.y = y;
    this.a = a;
  }

  /** Advance an arc of radius r and signed sweep; returns the sweep's arc length. */
  arc(r: number, sweep: number): number {
    const tx = Math.cos(this.a);
    const ty = Math.sin(this.a);
    const sgn = sweep >= 0 ? 1 : -1;
    // Curvature centre sits on the right normal for positive sweep, left for negative.
    const cx = this.x + sgn * r * -ty;
    const cy = this.y + sgn * r * tx;
    const phi0 = Math.atan2(-sgn * tx, sgn * ty); // angle of (pos - centre)
    const phi1 = phi0 + sweep;
    this.x = cx + r * Math.cos(phi1);
    this.y = cy + r * Math.sin(phi1);
    this.a += sweep;
    return Math.abs(sweep) * r;
  }

  /** Advance to an absolute point with a straight line; returns its length. */
  lineTo(x: number, y: number): number {
    const dx = x - this.x;
    const dy = y - this.y;
    const l = Math.hypot(dx, dy);
    if (l > 1e-9) this.a = Math.atan2(dy, dx);
    this.x = x;
    this.y = y;
    return l;
  }
}

export interface HalfpipeOptions {
  /** Radius of the convex fillets joining the decks to the banks (px). */
  lipRadius?: number;
  /** Radius of the concave bottom arc (px). */
  bowlRadius?: number;
  /** Length of the straight 45° banks on each side (px). */
  bankLength?: number;
  /** Bank angle from horizontal in radians (default 45°). */
  bankAngle?: number;
}

export interface ShapeResult {
  segments: SegmentDef[];
  /** Horizontal extent of the shape from its start point. */
  width: number;
  /** Vertical drop from deck level to the lowest point. */
  depth: number;
  /** Arc length of the whole shape. */
  length: number;
}

/**
 * Halfpipe profile (starting at (0, 0) heading +x):
 *   deck (y = 0)
 *   -> convex fillet (+θ, radius lipRadius)       entry lip
 *   -> straight bank descending at θ             (bankLength)
 *   -> concave bowl arc (-2θ, radius bowlRadius) lowest point at the middle
 *   -> straight bank rising at -θ                (bankLength)
 *   -> convex fillet (+θ, radius lipRadius)       exit lip -> exits at y = 0 heading +x
 *
 * The entry lip is convex, so adhesion limits the attached entry speed to about
 * sqrt(lipRadius * (g * cos θ + ADHESION_TOLERANCE)) (~353 px/s for the defaults).
 * Faster players launch off the lip; moderate speeds roll in, gain speed on the
 * ice bowl and pop out the other side.
 */
export function halfpipeSegments(opts: HalfpipeOptions = {}): ShapeResult {
  const lipRadius = opts.lipRadius ?? 160;
  const bowlRadius = opts.bowlRadius ?? 90;
  const bankLength = opts.bankLength ?? 110;
  const theta = opts.bankAngle ?? Math.PI / 4;

  const t = new Turtle(0, 0, 0);
  const segments: SegmentDef[] = [];
  let length = 0;

  length += t.arc(lipRadius, theta);
  segments.push({ arc: { r: lipRadius, sweep: theta } });

  // Straight bank: descend at heading theta.
  length += t.lineTo(t.x + Math.cos(t.a) * bankLength, t.y + Math.sin(t.a) * bankLength);
  segments.push({ line: [t.x, t.y] });
  const bankBottom = t.y;

  length += t.arc(bowlRadius, -2 * theta);
  segments.push({ arc: { r: bowlRadius, sweep: -2 * theta } });

  length += t.lineTo(t.x + Math.cos(t.a) * bankLength, t.y + Math.sin(t.a) * bankLength);
  segments.push({ line: [t.x, t.y] });

  length += t.arc(lipRadius, theta);
  segments.push({ arc: { r: lipRadius, sweep: theta } });

  // Deepest point: middle of the bowl arc, half a bowl-arc drop below the bank foot.
  const depth = bankBottom + bowlRadius * (1 - Math.cos(theta));
  return { segments, width: t.x, depth, length };
}

export interface LoopOptions {
  /** Centre of the loop circle. */
  cx: number;
  /** Centre y of the loop circle. */
  cy: number;
  r: number;
}

/**
 * A full closed loop, entered at its lowest point heading +x (bottom of the loop
 * at (cx, cy + r)). The loop interior is a concave arc with sweep -2π.
 */
export function loopSegments(opts: LoopOptions): SegmentDef[] {
  return [{ arc: { r: opts.r, sweep: -Math.PI * 2 } }];
}
