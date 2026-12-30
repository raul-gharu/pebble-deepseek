/**
 * Level loading: validates raw JSON, compiles surface chains and solids, builds
 * the spatial broadphase and resolves spawn/checkpoint anchors.
 *
 * Loading is pure TypeScript (no Phaser) so the same code runs in the game,
 * in Vitest and in the build-time validator (scripts/validate-levels.ts).
 */
import { GeometryIndex, Solid, compileSolid } from '../physics/collision';
import { SpatialIndex } from '../physics/spatialIndex';
import { Chain, ChainDef, chainEnd, chainStart, compileChain, closestOnChain } from '../physics/surfaces';
import { LevelBounds, SpawnAnchor, WaterVolume, findSpawnAnchor } from '../physics/controller';
import { MATERIAL_IDS, MUSIC_IDS, LevelIssue, LevelJson } from './schema';

export interface BuiltLevel {
  level: LevelJson;
  geo: GeometryIndex;
  waters: WaterVolume[];
  bounds: LevelBounds;
  spawn: SpawnAnchor;
  /** Resolved ground anchors for checkpoints, by checkpoint id. */
  checkpointAnchors: Record<string, SpawnAnchor>;
}

export class LevelValidationError extends Error {
  constructor(public readonly issues: LevelIssue[]) {
    super(
      'Level validation failed:\n' +
        issues
          .filter((i) => i.level === 'error')
          .map((i) => ` - ${i.message}`)
          .join('\n'),
    );
    this.name = 'LevelValidationError';
  }
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Resolve junction links on compiled chains using explicit defs + geometric auto-linking. */
export function linkChains(chains: Chain[], defs: ChainDef[]): void {
  const idToIndex = new Map<string, number>();
  chains.forEach((c) => idToIndex.set(c.id, c.index));
  const explicitNext = new Set<number>();
  const explicitPrev = new Set<number>();
  chains.forEach((c, i) => {
    const def = defs[i];
    if (def.next && def.next.length) {
      explicitNext.add(i);
      for (const id of def.next) {
        const j = idToIndex.get(id);
        if (j !== undefined && !c.next.includes(j)) c.next.push(j);
      }
    }
    if (def.prev && def.prev.length) {
      explicitPrev.add(i);
      for (const id of def.prev) {
        const j = idToIndex.get(id);
        if (j !== undefined && !c.prev.includes(j)) c.prev.push(j);
      }
    }
  });

  // Geometric auto-linking for chains without explicit links.
  const starts = chains.map((c) => chainStart(c));
  const ends = chains.map((c) => chainEnd(c));
  const TOL = 0.75;
  const MIN_DOT = 0.3;
  chains.forEach((c, i) => {
    if (!explicitNext.has(i)) {
      const e = ends[i];
      chains.forEach((_other, j) => {
        if (j === i) return;
        const st = starts[j];
        if (Math.abs(st.x - e.x) > TOL || Math.abs(st.y - e.y) > TOL) return;
        const d = e.tx * st.tx + e.ty * st.ty;
        if (d >= MIN_DOT) c.next.push(j);
      });
    }
  });

  // Derive prev from next for chains without an explicit prev list.
  for (let j = 0; j < chains.length; j++) {
    if (explicitPrev.has(j)) continue;
    chains[j].prev = [];
  }
  chains.forEach((c, i) => {
    for (const j of c.next) {
      if (!explicitPrev.has(j) && !chains[j].prev.includes(i)) chains[j].prev.push(i);
    }
  });
}

/** Validate raw level JSON. Returns errors (fatal) and warnings (informational). */
export function validateLevel(raw: unknown): LevelIssue[] {
  const issues: LevelIssue[] = [];
  const err = (message: string) => issues.push({ level: 'error', message });
  const warn = (message: string) => issues.push({ level: 'warning', message });

  if (typeof raw !== 'object' || raw === null) {
    err('level JSON is not an object');
    return issues;
  }
  const lv = raw as Partial<LevelJson>;
  if (lv.schemaVersion !== 1) err(`unsupported schemaVersion ${String(lv.schemaVersion)} (expected 1)`);
  if (typeof lv.id !== 'string' || !/^[a-z0-9-]+$/.test(lv.id)) err('id must be lowercase kebab-case');
  if (typeof lv.title !== 'string' || !lv.title) err('title is required');
  if (typeof lv.music !== 'string' || !(MUSIC_IDS as readonly string[]).includes(lv.music)) {
    err(`music id "${String(lv.music)}" is not in the track registry`);
  }
  if (typeof lv.contentVersion !== 'string' || !lv.contentVersion) err('contentVersion is required');
  const isLab = lv.id === 'lab';

  const b = lv.bounds;
  if (
    !b ||
    !isFiniteNum(b.minX) ||
    !isFiniteNum(b.minY) ||
    !isFiniteNum(b.maxX) ||
    !isFiniteNum(b.maxY) ||
    !isFiniteNum(b.deathY)
  ) {
    err('bounds must contain finite minX/minY/maxX/maxY/deathY');
  } else {
    if (b.minX >= b.maxX || b.minY >= b.maxY) err('bounds min must be less than max');
    if (b.deathY <= b.maxY) err('bounds.deathY must be below bounds.maxY');
  }
  if (!lv.spawn || !isFiniteNum(lv.spawn.x) || !isFiniteNum(lv.spawn.y)) err('spawn must have finite x, y');

  // ---- chains ---------------------------------------------------------------
  const chainIds = new Set<string>();
  const chainsOk: { def: ChainDef; chain: Chain }[] = [];
  if (!Array.isArray(lv.chains) || lv.chains.length === 0) {
    err('chains must be a non-empty array');
  } else {
    const routeIds = new Set((lv.routes ?? []).map((r) => r.id));
    lv.chains.forEach((def, i) => {
      if (typeof def.id !== 'string' || !def.id) {
        err(`chain[${i}] has no id`);
        return;
      }
      if (chainIds.has(def.id)) err(`duplicate chain id "${def.id}"`);
      chainIds.add(def.id);
      if (!(MATERIAL_IDS as readonly string[]).includes(def.material)) {
        err(`chain "${def.id}" has unknown material "${String(def.material)}"`);
      }
      if (typeof def.route !== 'string' || !def.route) err(`chain "${def.id}" has no route`);
      else if (routeIds.size > 0 && !routeIds.has(def.route)) {
        err(`chain "${def.id}" references unknown route "${def.route}"`);
      }
      if (!Array.isArray(def.segments) || def.segments.length === 0) {
        err(`chain "${def.id}" has no segments`);
        return;
      }
      try {
        const compiled = compileChain(def, i);
        chainsOk.push({ def, chain: compiled });
      } catch (e) {
        err((e as Error).message);
      }
    });
    // Explicit junction references must exist and point at real chains.
    lv.chains.forEach((def) => {
      for (const key of ['next', 'prev'] as const) {
        for (const ref of def[key] ?? []) {
          if (!chainIds.has(ref)) err(`chain "${def.id}" ${key} references unknown chain "${ref}"`);
          if (ref === def.id) err(`chain "${def.id}" ${key} references itself`);
        }
      }
    });
  }

  // ---- solids ---------------------------------------------------------------
  const solidIds = new Set<string>();
  if (!Array.isArray(lv.solids)) err('solids must be an array');
  else {
    lv.solids.forEach((s, i) => {
      if (typeof s.id !== 'string' || !s.id) err(`solid[${i}] has no id`);
      else if (solidIds.has(s.id)) err(`duplicate solid id "${s.id}"`);
      else solidIds.add(s.id);
      if (!Array.isArray(s.points) || s.points.length < 3) {
        err(`solid "${s.id}" needs at least 3 points`);
        return;
      }
      for (const p of s.points) {
        if (!Array.isArray(p) || !isFiniteNum(p[0]) || !isFiniteNum(p[1])) {
          err(`solid "${s.id}" has non-finite points`);
          break;
        }
      }
      try {
        compileSolid(s, i);
      } catch (e) {
        err((e as Error).message);
      }
    });
  }

  // ---- water ----------------------------------------------------------------
  const waterIds = new Set<string>();
  if (!Array.isArray(lv.water)) err('water must be an array');
  else {
    lv.water.forEach((w) => {
      if (typeof w.id !== 'string' || !w.id) err('water volume has no id');
      else if (waterIds.has(w.id)) err(`duplicate water id "${w.id}"`);
      else waterIds.add(w.id);
      if (![w.x, w.y, w.w, w.h].every(isFiniteNum)) err(`water "${w.id}" has non-finite rectangle`);
      else if (w.w <= 0 || w.h <= 0) err(`water "${w.id}" must have positive w and h`);
    });
  }

  // ---- unique entity ids ------------------------------------------------------
  const entityIds = new Set<string>();
  const checkId = (kind: string, id: unknown) => {
    if (typeof id !== 'string' || !id) {
      err(`${kind} entry has no id`);
      return;
    }
    if (entityIds.has(id)) err(`duplicate entity id "${id}"`);
    entityIds.add(id);
  };
  const arr = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);

