/**
 * Collision primitives: convex solid polygons vs. the player's circle, and
 * helpers for querying nearby surface chains through the spatial index.
 */
import { AABB, Vec2, expandAABB } from './math';
import { Chain, closestOnChain } from './surfaces';
import { SpatialIndex } from './spatialIndex';

/** A convex solid obstacle (walls, machinery blocks, platform bodies). */
export interface SolidDef {
  id: string;
  points: [number, number][];
  material?: string;
  tags?: string[];
}

export interface Solid {
  id: string;
  index: number;
  /** Vertices in consistent order; edges are (v[i], v[i+1]). */
  verts: Vec2[];
  /** Outward unit normal of each edge (same index as its start vertex). */
  normals: Vec2[];
  bbox: AABB;
  material: string;
  tags: string[];
  /** Runtime translation for moving machinery. */
  ox: number;
  oy: number;
}

export function compileSolid(def: SolidDef, index: number): Solid {
  const pts = def.points;
  if (pts.length < 3) throw new Error(`solid ${def.id}: needs at least 3 points`);
  // Signed area to determine winding; we normalise so that outward normals are well-defined.
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    area += x0 * y1 - x1 * y0;
  }
  const order = area > 0 ? pts.map((_, i) => i) : pts.map((_, i) => pts.length - 1 - i);
  const verts: Vec2[] = order.map((i) => ({ x: pts[i][0], y: pts[i][1] }));
  for (const v of verts) {
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) throw new Error(`solid ${def.id}: non-finite vertex`);
  }
  const normals: Vec2[] = [];
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const l = Math.hypot(ex, ey) || 1;
    // For positive signed area (in y-down space this is clockwise on screen), outward normal is (ey, -ex)/l.
    normals.push({ x: ey / l, y: -ex / l });
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const v of verts) {
    minX = Math.min(minX, v.x);
    minY = Math.min(minY, v.y);
    maxX = Math.max(maxX, v.x);
    maxY = Math.max(maxY, v.y);
  }
  return {
    id: def.id,
    index,
    verts,
    normals,
    bbox: { minX, minY, maxX, maxY },
    material: def.material ?? 'rock',
    tags: def.tags ?? [],
    ox: 0,
    oy: 0,
  };
}

export interface SolidContact {
  /** Unit normal pointing from the solid outward (toward the circle centre). */
  nx: number;
  ny: number;
  /** Penetration depth (> 0 when overlapping). */
  depth: number;
}

/**
 * Circle vs convex polygon. Returns the contact when the circle overlaps the
 * solid, otherwise null. Handles the centre-inside-polygon case via the
 * shallowest edge.
 */
export function circleVsSolid(solid: Solid, cx: number, cy: number, radius: number): SolidContact | null {
  const px = cx - solid.ox;
  const py = cy - solid.oy;
  const { verts, normals } = solid;

  // Find the edge with maximum signed distance (closest to escape / deepest inside).
  let maxSep = -Infinity;
  let maxIdx = 0;
  let inside = true;
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    const n = normals[i];
    const sep = (px - v.x) * n.x + (py - v.y) * n.y;
    if (sep > maxSep) {
      maxSep = sep;
      maxIdx = i;
    }
    if (sep > 0) inside = false;
  }
  if (inside) {
    // Centre is inside: push out through the nearest edge.
    return { nx: normals[maxIdx].x, ny: normals[maxIdx].y, depth: -maxSep + radius };
  }
  if (maxSep >= radius) return null;

  // Centre is outside: closest point on the boundary.
  let bestD2 = Infinity;
  let bestNx = 0;
  let bestNy = 0;
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const l2 = ex * ex + ey * ey || 1;
    let t = ((px - a.x) * ex + (py - a.y) * ey) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = a.x + ex * t;
    const qy = a.y + ey * t;
    const dx = px - qx;
    const dy = py - qy;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestNx = dx;
      bestNy = dy;
    }
  }
  const d = Math.sqrt(bestD2);
  if (d >= radius) return null;
  if (d < 1e-6) {
    return { nx: normals[maxIdx].x, ny: normals[maxIdx].y, depth: radius };
  }
  return { nx: bestNx / d, ny: bestNy / d, depth: radius - d };
}

/** Result of a chain-contact query for a circle. */
export interface ChainContact {
  chainIndex: number;
  s: number;
  qx: number;
  qy: number;
  /** Unit normal from the surface point toward the circle centre. */
  nx: number;
  ny: number;
  /** Distance from circle centre to the surface. */
  dist: number;
  /** Surface outward normal at s. */
  snx: number;
  sny: number;
  tx: number;
  ty: number;
  kappaN: number;
}

/** Static broadphase data for the world geometry. */
export interface GeometryIndex {
  chains: Chain[];
  solids: Solid[];
  chainIndex: SpatialIndex;
  solidIndex: SpatialIndex;
  /** Chains that move at runtime and are therefore always tested. */
  dynamicChains: number[];
  dynamicSolids: number[];
  /** Chains temporarily removed from collision (collapsing ice while broken). */
  disabled: Set<number>;
}

/**
 * Query chains potentially within `margin` of a circle at (x, y).
 * `out` is a caller-owned scratch array reused to avoid per-frame allocation.
 */
export function queryNearbyChains(
  geo: GeometryIndex,
  x: number,
  y: number,
  margin: number,
  out: number[],
): number[] {
  const box = expandAABB({ minX: x, maxX: x, minY: y, maxY: y }, margin);
  geo.chainIndex.query(box, out);
  for (const d of geo.dynamicChains) {
    if (!out.includes(d)) out.push(d);
  }
  return out;
}

export function queryNearbySolids(
  geo: GeometryIndex,
  x: number,
  y: number,
  margin: number,
  out: number[],
): number[] {
  const box = expandAABB({ minX: x, maxX: x, minY: y, maxY: y }, margin);
  geo.solidIndex.query(box, out);
  for (const d of geo.dynamicSolids) {
    if (!out.includes(d)) out.push(d);
  }
  return out;
}

/**
 * Find the deepest chain contact for a circle of radius `radius` centred at
 * (x, y). Returns null if no chain is within `radius + skin` on the playable
 * side. Only the playable side (dot(centre - q, surfaceNormal) > -skin) counts,
 * so the back of a surface never grabs the player.
 */
export function findChainContact(
  geo: GeometryIndex,
  x: number,
  y: number,
  radius: number,
  skin: number,
  scratch: number[],
  accept?: (chain: Chain) => boolean,
): ChainContact | null {
  const ids = queryNearbyChains(geo, x, y, radius + skin + 2, scratch);
  let best: ChainContact | null = null;
  for (const id of ids) {
    const chain = geo.chains[id];
    if (geo.disabled.has(id)) continue;
    if (accept && !accept(chain)) continue;
    const c = closestOnChain(chain, x, y);
    if (c.dist > radius + skin) continue;
    // Reject contacts from the back side of the surface.
    const side = (x - c.qx) * c.snx + (y - c.qy) * c.sny;
    if (side < -Math.max(skin, 1)) continue;
    if (!best || c.dist < best.dist) {
      best = {
        chainIndex: id,
        s: c.s,
        qx: c.qx,
        qy: c.qy,
        nx: c.nx,
        ny: c.ny,
        dist: c.dist,
        snx: c.snx,
        sny: c.sny,
        tx: c.tx,
        ty: c.ty,
        kappaN: c.kappaN,
      };
    }
  }
  return best;
}
