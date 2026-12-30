/**
 * Level authoring helpers used by the generated levels (scripts/build-levels.ts)
 * and by the lab. Geometry is drawn with a "pen" (turtle) that walks along the
 * surface: `lineTo`, `lineLen` and `arc`. The playable side is the left normal
 * of travel, so a pen heading +x draws a floor with the walkable side facing up.
 *
 * The JSON emitted by the builder is the editable source of truth for the game;
 * this module only makes hand-tuning the numbers less error-prone.
 */
import type { SegmentDef, ChainDef, ChainArt, Chain } from '../physics/surfaces';
import { compileChain, sampleChain, closestOnChain } from '../physics/surfaces';
import type { SolidDef } from '../physics/collision';

const TAU = Math.PI * 2;

/** Mutable turtle state. Heading `a` is radians in screen space (y is down). */
export class Pen {
  constructor(
    public x = 0,
    public y = 0,
    public a = 0,
  ) {}

  clone(): Pen {
    return new Pen(this.x, this.y, this.a);
  }

  /** Move the pen to a new position/heading. */
  place(x: number, y: number, a = 0): this {
    this.x = x;
    this.y = y;
    this.a = a;
    return this;
  }

  get tx(): number {
    return Math.cos(this.a);
  }
  get ty(): number {
    return Math.sin(this.a);
  }

  heading(): [number, number] {
    return [Math.round(Math.cos(this.a) * 1e6) / 1e6, Math.round(Math.sin(this.a) * 1e6) / 1e6];
  }

  /** Straight line to an absolute point (chain-local = world coordinates). */
  lineTo(x: number, y: number): SegmentDef {
    const dx = x - this.x;
    const dy = y - this.y;
    if (Math.hypot(dx, dy) > 1e-9) this.a = Math.atan2(dy, dx);
    this.x = x;
    this.y = y;
    return { line: [r3(x), r3(y)] };
  }

  /** Straight line of `len` px along the current heading. */
  lineLen(len: number): SegmentDef {
    return this.lineTo(this.x + Math.cos(this.a) * len, this.y + Math.sin(this.a) * len);
  }

  /** Horizontal line to an absolute x (keeps y; heading becomes 0 or PI). */
  flatTo(x: number): SegmentDef {
    return this.lineTo(x, this.y);
  }

  /**
   * Circular arc of radius r and signed sweep (radians). Positive sweep turns
   * clockwise on screen (convex crest when travelling +x); negative sweep turns
   * counter-clockwise (concave bowl / ramp-up / the inside of a loop).
   */
  arc(r: number, sweep: number): SegmentDef {
    const tx = Math.cos(this.a);
    const ty = Math.sin(this.a);
    const sgn = sweep >= 0 ? 1 : -1;
    const cx = this.x + sgn * r * -ty;
    const cy = this.y + sgn * r * tx;
    const phi0 = Math.atan2(-sgn * tx, sgn * ty);
    const phi1 = phi0 + sweep;
    this.x = cx + r * Math.cos(phi1);
    this.y = cy + r * Math.sin(phi1);
    this.a += sweep;
    return { arc: { r, sweep } };
  }

  /** Arc that ends at a given absolute heading (shortest signed sweep). */
  arcToHeading(r: number, targetA: number): SegmentDef {
    let d = targetA - this.a;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    return this.arc(r, d);
  }

  /** Quarter-circle style helper: end the arc with heading `deg` degrees. */
  arcToDeg(r: number, deg: number): SegmentDef {
    return this.arcToHeading(r, (deg * Math.PI) / 180);
  }
}

function r3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Append a segment list that was drawn with a pen starting at (0, 0, heading 0)
 * (for example `halfpipeSegments()`) at the pen's current position and heading.
 * Line endpoints are rotated/translated into world space; arc sweeps are
 * rotation-invariant. Mutates `pen` and returns the world-space segments.
 */
export function replay(pen: Pen, segs: readonly SegmentDef[]): SegmentDef[] {
  const ox = pen.x;
  const oy = pen.y;
  const c = Math.cos(pen.a);
  const s = Math.sin(pen.a);
  const out: SegmentDef[] = [];
  for (const seg of segs) {
    if ('line' in seg) {
      const [lx, ly] = seg.line;
      out.push(pen.lineTo(ox + lx * c - ly * s, oy + lx * s + ly * c));
    } else {
      out.push(pen.arc(seg.arc.r, seg.arc.sweep));
    }
  }
  return out;
}

export interface ChainSpec {
  material: string;
  route: string;
  section?: number;
  art?: ChainArt;
  tags?: string[];
  closed?: boolean;
  next?: string[];
  prev?: string[];
  heading?: [number, number];
  start?: [number, number];
}

export interface SamplePoint {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  s: number;
}