  const gems = arr(lv.gems);
  gems.forEach((g) => {
    checkId('gem', g.id);
    if (!isFiniteNum(g.x) || !isFiniteNum(g.y)) err(`gem "${g.id}" has non-finite coordinates`);
  });
  if (!isLab && gems.length < 100) {
    err(`level offers only ${gems.length} pebbles; at least 100 must be collectable without backtracking`);
  }
  arr(lv.health).forEach((h) => {
    checkId('health', h.id);
    if (!isFiniteNum(h.x) || !isFiniteNum(h.y)) err(`health "${h.id}" has non-finite coordinates`);
  });

  const cpOrders = new Set<number>();
  const checkpoints = arr(lv.checkpoints).sort((a, b2) => a.order - b2.order);
  checkpoints.forEach((c) => {
    checkId('checkpoint', c.id);
    if (!isFiniteNum(c.x) || !isFiniteNum(c.y)) err(`checkpoint "${c.id}" has non-finite coordinates`);
    if (!Number.isInteger(c.order) || c.order < 1) err(`checkpoint "${c.id}" has invalid order`);
    else if (cpOrders.has(c.order)) err(`duplicate checkpoint order ${c.order}`);
    else cpOrders.add(c.order);
  });
  if (!isLab) {
    if (checkpoints.length !== 2) err(`expected exactly 2 checkpoints, found ${checkpoints.length}`);
    const orders = checkpoints.map((c) => c.order).sort((a, b2) => a - b2);
    if (orders.length === 2 && !(orders[0] === 1 && orders[1] === 2))
      err('checkpoint orders must be 1 and 2');
    if (checkpoints.length === 2 && checkpoints[0].x >= checkpoints[1].x) {
      err('checkpoint 1 must come before checkpoint 2 along the route');
    }
  }

