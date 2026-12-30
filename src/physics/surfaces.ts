/**
 * Oriented surface chains.
 *
 * A chain is an ordered sequence of primitives ("pieces"): straight lines and
 * circular arcs. Each piece stores its own exact tangent T(s), outward normal
 * N(s) = (T.y, -T.x) and signed normal curvature kappaN:
 *
 *   normal acceleration needed to follow the path = v² * kappaN   (along +N)
 *   kappaN > 0  => path curves toward the playable side (valley, loop interior)
 *   kappaN < 0  => path curves away from the playable side (hill crest, convex)
 *
 * Chains are authored in a compact "turtle" form (see ChainDef): start point,
 * optional heading, then segments that either draw a straight line to a point or
 * turn by an arc of radius r through `sweep` radians (positive = clockwise on
 * screen, i.e. turning toward +y first). This guarantees continuous joins inside
 * a chain and makes the JSON easy to hand-edit.
 */
import { AABB, Vec2, TAU, posMod, outwardNormal, normalize, rotate, clamp } from './math';

export type SegmentDef = { line: [number, number] } | { arc: { r: number; sweep: number } };

export interface ChainArt {
  /** Primary fill colour key for the heavy band underneath the surface. */
  fill?: string;
  /** Thickness (px) of the surface fill band drawn below the chain. */
  thickness?: number;
  /** Decor key stamped along the chain. */
  decor?: string;
}

export interface ChainDef {
  id: string;
  material: string;
  route: string;
  section?: number;
  closed?: boolean;
  /** Initial travel direction; only needed when the first segment is an arc. Defaults to [1,0]. */
  heading?: [number, number];
  start: [number, number];
  segments: SegmentDef[];
  /** Explicit junction targets (chain ids) overriding geometric auto-linking. */
  next?: string[];
  prev?: string[];
  art?: ChainArt;
  tags?: string[];
}

export interface LinePiece {
  kind: 'line';
  length: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  kappaN: number;
}

export interface ArcPiece {
  kind: 'arc';
  length: number;
  cx: number;
  cy: number;
  r: number;
  a0: number;
  sweep: number;
  sign: 1 | -1;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Tangent at the start of the arc. */
  tx0: number;
  ty0: number;
  /** Tangent at the end of the arc. */
  tx1: number;
  ty1: number;
  kappaN: number;
}

export type Piece = LinePiece | ArcPiece;

export interface Chain {
  id: string;
  index: number;
  material: string;
  route: string;
  section: number;
  closed: boolean;
  pieces: Piece[];
  /** Cumulative arc length at the start of each piece; last entry is total length. */
  pieceStarts: number[];
  length: number;
  bbox: AABB;
  /** Junction targets (indices into the chain array), resolved by the loader. */
  next: number[];
  prev: number[];
  art: ChainArt;
  tags: string[];
  /** Runtime translation for moving platforms (applied on top of authored geometry). */
  ox: number;
  oy: number;
  /** Marks chains driven by a moving-platform entity. */
  dynamic: boolean;
  def: ChainDef;
}

export interface SurfaceSample {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  /** Signed normal curvature (1/px): positive curves toward the playable side. */
  kappaN: number;
}

/** Visual height (px) of the terrain fill drawn below a surface, by material. */
const DEFAULT_THICKNESS: Record<string, number> = {
  snow: 46,
  ice: 40,
  rock: 52,
  crystal: 44,
  metal: 22,
};

export function defaultThickness(material: string): number {
  return DEFAULT_THICKNESS[material] ?? 44;
}

/**
 * Compile an authored ChainDef into exact pieces with cumulative arc lengths.
 * Throws on non-finite or degenerate input so invalid level data fails loudly
 * (the level validator reports the same errors earlier and more politely).
 */
