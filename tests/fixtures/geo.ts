/** Test helpers for the pure physics controller. */
import { GeometryIndex, SolidDef, compileSolid } from '../../src/physics/collision';
import { SpatialIndex } from '../../src/physics/spatialIndex';
import { Chain, ChainDef, compileChain } from '../../src/physics/surfaces';
import { linkChains } from '../../src/levels/loader';
import {
  InputFrame,
  PlayerEvent,
  PlayerState,
  WorldQuery,
  createPlayerState,
  emptyInput,
  placeInAir,
  placeOnGround,
  stepPlayer,
} from '../../src/physics/controller';
import { FIXED_DT } from '../../src/config/physics';

export function makeGeo(chainDefs: ChainDef[], solidDefs: SolidDef[] = []): GeometryIndex {
  const chains: Chain[] = chainDefs.map((d, i) => compileChain(d, i));
  linkChains(chains, chainDefs);
  const solids = solidDefs.map((d, i) => compileSolid(d, i));
  const chainIndex = new SpatialIndex(256, -4096, -4096);
  const dynamicChains: number[] = [];
  chains.forEach((c) => (c.dynamic ? dynamicChains.push(c.index) : chainIndex.insert(c.index, c.bbox)));
  const solidIndex = new SpatialIndex(256, -4096, -4096);
  const dynamicSolids: number[] = [];
  solids.forEach((s) =>
    s.tags.includes('dynamic') ? dynamicSolids.push(s.index) : solidIndex.insert(s.index, s.bbox),
  );
  return { chains, solids, chainIndex, solidIndex, dynamicChains, dynamicSolids, disabled: new Set() };
}

export interface TestWorld extends WorldQuery {
  geo: GeometryIndex;
}

export function makeWorld(geo: GeometryIndex, waters: WorldQuery['waters'] = []): TestWorld {
  const b = { minX: -100000, minY: -100000, maxX: 100000, maxY: 100000, deathY: 4000 };
  return { geo, waters, bounds: b };
}

/** Piecewise-constant input script: edges (pressed/released) are derived between ticks. */
export interface HeldState {
  x: number;
  y: number;
  jump: boolean;
  slide: boolean;
}

const ZERO: HeldState = { x: 0, y: 0, jump: false, slide: false };
type HeldLike = Partial<HeldState> | ((tick: number) => Partial<HeldState>);

export interface SimRunResult {
  player: PlayerState;
  events: PlayerEvent[][];
  ticks: number;
  trace: PlayerState[];
}

/** Run `ticks` simulation steps with a constant or per-tick input. */
export function run(
  p: PlayerState,
  world: TestWorld,
  ticks: number,
  input: HeldLike = ZERO,
  traceEvery = 0,
): SimRunResult {
  const events: PlayerEvent[][] = [];
  const trace: PlayerState[] = [];
  let prev: HeldState = { ...ZERO };
  for (let t = 0; t < ticks; t++) {
    const want: Partial<HeldState> = typeof input === 'function' ? input(t) : input;
    const next: HeldState = { ...ZERO, ...want };
    const frame: InputFrame = {
      ...emptyInput(),
      x: next.x,
      y: next.y,
      jumpPressed: next.jump && !prev.jump,
      jumpHeld: next.jump,
      jumpReleased: !next.jump && prev.jump,
      slidePressed: next.slide && !prev.slide,
      slideHeld: next.slide,
      slideReleased: !next.slide && prev.slide,
    };
    const ev: PlayerEvent[] = [];
    stepPlayer(p, frame, world, FIXED_DT, ev);
    events.push(ev);
    if (traceEvery > 0 && t % traceEvery === 0) trace.push(JSON.parse(JSON.stringify(p)));
    prev = next;
  }
  return { player: p, events, ticks, trace };
}

export function spawn(world: TestWorld, chain: number, s: number, v = 0, facing: 1 | -1 = 1): PlayerState {
  const p = createPlayerState();
  placeOnGround(p, world.geo, { chain, s, v, facing });
  return p;
}

export function air(p: PlayerState, x: number, y: number, vx = 0, vy = 0): PlayerState {
  placeInAir(p, x, y, vx, vy);
  return p;
}

export function seconds(s: number): number {
  return Math.round(s / FIXED_DT);
}

// Reusable chain definitions -------------------------------------------------------

export const FLAT_SNOW: ChainDef = {
  id: 'flat_snow',
  material: 'snow',
  route: 'lab',
  start: [-400, 0],
  segments: [{ line: [4000, 0] }],
};

export const FLAT_ICE: ChainDef = {
  id: 'flat_ice',
  material: 'ice',
  route: 'lab',
  start: [0, 0],
  segments: [{ line: [4000, 0] }],
};

/** Circular loop entered at the bottom travelling right: centre (0,-r), full clockwise-in-screen sweep -TAU. */
export function loopChain(id: string, cx: number, cy: number, r: number, material = 'ice'): ChainDef {
  // start at bottom point (cx, cy + r) heading right; arc centre is above the start.
  return {
    id,
    material,
    route: 'lab',
    closed: true,
    heading: [1, 0],
    start: [cx, cy + r],
    segments: [{ arc: { r, sweep: -Math.PI * 2 } }],
  };
}