  arr(lv.hazards).forEach((h) => {
    checkId('hazard', h.id);
    if (!isFiniteNum(h.x) || !isFiniteNum(h.y)) err(`hazard "${h.id}" has non-finite coordinates`);
    if (h.type === 'spikes') {
      if (!isFiniteNum(h.w) || !isFiniteNum(h.h) || h.w <= 0 || h.h <= 0)
        err(`spikes "${h.id}" invalid size`);
    } else if (h.type === 'icicle') {
      if (!isFiniteNum(h.drop) || h.drop <= 0) err(`icicle "${h.id}" needs positive drop`);
      if (!isFiniteNum(h.telegraph) || h.telegraph <= 0) err(`icicle "${h.id}" needs positive telegraph`);
      if (!isFiniteNum(h.exposed) || h.exposed <= 0) err(`icicle "${h.id}" needs positive exposed`);
      if (!isFiniteNum(h.regrow) || h.regrow <= 0) err(`icicle "${h.id}" needs positive regrow`);
      if (!isFiniteNum(h.triggerRange) || h.triggerRange <= 0)
        err(`icicle "${h.id}" needs positive triggerRange`);
    } else if (h.type === 'machinery') {
      if (!isFiniteNum(h.w) || !isFiniteNum(h.h) || h.w <= 0 || h.h <= 0)
        err(`machinery "${h.id}" invalid size`);
      if (h.axis !== 'x' && h.axis !== 'y') err(`machinery "${h.id}" axis must be x or y`);
      if (!isFiniteNum(h.range) || h.range < 0) err(`machinery "${h.id}" invalid range`);
      if (!isFiniteNum(h.period) || h.period <= 0) err(`machinery "${h.id}" invalid period`);
      if (!isFiniteNum(h.phase)) err(`machinery "${h.id}" invalid phase`);
    } else {
      err(`hazard "${String((h as { id?: string }).id)}" has unknown type`);
    }
  });