export function compileChain(def: ChainDef, index: number): Chain {
  if (!Array.isArray(def.start) || def.start.length !== 2) {
    throw new Error(`chain ${def.id}: start must be [x, y]`);
  }
  let px = def.start[0];
  let py = def.start[1];
  if (!Number.isFinite(px) || !Number.isFinite(py)) throw new Error(`chain ${def.id}: non-finite start`);

  const heading = def.heading ?? [1, 0];
  let dx = heading[0];
  let dy = heading[1];
  const hl = Math.hypot(dx, dy);
  if (hl < 1e-6) throw new Error(`chain ${def.id}: zero heading`);
  dx /= hl;
  dy /= hl;

  const pieces: Piece[] = [];
  const pieceStarts: number[] = [];
  let total = 0;
  let minX = px;
  let maxX = px;
  let minY = py;
  let maxY = py;
  const grow = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (let i = 0; i < def.segments.length; i++) {
    const seg = def.segments[i];
    pieceStarts.push(total);
    if ('line' in seg && seg.line) {
      const [x1, y1] = seg.line;
      if (!Number.isFinite(x1) || !Number.isFinite(y1)) {
        throw new Error(`chain ${def.id}: segment ${i} has non-finite coordinates`);
      }
      const lx = x1 - px;
      const ly = y1 - py;
      const l = Math.hypot(lx, ly);
      if (l < 1e-6) throw new Error(`chain ${def.id}: segment ${i} is zero length`);
      const tx = lx / l;
      const ty = ly / l;
      const n = outwardNormal(tx, ty);
      pieces.push({
        kind: 'line',
        length: l,
        x0: px,
        y0: py,
        x1,
        y1,
        tx,
        ty,
        nx: n.x,
        ny: n.y,
        kappaN: 0,
      });
      total += l;
      grow(px, py);
      grow(x1, y1);
      px = x1;
      py = y1;
      dx = tx;
      dy = ty;
    } else if ('arc' in seg && seg.arc) {
      const { r, sweep } = seg.arc;
      if (!Number.isFinite(r) || !Number.isFinite(sweep) || r <= 0 || Math.abs(sweep) < 1e-6) {
        throw new Error(`chain ${def.id}: segment ${i} has invalid arc parameters`);
      }
      if (Math.abs(sweep) > TAU + 1e-6) throw new Error(`chain ${def.id}: arc sweep exceeds a full turn`);
      const sign: 1 | -1 = sweep > 0 ? 1 : -1;
      // For sweep > 0 the centre lies to the right-hand side of travel (clockwise turn on screen).
      const rx = -dy;
      const ry = dx;
      const cx = px + rx * r * sign;
      const cy = py + ry * r * sign;
      const a0 = Math.atan2(py - cy, px - cx);
      const length = r * Math.abs(sweep);
      const tx0 = -Math.sin(a0) * sign;
      const ty0 = Math.cos(a0) * sign;
      const a1 = a0 + sweep;
      const x1 = cx + Math.cos(a1) * r;
      const y1 = cy + Math.sin(a1) * r;
      const tx1 = -Math.sin(a1) * sign;
      const ty1 = Math.cos(a1) * sign;
      pieces.push({
        kind: 'arc',
        length,
        cx,
        cy,
        r,
        a0,
        sweep,
        sign,
        x0: px,
        y0: py,
        x1,
        y1,
        tx0,
        ty0,
        tx1,
        ty1,
        kappaN: -sign / r,
      });
      // Bounding box: include the arc's cardinal extremes that fall inside the sweep.
      grow(px, py);
      grow(x1, y1);
      for (let k = 0; k < 4; k++) {
        const angle = (k * Math.PI) / 2;
        const t = arcParamOfAngle(a0, sweep, angle);
        if (t !== null && t >= 0 && t <= 1) grow(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
      }
      total += length;
      px = x1;
      py = y1;
      dx = tx1;
      dy = ty1;
    } else {
      throw new Error(`chain ${def.id}: segment ${i} is neither line nor arc`);
    }
  }
  pieceStarts.push(total);
  if (pieces.length === 0) throw new Error(`chain ${def.id}: no segments`);

  const thickness = def.art?.thickness ?? defaultThickness(def.material);
  return {
    id: def.id,
    index,
    material: def.material,
    route: def.route,
    section: def.section ?? 0,
    closed: !!def.closed,
    pieces,
    pieceStarts,
    length: total,
    bbox: { minX, minY, maxX, maxY },
    next: [],
    prev: [],
    art: { ...def.art, thickness },
    tags: def.tags ?? [],
    ox: 0,
    oy: 0,
    dynamic: (def.tags ?? []).includes('dynamic'),
    def,
  };
}

/** Parameter t in [0,1] (fraction along the arc's sweep) at which `angle` lies, or null. */
function arcParamOfAngle(a0: number, sweep: number, angle: number): number | null {
  const sign = sweep > 0 ? 1 : -1;
  const rel = sign > 0 ? posMod(angle - a0, TAU) : posMod(a0 - angle, TAU);
  const abs = Math.abs(sweep);
  if (rel <= abs + 1e-9) return rel / abs;
  return null;
}

/** Wrap s into [0, length) for closed chains; returns {s, wraps} for open ones untouched. */
export function wrapS(chain: Chain, s: number): number {
  if (chain.closed) return posMod(s, chain.length);
  return clamp(s, 0, chain.length);
}

function pieceIndexAt(chain: Chain, s: number): number {
  const starts = chain.pieceStarts;
  // Linear scan from the end is fine: chains have a handful of pieces.
  for (let i = chain.pieces.length - 1; i >= 0; i--) {
    if (s >= starts[i] - 1e-9) return i;
  }
  return 0;
}

/** Sample the chain at arc length s. For closed chains s wraps modulo length. */
export function sampleChain(chain: Chain, sIn: number): SurfaceSample {
  let s = sIn;
  if (chain.closed) s = posMod(s, chain.length);
  else s = clamp(s, 0, chain.length);
  // At the very end of an open chain return the end frame of the last piece.
  if (s >= chain.length - 1e-9) {
    const p = chain.pieces[chain.pieces.length - 1];
    if (p.kind === 'line') {
      return {
        x: p.x1 + chain.ox,
        y: p.y1 + chain.oy,
        tx: p.tx,
        ty: p.ty,
        nx: p.nx,
        ny: p.ny,
        kappaN: 0,
      };
    }
    const n = outwardNormal(p.tx1, p.ty1);
    return {
      x: p.x1 + chain.ox,
      y: p.y1 + chain.oy,
      tx: p.tx1,
      ty: p.ty1,
      nx: n.x,
      ny: n.y,
      kappaN: p.kappaN,
    };
  }
  const i = pieceIndexAt(chain, s);
  const p = chain.pieces[i];
  const local = s - chain.pieceStarts[i];
  if (p.kind === 'line') {
    const t = local / p.length;
    return {
      x: p.x0 + (p.x1 - p.x0) * t + chain.ox,
      y: p.y0 + (p.y1 - p.y0) * t + chain.oy,
      tx: p.tx,
      ty: p.ty,
      nx: p.nx,
      ny: p.ny,
      kappaN: 0,
    };
  }
  const a = p.a0 + p.sign * (local / p.r);
  const tx = -Math.sin(a) * p.sign;
  const ty = Math.cos(a) * p.sign;
  const n = outwardNormal(tx, ty);
  return {
    x: p.cx + Math.cos(a) * p.r + chain.ox,
    y: p.cy + Math.sin(a) * p.r + chain.oy,
    tx,
    ty,
    nx: n.x,
    ny: n.y,
    kappaN: p.kappaN,
  };
}

export interface ClosestOnChain {
  /** Arc-length coordinate of the closest point. */
  s: number;
  qx: number;
  qy: number;
  dist: number;
  /** Unit vector from the surface point toward the query point (falls back to +N when coincident). */
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  /** Surface's own outward normal at s. */
  snx: number;
  sny: number;
  kappaN: number;
}

/** Closest point on a chain piece to (px, py), ignoring the runtime offset. */
function closestOnPiece(p: Piece, px: number, py: number): { s: number; qx: number; qy: number; d2: number } {
  if (p.kind === 'line') {
    const vx = p.x1 - p.x0;
    const vy = p.y1 - p.y0;
    let t = ((px - p.x0) * vx + (py - p.y0) * vy) / (vx * vx + vy * vy);
    t = clamp(t, 0, 1);
    const qx = p.x0 + vx * t;
    const qy = p.y0 + vy * t;
    return { s: p.length * t, qx, qy, d2: (px - qx) ** 2 + (py - qy) ** 2 };
  }
  const rx = px - p.cx;
  const ry = py - p.cy;
  const d = Math.hypot(rx, ry);
  const full = Math.abs(p.sweep) >= TAU - 1e-6;
  let t: number; // fraction along the sweep in [0,1]
  if (d < 1e-9) {
    t = 0;
  } else {
    const angle = Math.atan2(ry, rx);
    const rel = p.sign > 0 ? posMod(angle - p.a0, TAU) : posMod(p.a0 - angle, TAU);
    const abs = Math.abs(p.sweep);
    if (full || rel <= abs) t = clamp(rel / abs, 0, 1);
    else {
      // Outside the sweep: nearest endpoint.
      t = rel < abs ? 0 : 1;
    }
  }
  const a = p.a0 + p.sweep * t;
  const qx = p.cx + Math.cos(a) * p.r;
  const qy = p.cy + Math.sin(a) * p.r;
  return { s: p.length * t, qx, qy, d2: (px - qx) ** 2 + (py - qy) ** 2 };
}

/** Closest point on the chain (with runtime offset) to a world point. */
export function closestOnChain(chain: Chain, pxIn: number, pyIn: number): ClosestOnChain {
  const px = pxIn - chain.ox;
  const py = pyIn - chain.oy;
  let best: { s: number; qx: number; qy: number; d2: number; piece: number } | null = null;
  for (let i = 0; i < chain.pieces.length; i++) {
    const c = closestOnPiece(chain.pieces[i], px, py);
    if (!best || c.d2 < best.d2) best = { ...c, piece: i };
  }
  const b = best!;
  const s = clamp(chain.pieceStarts[b.piece] + b.s, 0, chain.length);
  const smp = sampleChain(chain, s);
  const qx = b.qx + chain.ox;
  const qy = b.qy + chain.oy;
  const d = Math.sqrt(b.d2);
  let nx: number;
  let ny: number;
  if (d < 1e-6) {
    nx = smp.nx;
    ny = smp.ny;
  } else {
    nx = (pxIn - qx) / d;
    ny = (pyIn - qy) / d;
  }
  return { s, qx, qy, dist: d, nx, ny, tx: smp.tx, ty: smp.ty, snx: smp.nx, sny: smp.ny, kappaN: smp.kappaN };
}

/** Point + unit tangent at the start of a chain (s = 0). */
export function chainStart(chain: Chain): { x: number; y: number; tx: number; ty: number } {
  const s = sampleChain(chain, 0);
  return { x: s.x, y: s.y, tx: s.tx, ty: s.ty };
}

/** Point + unit tangent at the end of a chain (s = length). */
export function chainEnd(chain: Chain): { x: number; y: number; tx: number; ty: number } {
  return sampleChain(chain, chain.length);
}

/** Build a world-space polyline approximation of a chain for rendering. */
export function sampleChainPoints(chain: Chain, step = 8): Vec2[] {
  const pts: Vec2[] = [];
  const n = Math.max(1, Math.ceil(chain.length / step));
  for (let i = 0; i <= n; i++) {
    const s = (chain.length * i) / n;
    const p = sampleChain(chain, s);
    pts.push({ x: p.x, y: p.y });
  }
  return pts;
}

/** Helper: unit vector rotated by `angle` (used by tests and the controller). */
export function rotateVec(x: number, y: number, angle: number): Vec2 {
  const v = rotate({ x, y }, angle);
  return normalize(v);
}
