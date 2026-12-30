/**
 * TerrainRenderer — draws the curved terrain (chains), solid rock/metal blocks and
 * water from the same data the physics solver uses, so what you see is exactly what
 * you collide with.
 *
 * The world is drawn through Phaser.GameObjects.Graphics in 640-unit chunks that are
 * built lazily as the camera approaches and destroyed once far behind.
 */
import Phaser from 'phaser';
import type { BuiltLevel } from '../levels/loader';
import type { Chain } from '../physics/surfaces';
import { sampleChain } from '../physics/surfaces';
import { ZONE_HINT } from '../rendering/palette';

const CHUNK = 640;

interface MatColors {
  top: number;
  body: number;
  deep: number;
  edge: number;
}

export const MATERIAL_COLORS: Record<string, MatColors> = {
  snow: { top: 0xf3fafc, body: 0x9cc3dc, deep: 0x5d86a8, edge: 0xffffff },
  ice: { top: 0xb8e7f5, body: 0x5fb6dd, deep: 0x2e6f9c, edge: 0xffffff },
  rock: { top: 0x5d8fab, body: 0x3f6e8a, deep: 0x2b4e68, edge: 0x86b6cc },
  crystal: { top: 0x8fe9de, body: 0x46b8b8, deep: 0x2a6f84, edge: 0xd6fff9 },
  metal: { top: 0x9fb4c4, body: 0x5f7789, deep: 0x3a4c5b, edge: 0xd6e4ee },
};

function shade(color: number, factor: number): number {
  const r = (color >> 16) & 255;
  const g = (color >> 8) & 255;
  const b = color & 255;
  const f = (c: number): number => Math.max(0, Math.min(255, Math.round(c * factor)));
  return (f(r) << 16) | (f(g) << 8) | f(b);
}

function thicknessFor(chain: Chain): number {
  if (chain.tags.includes('thin') || chain.tags.includes('platform')) return 13;
  if (chain.tags.includes('loop')) return 15;
  if (chain.material === 'metal') return 18;
  if (chain.material === 'ice') return 34;
  return 46;
}

/** Sample a chain into a polyline (world coordinates). Closed chains repeat the first point. */
export function chainPolyline(chain: Chain, step = 10): { x: number; y: number }[] {
  const n = Math.max(2, Math.ceil(chain.length / step));
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const s = (chain.length * i) / n;
    const p = sampleChain(chain, s);
    pts.push({ x: p.x, y: p.y });
  }
  return pts;
}

function ribbon(
  top: { x: number; y: number }[],
  depth: number,
  closed: boolean,
): Phaser.Types.Math.Vector2Like[] {
  // Offset each point along the chain normal (towards the non-playable side).
  const n = top.length;
  const out: Phaser.Types.Math.Vector2Like[] = [];
  for (let i = 0; i < n; i++) {
    const a = top[Math.max(0, i - 1)];
    const b = top[Math.min(n - 1, i + 1)];
    let tx = b.x - a.x;
    let ty = b.y - a.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    // playable normal N = (T.y, -T.x); the body goes to -N = (-T.y, T.x)
    out.push({ x: top[i].x - ty * depth, y: top[i].y + tx * depth });
  }
  void closed;
  return out;
}