  arr(lv.enemies).forEach((e) => {
    checkId('enemy', e.id);
    if (!isFiniteNum(e.x) || !isFiniteNum(e.y)) err(`enemy "${e.id}" has non-finite coordinates`);
    if (!['frostbot', 'snowhopper', 'aquabot'].includes(e.type))
      err(`enemy "${e.id}" unknown type ${e.type}`);
  });

  arr(lv.collapsibles).forEach((c) => {
    checkId('collapsible', c.id);
    if (!chainIds.has(c.chain)) err(`collapsible "${c.id}" references unknown chain "${c.chain}"`);
    if (!isFiniteNum(c.delay) || c.delay <= 0) err(`collapsible "${c.id}" needs positive delay`);
    if (!isFiniteNum(c.respawn) || c.respawn <= 0) err(`collapsible "${c.id}" needs positive respawn`);
  });
  arr(lv.platforms).forEach((p) => {
    checkId('platform', p.id);
    if (!chainIds.has(p.chain)) err(`platform "${p.id}" references unknown chain "${p.chain}"`);
    if (p.solid && !solidIds.has(p.solid)) err(`platform "${p.id}" references unknown solid "${p.solid}"`);
    if (p.axis !== 'x' && p.axis !== 'y') err(`platform "${p.id}" axis must be x or y`);
    if (
      !isFiniteNum(p.range) ||
      p.range < 0 ||
      !isFiniteNum(p.period) ||
      p.period <= 0 ||
      !isFiniteNum(p.phase)
    ) {
      err(`platform "${p.id}" has invalid motion parameters`);
    }
  });

  const triggers = arr(lv.triggers);
  triggers.forEach((t) => {
    checkId('trigger', t.id);
    if (!isFiniteNum(t.x)) err(`trigger "${t.id}" has non-finite x`);
    if (!['finish', 'arena', 'hint'].includes(t.type)) err(`trigger "${t.id}" unknown type`);
    if (t.type === 'hint' && !t.text) err(`hint trigger "${t.id}" has no text`);
  });
  if (!isLab) {
    const finishes = triggers.filter((t) => t.type === 'finish');
    const arenas = triggers.filter((t) => t.type === 'arena');
    if (finishes.length !== 1) err(`expected exactly 1 finish trigger, found ${finishes.length}`);
    if (arenas.length !== 1) err(`expected exactly 1 arena trigger, found ${arenas.length}`);
    if (finishes.length === 1 && arenas.length === 1 && finishes[0].x >= arenas[0].x) {
      err('finish trigger must come before the arena trigger');
    }
    const arena = lv.arena;
    if (!arena) err('arena configuration is required');
    else {
      if (
        ![arena.x0, arena.x1, arena.floorY, arena.chaseStartX, arena.arenaTriggerX, arena.chaseTopY].every(
          isFiniteNum,
        )
      ) {
        err('arena configuration has non-finite values');
      } else if (arena.x0 >= arena.x1) err('arena x0 must be less than x1');
      if (finishes.length === 1 && arena && arena.chaseStartX !== finishes[0].x) {
        warn('arena.chaseStartX differs from the finish trigger x');
      }
    }
  }

