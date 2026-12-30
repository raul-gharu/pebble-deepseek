/**
 * Uniform-grid broadphase. Geometry (surface chains, solid polygons) is bucketed
 * into square cells by bounding box; queries return candidate ids near an AABB.
 * Kept tiny and allocation-light: `query()` fills a caller-owned array.
 */
import { AABB } from './math';

export class SpatialIndex {
  private readonly cells = new Map<number, number[]>();
  private readonly stamp: number[] = [];
  private queryStamp = 0;

  constructor(
    private readonly cellSize = 256,
    private readonly originX = -2048,
    private readonly originY = -2048,
  ) {}

  private key(cx: number, cy: number): number {
    // Grid coordinates are small offsets; pack into one integer key.
    return (cx + 4096) * 8192 + (cy + 4096);
  }

  insert(id: number, box: AABB): void {
    const cs = this.cellSize;
    const cx0 = Math.floor((box.minX - this.originX) / cs);
    const cx1 = Math.floor((box.maxX - this.originX) / cs);
    const cy0 = Math.floor((box.minY - this.originY) / cs);
    const cy1 = Math.floor((box.maxY - this.originY) / cs);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const k = this.key(cx, cy);
        let list = this.cells.get(k);
        if (!list) {
          list = [];
          this.cells.set(k, list);
        }
        if (!list.includes(id)) list.push(id);
      }
    }
    if (this.stamp.length <= id) this.stamp.length = id + 1;
  }

  /** Append ids whose cells intersect `box` into `out` (deduplicated per call). */
  query(box: AABB, out: number[]): number[] {
    out.length = 0;
    const cs = this.cellSize;
    const cx0 = Math.floor((box.minX - this.originX) / cs);
    const cx1 = Math.floor((box.maxX - this.originX) / cs);
    const cy0 = Math.floor((box.minY - this.originY) / cs);
    const cy1 = Math.floor((box.maxY - this.originY) / cs);
    const s = ++this.queryStamp;
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const list = this.cells.get(this.key(cx, cy));
        if (!list) continue;
        for (const id of list) {
          if (this.stamp[id] === s) continue;
          this.stamp[id] = s;
          out.push(id);
        }
      }
    }
    return out;
  }
}