export class TerrainRenderer {
  private chunks = new Map<number, Phaser.GameObjects.Graphics>();
  private dirty = true;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly built: BuiltLevel,
    private readonly zoneAt: (x: number) => 'coast' | 'cavern' | 'sunset' | 'lab',
  ) {}

  /** Mark all chunks for redraw (after collapses change). */
  invalidate(): void {
    this.dirty = true;
  }

  destroy(): void {
    for (const [, g] of this.chunks) g.destroy();
    this.chunks.clear();
  }

  /** Build visible chunks, drop distant ones. */
  sync(camLeft: number, camRight: number): void {
    const first = Math.floor((camLeft - CHUNK) / CHUNK);
    const last = Math.floor((camRight + CHUNK) / CHUNK);
    for (let c = first; c <= last; c++) {
      const existing = this.chunks.get(c);
      if (existing && !this.dirty) continue;
      if (existing) existing.clear();
      const g = existing ?? this.makeChunk(c);
      this.drawChunk(g, c);
    }
    if (this.dirty) this.dirty = false;
    for (const [c, g] of this.chunks) {
      if (c < first - 1 || c > last + 1) {
        g.destroy();
        this.chunks.delete(c);
      }
    }
  }

  private makeChunk(c: number): Phaser.GameObjects.Graphics {
    const g = this.scene.add.graphics();
    g.setDepth(-5);
    g.name = `terrain-chunk-${c}`;
    this.chunks.set(c, g);
    return g;
  }

  private zoneFactor(x: number): number {
    const z = this.zoneAt(x);
    if (z === 'cavern') return 0.82;
    if (z === 'sunset') return 0.96;
    if (z === 'lab') return 0.9;
    return 1;
  }

  private drawChunk(g: Phaser.GameObjects.Graphics, chunkIndex: number): void {
    const x0 = chunkIndex * CHUNK;
    const x1 = x0 + CHUNK;
    const geo = this.built.geo;

    // Static solids (rock pillars, walls, machinery bases)
    for (const solid of geo.solids) {
      if (solid.tags.includes('dynamic')) continue;
      if (solid.bbox.maxX < x0 || solid.bbox.minX > x1) continue;
      const pts = solid.verts.map((v) => ({ x: v.x, y: v.y })) as unknown as Phaser.Math.Vector2[];
      const isMetal = solid.material === 'metal';
      const f = this.zoneFactor((solid.bbox.minX + solid.bbox.maxX) / 2);
      g.fillStyle(shade(isMetal ? 0x4a5d6d : 0x2c4d68, f), 1);
      g.fillPoints(pts, true);
      // top-facing edges get a lighter cap band
      g.lineStyle(3, shade(isMetal ? 0x9fb4c4 : 0x5d8fab, f), 1);
      g.beginPath();
      for (let i = 0; i < solid.verts.length; i++) {
        const a = solid.verts[i];
        const b = solid.verts[(i + 1) % solid.verts.length];
        if (solid.normals[i] && solid.normals[i].y < -0.5) {
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
        }
      }
      g.strokePath();
    }

    // Chains
    for (const chain of geo.chains) {
      if (geo.disabled.has(chain.index)) continue;
      if (chain.bbox.maxX < x0 - 40 || chain.bbox.minX > x1 + 40) continue;
      this.drawChain(g, chain);
    }
  }

  private drawChain(g: Phaser.GameObjects.Graphics, chain: Chain): void {
    const mat = MATERIAL_COLORS[chain.material] ?? MATERIAL_COLORS.snow;
    const f = this.zoneFactor((chain.bbox.minX + chain.bbox.maxX) / 2);
    const top = chainPolyline(chain, chain.closed ? 7 : 9);
    const thick = thicknessFor(chain);

    // body ribbon
    const bodyPts = ribbon(top, thick, chain.closed);
    const bodyPoly = chain.closed ? [...top, ...[...bodyPts].reverse()] : [...top, ...[...bodyPts].reverse()];
    g.fillStyle(shade(mat.deep, f), 1);
    g.fillPoints(bodyPoly as unknown as Phaser.Math.Vector2[], true);

    // inner (upper) band: top colour over the first 6px
    const bandPts = ribbon(top, Math.min(6, thick - 2), chain.closed);
    g.fillStyle(shade(mat.body, f), 1);
    g.fillPoints([...top, ...[...bandPts].reverse()] as unknown as Phaser.Math.Vector2[], true);

    // bright surface cap 2.5px
    const capPts = ribbon(top, 2.5, chain.closed);
    g.fillStyle(shade(mat.top, f), 1);
    g.fillPoints([...top, ...[...capPts].reverse()] as unknown as Phaser.Math.Vector2[], true);

    // edge highlight
    g.lineStyle(1, shade(mat.edge, f), 0.85);
    g.strokePoints(top as unknown as Phaser.Math.Vector2[], chain.closed);
  }

  /** Total thickness used for a chain (exported for tests). */
  static thickness(chain: Chain): number {
    return thicknessFor(chain);
  }
}

/** Draws translucent water bodies for the visible slice of the world. */
export function drawWater(
  g: Phaser.GameObjects.Graphics,
  built: BuiltLevel,
  time: number,
  camLeft: number,
  camRight: number,
  zoneAt: (x: number) => string,
): void {
  g.clear();
  for (const w of built.waters) {
    if (w.x + w.w < camLeft - 20 || w.x > camRight + 20) continue;
    const z = zoneAt(w.x + w.w / 2);
    const tint = ZONE_HINT[z] ?? ZONE_HINT.coast;
    g.fillStyle(tint.waterDeep, 0.5);
    g.fillRect(w.x, w.y, w.w, w.h);
    g.fillStyle(tint.waterMid, 0.28);
    g.fillRect(w.x, w.y, w.w, Math.min(w.h, 46));
    // animated surface band
    g.fillStyle(tint.waterHi, 0.85);
    const step = 22;
    for (let x = w.x; x < w.x + w.w; x += step) {
      const off = Math.sin((x + time * 46) * 0.07) * 1.6;
      const len = Math.min(step - 5, w.x + w.w - x);
      g.fillRect(x + 2, w.y + off, len, 1.6);
    }
    // rising bubbles
    g.fillStyle(0xffffff, 0.35);
    for (let i = 0; i < 6; i++) {
      const bx = w.x + ((i * 97 + 31) % Math.max(1, w.w));
      const period = 2600 + i * 340;
      const t = ((time * 1000 + i * 517) % period) / period;
      const by = w.y + w.h - t * (w.h - 8);
      g.fillRect(bx, by, 1.6, 1.6);
    }
  }
}