  arr(lv.signs).forEach((s) => {
    checkId('sign', s.id);
    if (!isFiniteNum(s.x) || !isFiniteNum(s.y)) err(`sign "${s.id}" has non-finite coordinates`);
    if (!s.text) err(`sign "${s.id}" has no text`);
  });
  arr(lv.decor).forEach((d) => {
    if (typeof d.id !== 'string' || !d.id) err('decor entry has no id');
    if (!isFiniteNum(d.x) || !isFiniteNum(d.y)) err(`decor "${d.id}" has non-finite coordinates`);
    if (!d.kind) err(`decor "${d.id}" has no kind`);
  });

  // ---- spawn & checkpoint anchors (needs compiled geometry) ---------------------
  if (chainsOk.length > 0 && lv.spawn && isFiniteNum(lv.spawn.x) && isFiniteNum(lv.spawn.y)) {
    const geoChains = chainsOk.map((c) => c.chain);
    const tmpGeo: GeometryIndex = {
      chains: geoChains,
      solids: [],
      chainIndex: new SpatialIndex(),
      solidIndex: new SpatialIndex(),
      dynamicChains: [],
      dynamicSolids: [],
      disabled: new Set(),
    };
    const anchor = findSpawnAnchor(tmpGeo, lv.spawn.x, lv.spawn.y);
    if (!anchor) err('spawn point has no floor-like surface beneath it');
    else {
      const c = geoChains[anchor.chain];
      const cl = closestOnChain(c, lv.spawn.x, lv.spawn.y);
      if (cl.dist > 72)
        err(`spawn point is ${cl.dist.toFixed(1)} px from the nearest surface "${c.id}" (max 72)`);
    }
    checkpoints.forEach((cp) => {
      if (!isFiniteNum(cp.x) || !isFiniteNum(cp.y)) return;
      const a = findSpawnAnchor(tmpGeo, cp.x, cp.y);
      if (!a) {
        err(`checkpoint "${cp.id}" has no floor-like surface beneath it`);
        return;
      }
      const c = geoChains[a.chain];
      const cl = closestOnChain(c, cp.x, cp.y);
      if (cl.dist > 56)
        err(`checkpoint "${cp.id}" is ${cl.dist.toFixed(1)} px from the nearest surface (max 56)`);
    });
  }