/** Geometry accumulator: chains, solids and lookup helpers on compiled chains. */
export class LevelDraft {
  chains: ChainDef[] = [];
  solids: SolidDef[] = [];
  private compiledCache: Map<string, Chain> | null = null;

  /** Snapshot the pen, run `draw`, and record the resulting chain. */
  chain(pen: Pen, id: string, spec: ChainSpec, draw: (p: Pen) => SegmentDef[]): ChainDef {
    const start: [number, number] = spec.start ?? [r3(pen.x), r3(pen.y)];
    const heading = spec.heading ?? pen.heading();
    const segments = draw(pen);
    const def: ChainDef = {
      id,
      material: spec.material,
      route: spec.route,
      start,
      heading,
      segments,
    };
    if (spec.section !== undefined) def.section = spec.section;
    if (spec.closed) def.closed = true;
    if (spec.next) def.next = spec.next;
    if (spec.prev) def.prev = spec.prev;
    if (spec.art) def.art = spec.art;
    if (spec.tags) def.tags = spec.tags;
    this.chains.push(def);
    this.compiledCache = null;
    return def;
  }

  /** Axis-aligned convex box solid. */
  box(
    id: string,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    material = 'rock',
    tags?: string[],
  ): SolidDef {
    const solid: SolidDef = {
      id,
      points: [
        [r3(x0), r3(y0)],
        [r3(x1), r3(y0)],
        [r3(x1), r3(y1)],
        [r3(x0), r3(y1)],
      ],
      material,
    };
    if (tags) solid.tags = tags;
    this.solids.push(solid);
    return solid;
  }

  /** Arbitrary convex polygon solid. */
  poly(id: string, points: [number, number][], material = 'rock', tags?: string[]): SolidDef {
    const solid: SolidDef = {
      id,
      points: points.map(([x, y]) => [r3(x), r3(y)] as [number, number]),
      material,
    };
    if (tags) solid.tags = tags;
    this.solids.push(solid);
    return solid;
  }

  compiled(): Map<string, Chain> {
    if (!this.compiledCache) {
      const map = new Map<string, Chain>();
      this.chains.forEach((def, i) => map.set(def.id, compileChain(def, i)));
      this.compiledCache = map;
    }
    return this.compiledCache;
  }

  /** Sample a chain at arc-length s, lifted `lift` px along the playable normal. */
  at(chainId: string, s: number, lift = 0): SamplePoint {
    const c = this.compiled().get(chainId);
    if (!c) throw new Error(`unknown chain ${chainId}`);
    const ss = Math.max(0, Math.min(c.length, c.closed ? ((s % c.length) + c.length) % c.length : s));
    const f = sampleChain(c, ss);
    return { x: f.x + f.nx * lift, y: f.y + f.ny * lift, tx: f.tx, ty: f.ty, nx: f.nx, ny: f.ny, s: ss };
  }

  /** Sample a chain at a fraction (0..1) of its arc length. */
  atFrac(chainId: string, frac: number, lift = 0): SamplePoint {
    const c = this.compiled().get(chainId);
    if (!c) throw new Error(`unknown chain ${chainId}`);
    return this.at(chainId, Math.max(0, Math.min(1, frac)) * c.length, lift);
  }

  /** Nearest arc-length position on a chain to a world x coordinate. */
  atX(chainId: string, x: number, lift = 0): SamplePoint {
    const c = this.compiled().get(chainId);
    if (!c) throw new Error(`unknown chain ${chainId}`);
    let bestS = 0;
    let bestD = Infinity;
    const n = 96;
    for (let i = 0; i <= n; i++) {
      const s = (i / n) * c.length;
      const f = sampleChain(c, s);
      const d = Math.abs(f.x - x);
      if (d < bestD) {
        bestD = d;
        bestS = s;
      }
    }
    // Refine with a local golden-section style scan.
    let step = c.length / n;
    for (let k = 0; k < 14; k++) {
      step *= 0.5;
      for (const cand of [bestS - step, bestS + step]) {
        const s = Math.max(0, Math.min(c.length, cand));
        const d = Math.abs(sampleChain(c, s).x - x);
        if (d < bestD) {
          bestD = d;
          bestS = s;
        }
      }
    }
    return this.at(chainId, bestS, lift);
  }

  /** World point on a chain nearest to (x, y). */
  near(chainId: string, x: number, y: number, lift = 0): SamplePoint {
    const c = this.compiled().get(chainId);
    if (!c) throw new Error(`unknown chain ${chainId}`);
    const cl = closestOnChain(c, x, y);
    return this.at(chainId, cl.s, lift);
  }
}

/** Round to 2 decimals for compact, stable JSON. */
export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Round to 3 decimals. */
export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
