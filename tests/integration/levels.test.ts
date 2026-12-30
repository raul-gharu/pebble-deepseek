/** Level schema validation, the level registry and Frostfall Coast's authored structure. */
import { describe, expect, it } from 'vitest';
import level from '../../src/levels/frostfall-coast/level.json';
import lab from '../../src/levels/lab/lab.json';
import { LevelValidationError, buildLevel, validateLevel } from '../../src/levels/loader';
import { LEVEL_FROSTFALL, LEVEL_LAB, getLevel, listLevels, zoneAt } from '../../src/levels/registry';
import type { LevelJson } from '../../src/levels/schema';
import { chainEnd, chainStart, sampleChainPoints } from '../../src/physics/surfaces';

const raw = level as unknown as LevelJson;
const clone = (): LevelJson => structuredClone(raw);
const errorsOf = (lv: unknown): string[] =>
  validateLevel(lv)
    .filter((i) => i.level === 'error')
    .map((i) => i.message);

describe('Frostfall Coast level data', () => {
  it('validates with zero errors and zero warnings', () => {
    expect(validateLevel(raw)).toEqual([]);
  });

  it('is the single shipped level; the physics lab is dev-only', () => {
    expect(listLevels().map((l) => l.id)).toEqual([LEVEL_FROSTFALL]);
    expect(listLevels(true).map((l) => l.id)).toEqual([LEVEL_FROSTFALL, LEVEL_LAB]);
    expect(getLevel(LEVEL_FROSTFALL).devOnly).toBe(false);
    expect(getLevel(LEVEL_LAB).devOnly).toBe(true);
    expect(validateLevel(lab).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('builds and caches a compiled level, and rejects unknown ids', () => {
    const a = getLevel(LEVEL_FROSTFALL);
    const b = getLevel(LEVEL_FROSTFALL);
    expect(a).toBe(b);
    const st = chainStart(a.built.geo.chains[a.built.spawn.chain]);
    expect(st.x).toBeLessThan(80);
    expect(Object.keys(a.built.checkpointAnchors).sort()).toEqual(['cp1', 'cp2']);
    expect(a.built.geo.chains.length).toBe(raw.chains.length);
    expect(a.built.waters.length).toBe(raw.water.length);
    expect(() => getLevel('atlantis')).toThrow(/Unknown level/);
  });

  it('meets the content gates: ≥100 pebbles, 2 checkpoints, 3 enemy types, all hazard families', () => {
    const built = getLevel(LEVEL_FROSTFALL);
    expect(built.raw.gems.length).toBeGreaterThanOrEqual(100);
    expect(built.raw.gems.length).toBe(367);
    expect(built.raw.checkpoints.map((c) => c.id)).toEqual(['cp1', 'cp2']);
    expect(built.raw.checkpoints.map((c) => c.order)).toEqual([1, 2]);
    const enemyTypes = new Set(built.raw.enemies.map((e) => e.type));
    expect([...enemyTypes].sort()).toEqual(['aquabot', 'frostbot', 'snowhopper']);
    const hazardTypes = new Set(built.raw.hazards.map((h) => h.type));
    expect([...hazardTypes].sort()).toEqual(['icicle', 'machinery', 'spikes']);
    // Collapsing ice is authored as dynamic chains referenced by `collapsibles`.
    expect((built.raw.collapsibles ?? []).length).toBeGreaterThanOrEqual(1);
    for (const c of built.raw.collapsibles ?? []) {
      expect(built.raw.chains.some((ch) => ch.id === c.chain)).toBe(true);
    }
    // Health pickups, hints, signs, decor.
    expect(built.raw.health.length).toBeGreaterThanOrEqual(1);
    expect(built.raw.triggers.filter((t) => t.type === 'hint').length).toBeGreaterThanOrEqual(5);
    expect((built.raw.signs ?? []).length).toBeGreaterThanOrEqual(1);
    expect((built.raw.decor ?? []).length).toBeGreaterThanOrEqual(50);
  });

  it('has the three named routes plus shared/harbour/chase/arena links', () => {
    const labels = Object.fromEntries((raw.routes ?? []).map((r) => [r.id, r.label]));
    expect(labels.main).toBe('Frostfall Express');
    expect(labels.upper).toBe('Glacier Heights');
    expect(labels.lower).toBe('Sapphire Depths');
    const routes = new Set(raw.chains.map((c) => c.route));
    for (const id of ['main', 'upper', 'lower', 'shared', 'harbour', 'chase', 'arena'])
      expect(routes.has(id)).toBe(true);
  });

  it('reconnects every route at least twice through junction links and drop ramps', () => {
    const built = getLevel(LEVEL_FROSTFALL).built;
    const routeOf = new Map(raw.chains.map((c) => [c.id, c.route]));
    const links: Record<string, string[]> = {};
    for (const c of built.geo.chains) {
      for (const j of c.next) {
        const from = routeOf.get(c.id) as string;
        const to = routeOf.get(built.geo.chains[j].id) as string;
        if (from === to) continue;
        (links[`${from}→${to}`] ??= []).push(`${c.id}→${built.geo.chains[j].id}`);
      }
    }
    // Junction links resolved by the loader (explicit refs + geometric auto-linking).
    expect(links['shared→main']?.length).toBe(2); // after CP1 and CP2 the spine flows back onto main
    expect(links['lower→shared']?.length).toBe(2); // seabeds surface at CP1 and CP2
    expect(links['lower→main']?.length).toBe(1); // seabed 3 climbs out at s4_m_c
    expect(links['upper→shared']?.length).toBe(1); // u1_drop merges onto the CP1 deck
    expect(links['main→harbour']?.length).toBe(1);
    expect(links['harbour→chase']?.length).toBe(1);
    expect(links['chase→arena']?.length).toBe(1);

    // The main route reaches the shared spine at CP1 and CP2 by gap jumps that the physics
    // carries (the deck starts slightly below and ~180 px past the approach lip).
    const chain = (id: string) => built.geo.chains.find((c) => c.id === id)!;
    for (const [from, to] of [
      ['m_approach1b', 'sh_cp1'],
      ['s3_m_g', 'sh_cp2'],
    ]) {
      const e = chainEnd(chain(from));
      const st = chainStart(chain(to));
      const dx = st.x - e.x;
      const drop = st.y - e.y;
      expect(dx, `${from}→${to} gap`).toBeGreaterThan(60);
      expect(dx, `${from}→${to} gap`).toBeLessThanOrEqual(230);
      expect(drop, `${from}→${to} drop`).toBeGreaterThanOrEqual(-10);
      expect(drop, `${from}→${to} drop`).toBeLessThanOrEqual(95);
    }

    // Upper drop ramps end directly on lower-route surfaces: u3_drop lands on the CP2 deck,
    // u4_join lands on the harbour floor (physics merges, so no graph link is needed).
    const landsOn = (dropId: string, targets: string[]): boolean => {
      const end = chainEnd(chain(dropId));
      return targets.some((tid) => {
        const t = chain(tid);
        if (end.x < t.bbox.minX - 1 || end.x > t.bbox.maxX + 1) return false;
        const pts = sampleChainPoints(t, 2);
        return pts.some((p) => Math.abs(p.x - end.x) < 2 && Math.abs(p.y - end.y) < 2);
      });
    };
    expect(landsOn('u3_drop', ['sh_cp2'])).toBe(true);
    expect(landsOn('u4_join', ['h_floor_a', 'h_floor_u'])).toBe(true);
    // So the upper route (Glacier Heights) has three ways back down (CP1, CP2, harbour) …
    const upperDrops = ['u1_drop', 'u3_drop', 'u4_join'];
    expect(
      upperDrops.filter(
        (id) =>
          links['upper→shared']?.some((l) => l.startsWith(id)) ||
          landsOn(id, ['sh_cp2', 'h_floor_a', 'h_floor_u']),
      ),
    ).toHaveLength(3);

    // … and the lower route three (CP1, CP2, ridge).
    expect(links['lower→shared']!.length + links['lower→main']!.length).toBe(3);
  });

  it('gives the upper route three branch ramps that rise from the main-route surface within jump reach', () => {
    const built = getLevel(LEVEL_FROSTFALL).built;
    const main = built.geo.chains.filter((c) => c.route === 'main');
    const entries = ['u1_entry', 'u3_entry', 'u4_entry'];
    for (const id of entries) {
      const up = built.geo.chains.find((c) => c.id === id);
      expect(up, id).toBeDefined();
      const foot = chainStart(up!);
      // A main-route chain passes beneath the ramp foot: rolling along main, a jump lands on it.
      const under = main.find(
        (m) => foot.x >= m.bbox.minX - 2 && foot.x <= m.bbox.maxX + 2 && m.bbox.minY >= foot.y - 2,
      );
      expect(under, `${id} foot at (${foot.x}, ${foot.y})`).toBeDefined();
      const pts = sampleChainPoints(under!, 1);
      const nearest = pts.reduce(
        (best, p) => (Math.abs(p.x - foot.x) < Math.abs(best.x - foot.x) ? p : best),
        pts[0],
      );
      const rise = nearest.y - foot.y;
      expect(rise, `${id} foot is ${rise.toFixed(1)} px above ${under!.id}`).toBeGreaterThanOrEqual(0);
      expect(rise, `${id} foot is ${rise.toFixed(1)} px above ${under!.id}`).toBeLessThanOrEqual(110);
      expect(Math.abs(nearest.x - foot.x), `${id} horizontal offset`).toBeLessThanOrEqual(12);
    }
  });

  it('includes a long swim section with unlimited oxygen and hidden pockets', () => {
    const waters = raw.water.map((w) => ({ id: w.id, w: w.w, h: w.h }));
    const lakes = waters.filter((w) => w.id.includes('lake'));
    expect(lakes.length).toBeGreaterThanOrEqual(2);
    // The first lake alone spans 6000 px horizontally.
    expect(Math.max(...lakes.map((w) => w.w))).toBeGreaterThanOrEqual(2000);
    const pocketChains = raw.chains.filter(
      (c) => (c.tags ?? []).some((t) => t.includes('pocket')) || c.id.includes('pocket'),
    );
    const pocketSolids = raw.solids.filter((s) => (s.tags ?? []).some((t) => t.includes('pocket')));
    expect(pocketChains.length + pocketSolids.length).toBeGreaterThanOrEqual(2);
  });

  it('ends with a harbour chase corridor that feeds the boss arena', () => {
    const arena = raw.arena!;
    expect(arena.x1 - arena.x0).toBe(620);
    expect(arena.floorY).toBe(194);
    const finish = raw.triggers.find((t) => t.type === 'finish')!;
    const arenaTrig = raw.triggers.find((t) => t.type === 'arena')!;
    expect(finish.x).toBe(arena.chaseStartX);
    expect(arenaTrig.x).toBe(arena.arenaTriggerX);
    expect(finish.x).toBeLessThan(arenaTrig.x);
    expect(arenaTrig.x).toBeLessThan(arena.x0);
    // Chase corridor is at least 1800 px of continuous floor between finish and arena.
    const built = getLevel(LEVEL_FROSTFALL).built;
    const chase = built.geo.chains.filter((c) => c.route === 'chase');
    expect(chase.length).toBeGreaterThanOrEqual(2);
    const span = Math.max(...chase.map((c) => c.bbox.maxX)) - finish.x;
    expect(span).toBeGreaterThanOrEqual(1900);
    expect(Math.max(...chase.map((c) => c.bbox.maxX))).toBeLessThanOrEqual(arenaTrig.x + 1);
  });

  it('maps world x to the parallax zone palette', () => {
    expect(zoneAt(raw, 100)).toBe('coast');
    expect(zoneAt(raw, 5000)).toBe('coast');
    expect(zoneAt(raw, 7300)).toBe('cavern');
    expect(zoneAt(raw, 9000)).toBe('cavern');
    expect(zoneAt(raw, 11000)).toBe('coast');
    expect(zoneAt(raw, 15400)).toBe('sunset');
    expect(zoneAt(raw, 20000)).toBe('sunset');
  });
});

describe('validateLevel rejects broken level JSON', () => {
  it('reports non-object input and bad header fields', () => {
    expect(errorsOf(null)).toContain('level JSON is not an object');
    const lv = clone() as unknown as Record<string, unknown>;
    lv.schemaVersion = 2;
    lv.id = 'Bad ID';
    lv.title = '';
    lv.music = 'polka';
    lv.contentVersion = '';
    const errs = errorsOf(lv);
    expect(errs.some((e) => e.includes('schemaVersion'))).toBe(true);
    expect(errs.some((e) => e.includes('kebab-case'))).toBe(true);
    expect(errs.some((e) => e.includes('title'))).toBe(true);
    expect(errs.some((e) => e.includes('polka'))).toBe(true);
    expect(errs.some((e) => e.includes('contentVersion'))).toBe(true);
  });

  it('requires at least 100 pebbles', () => {
    const lv = clone();
    lv.gems = lv.gems.slice(0, 99);
    expect(errorsOf(lv).some((e) => e.includes('pebbles') && e.includes('99'))).toBe(true);
  });

  it('requires exactly two checkpoints with orders 1 and 2', () => {
    const three = clone();
    three.checkpoints.push({ id: 'cp3', x: 15000, y: 164, order: 3 });
    expect(errorsOf(three).some((e) => e.includes('exactly 2 checkpoints'))).toBe(true);
    const badOrder = clone();
    badOrder.checkpoints[1].order = 1;
    expect(errorsOf(badOrder).some((e) => e.includes('order'))).toBe(true);
  });

  it('rejects unknown enemy types, hazard types and duplicate ids', () => {
    const lv = clone();
    (lv.enemies[0] as unknown as { type: string }).type = 'dragon';
    (lv.hazards[0] as unknown as { type: string }).type = 'lava';
    lv.gems[1].id = lv.gems[0].id;
    const errs = errorsOf(lv);
    expect(errs.some((e) => e.includes('dragon'))).toBe(true);
    expect(errs.some((e) => e.includes('has unknown type') && e.includes(lv.hazards[0].id))).toBe(true);
    expect(errs.some((e) => e.includes('duplicate entity id'))).toBe(true);
  });

  it('rejects unknown chain references and duplicate chain ids', () => {
    const lv = clone();
    lv.chains[0].next = ['nowhere'];
    lv.chains[1].id = lv.chains[0].id;
    lv.collapsibles![0].chain = 'missing_chain';
    const errs = errorsOf(lv);
    expect(errs.some((e) => e.includes('unknown chain "nowhere"'))).toBe(true);
    expect(errs.some((e) => e.includes('duplicate chain id'))).toBe(true);
    expect(errs.some((e) => e.includes('unknown chain "missing_chain"'))).toBe(true);
  });

  it('requires one finish trigger before one arena trigger and a sane arena', () => {
    const twoFinishes = clone();
    twoFinishes.triggers.push({ id: 'finish2', type: 'finish', x: 18000 });
    expect(errorsOf(twoFinishes).some((e) => e.includes('exactly 1 finish'))).toBe(true);

    const noArena = clone();
    noArena.triggers = noArena.triggers.filter((t) => t.type !== 'arena');
    expect(errorsOf(noArena).some((e) => e.includes('exactly 1 arena'))).toBe(true);

    const flipped = clone();
    flipped.arena!.x0 = flipped.arena!.x1 + 10;
    expect(errorsOf(flipped).some((e) => e.includes('arena x0 must be less than x1'))).toBe(true);

    const swapped = clone();
    swapped.triggers.find((t) => t.type === 'finish')!.x = 21000;
    expect(errorsOf(swapped).some((e) => e.includes('finish trigger must come before'))).toBe(true);
  });

  it('rejects bad water volumes, hint triggers without text and malformed icicles', () => {
    const lv = clone();
    lv.water[0].w = 0;
    lv.triggers.push({ id: 'h_empty', type: 'hint', x: 100 });
    const ic = lv.hazards.find((h) => h.type === 'icicle');
    (ic as unknown as { telegraph: number }).telegraph = -1;
    const errs = errorsOf(lv);
    expect(errs.some((e) => e.includes('positive w and h'))).toBe(true);
    expect(errs.some((e) => e.includes('hint trigger "h_empty" has no text'))).toBe(true);
    expect(errs.some((e) => e.includes('icicle'))).toBe(true);
  });

  it('defers fatal errors to buildLevel() via LevelValidationError', () => {
    const lv = clone();
    lv.gems = lv.gems.slice(0, 10);
    expect(() => buildLevel(lv)).toThrow(LevelValidationError);
    try {
      buildLevel(lv);
    } catch (e) {
      const issues = (e as LevelValidationError).issues;
      expect(issues.length).toBeGreaterThan(0);
      expect(issues.every((i) => i.level === 'error')).toBe(true);
    }
  });
});