  // ---- parallax -------------------------------------------------------------------
  if (lv.parallax) {
    if (!['coast', 'cavern', 'harbour', 'lab'].includes(lv.parallax.palette)) err('parallax.palette invalid');
    if (!isFiniteNum(lv.parallax.sunsetX0) || !isFiniteNum(lv.parallax.sunsetX1)) {
      err('parallax sunset markers must be finite');
    } else if (lv.parallax.sunsetX0 >= lv.parallax.sunsetX1) err('sunsetX0 must be < sunsetX1');
  }
  // ---- route graph ---------------------------------------------------------------
  if (!isLab && chainsOk.length > 0) {
    const defs = lv.chains!;
    const chains = chainsOk.map((c) => c.chain);
    // Rebuild links on a copy to inspect connectivity without mutating caller data.
    chainIds.forEach((id) => {
      for (const c of chains) if (c.id === id) c.next = [];
    });
    linkChains(chains, defs);
    const byId = new Map(chains.map((c) => [c.id, c]));
    const routeOf = (c: Chain) => c.route;
    const routes = [...new Set(chains.map(routeOf))];
    for (const r of routes) {
      if (r === 'shared' || r === 'harbour' || r === 'chase' || r === 'arena') continue;
      const onRoute = chains.filter((c) => routeOf(c) === r);
      // Every route must eventually reach a shared/harbour chain through next links.
      const seen = new Set<number>();
      const stack = onRoute.map((c) => c.index);
      let reachesShared = false;
      while (stack.length) {
        const i = stack.pop()!;
        if (seen.has(i)) continue;
        seen.add(i);
        const c = chains[i];
        if (['shared', 'harbour', 'chase', 'arena'].includes(c.route) && c.route !== r) {
          reachesShared = true;
          break;
        }
        for (const n of c.next) stack.push(n);
      }
      if (!reachesShared) {
        warn(
          `route "${r}" has no surface-chain link into the shared route (check drop/jump reconnection points)`,
        );
      }
      // Count reconnection points: route chains whose endpoints come within 24px of another route's chain.
      let rejoins = 0;
      for (const c of onRoute) {
        if (c.route === 'shared') continue;
        const mark = `${c.id}`;
        void mark;
        let found = false;
        for (const other of chains) {
          if (other.route === r || other.route === 'shared') continue;
          if (c.bbox.maxX + 24 < other.bbox.minX || other.bbox.maxX + 24 < c.bbox.minX) continue;
          if (Math.abs(c.bbox.maxY - other.bbox.minY) > 600) continue;
          found = true;
          break;
        }
        if (found) rejoins++;
      }
      if (rejoins < 2) {
        warn(`route "${r}" appears to reconnect with another route fewer than twice (${rejoins})`);
      }
      void byId;
    }
  }

  return issues;
}

/** Build runtime geometry from level JSON. Throws LevelValidationError when invalid. */
export function buildLevel(raw: unknown): BuiltLevel {
  const issues = validateLevel(raw);
  if (issues.some((i) => i.level === 'error')) throw new LevelValidationError(issues);
  const level = raw as LevelJson;

  const chains: Chain[] = level.chains.map((def, i) => compileChain(def, i));
  linkChains(chains, level.chains);
  const solids: Solid[] = level.solids.map((def, i) => compileSolid(def, i));

  const chainIndex = new SpatialIndex(256, -2048, -2048);
  const dynamicChains: number[] = [];
  chains.forEach((c) => {
    if (c.dynamic) dynamicChains.push(c.index);
    else chainIndex.insert(c.index, c.bbox);
  });
  const solidIndex = new SpatialIndex(256, -2048, -2048);
  const dynamicSolids: number[] = [];
  solids.forEach((s) => {
    if (s.tags.includes('dynamic')) dynamicSolids.push(s.index);
    else solidIndex.insert(s.index, s.bbox);
  });

  const geo: GeometryIndex = {
    chains,
    solids,
    chainIndex,
    solidIndex,
    dynamicChains,
    dynamicSolids,
    disabled: new Set(),
  };
  const waters: WaterVolume[] = level.water.map((w, i) => ({
    index: i,
    id: w.id,
    x: w.x,
    y: w.y,
    w: w.w,
    h: w.h,
    tags: w.tags ?? [],
  }));
  const bounds: LevelBounds = { ...level.bounds };
  const spawn = findSpawnAnchor(geo, level.spawn.x, level.spawn.y);
  if (!spawn)
    throw new LevelValidationError([{ level: 'error', message: 'spawn anchor could not be resolved' }]);
  spawn.v = level.spawn.v ?? 0;
  spawn.facing = level.spawn.facing ?? 1;

  const checkpointAnchors: Record<string, SpawnAnchor> = {};
  for (const cp of level.checkpoints) {
    const a = findSpawnAnchor(geo, cp.x, cp.y);
    if (!a)
      throw new LevelValidationError([{ level: 'error', message: `checkpoint ${cp.id} anchor missing` }]);
    a.facing = 1;
    checkpointAnchors[cp.id] = a;
  }

  return { level, geo, waters, bounds, spawn, checkpointAnchors };
}
