/**
 * Frostfall Coast — level authoring source.
 *
 * `scripts/build-levels.ts` runs `buildFrostfallCoast()` and writes the result to
 * `src/levels/frostfall-coast/level.json`, which is the editable level document
 * loaded by the game. Keeping the builder in TypeScript makes the long
 * pen-drawn geometry (ramps, loops, half-pipes, bays) readable and repeatable;
 * the emitted JSON can also be hand-edited and re-validated.
 *
 * Layout summary (see docs/level-authoring.md for the annotated map):
 *   main    Frostfall Express — snowy coast, creek, ice descent + 360° loop,
 *           half-pipe, pools/bay, Crystal Caverns (collapsing bridge, icicles),
 *           Glacial Ridge (loop, half-pipe, crushers), Harbour Approach.
 *   upper   Glacier Heights — elevated snow/ice ledges above every section.
 *   lower   Sapphire Depths — three swim lakes with Aqua Bots and ruins.
 *   shared  Convergence decks with the two checkpoints (CP1 at x≈7100,
 *           CP2 at x≈10180) where all three routes meet.
 *   harbour Harbour Approach — crushers, icicles, piston, frostbot.
 *   chase   Harbour Chase — the sprint corridor (finish trigger → arena).
 *   arena   Breakwater Arena — the boss fight floor.
 */
import type {
  LevelJson,
  GemDef,
  HealthDef,
  CheckpointDef,
  HazardDef,
  IcicleDef,
  SpikeDef,
  MachineryDef,
  EnemyDef,
  TriggerDef,
  SignDef,
  DecorDef,
  RouteDef,
  ZoneMarkerDef,
  WaterDef,
  CollapseDef,
} from '../schema';
import { LEVEL_SCHEMA_VERSION } from '../schema';
import type { SegmentDef } from '../../physics/surfaces';
import { Pen, LevelDraft, replay, round2 } from '../authoring';
import { halfpipeSegments } from '../shapes';
import { createRng, hashString } from '../../utilities/rng';

/** Forgiving half-pipe: 20° banks, 403 px wide, 57 px deep (see docs/physics.md). */
const HALFPIPE_OPTS = { lipRadius: 160, bowlRadius: 100, bankLength: 120, bankAngle: Math.PI / 9 } as const;

// ---- pen shape helpers ---------------------------------------------------------

/** Flat → descend θ → flat. */
function drop(p: Pen, r: number, theta: number, len: number): SegmentDef[] {
  return [p.arc(r, theta), p.lineLen(len), p.arc(r, -theta)];
}
/** Flat → rise θ → flat. */
function rise(p: Pen, r: number, theta: number, len: number): SegmentDef[] {
  return [p.arc(r, -theta), p.lineLen(len), p.arc(r, theta)];
}
/** Flat → hill (rise θ, short crest, descend θ) → flat, same y at both ends. */
function hill(p: Pen, r: number, theta: number, len: number): SegmentDef[] {
  return [
    p.arc(r, -theta),
    p.lineLen(len),
    p.arc(r, theta),
    p.lineLen(len),
    p.arc(r, theta),
    p.lineLen(len),
    p.arc(r, -theta),
  ];
}

const ROUTES: RouteDef[] = [
  { id: 'main', label: 'Frostfall Express', colour: '#72C9ED' },
  { id: 'upper', label: 'Glacier Heights', colour: '#B8E7F5' },
  { id: 'lower', label: 'Sapphire Depths', colour: '#29ADC0' },
  { id: 'shared', label: 'Convergence', colour: '#F3FAFC' },
  { id: 'harbour', label: 'Harbour Approach', colour: '#E3A44A' },
  { id: 'chase', label: 'Harbour Chase', colour: '#E8834A' },
  { id: 'arena', label: 'Breakwater Arena', colour: '#F7B27A' },
];

const ZONES: ZoneMarkerDef[] = [
  { x: 0, label: 'Snowy Arrival' },
  { x: 2600, label: 'Frozen Hills' },
  { x: 7350, label: 'Crystal Caverns' },
  { x: 10600, label: 'Glacial Ridge' },
  { x: 16200, label: 'Harbour Approach' },
  { x: 18650, label: 'Harbour Chase' },
  { x: 20600, label: 'Breakwater Arena' },
];

/** Build the complete Frostfall Coast level document. Deterministic. */
export function buildFrostfallCoast(): LevelJson {
  const d = new LevelDraft();
  const hp = halfpipeSegments(HALFPIPE_OPTS);

  // =============================================================================
  // MAIN ROUTE — Frostfall Express
  // =============================================================================
  const p = new Pen(0, 0, 0);
  const snow = { material: 'snow', route: 'main', section: 1 };
  d.chain(p, 'm_snow_a', snow, (q) => [q.flatTo(380)]);
  d.chain(p, 'm_snow_b', snow, (q) => [q.flatTo(840)]);
  // Gap 840..990: the creek inlet (fall in to enter the Sapphire Depths).
  p.place(990, 0, 0);
  d.chain(p, 'm_snow_c', snow, (q) => [q.flatTo(1100), ...hill(q, 140, 0.17, 140), q.flatTo(1640)]);
  d.chain(p, 'm_snow_d', snow, (q) => [q.flatTo(1700), ...drop(q, 150, 0.28, 170), q.flatTo(2400)]);
  d.chain(p, 'm_meadow', snow, (q) => [q.flatTo(2560)]);
  d.chain(p, 'm_climb', snow, (q) => [...rise(q, 160, 0.3, 190), q.flatTo(3350)]);

  // Section 2: ice descent into the first 360° loop and gentle half-pipe.
  const ice2 = { material: 'ice', route: 'main', section: 2 };
  d.chain(p, 'm_ice_a', { ...ice2, next: ['m_loop'] }, (q) => [
    q.flatTo(3460),
    q.arc(140, 0.22),
    q.lineLen(360),
    q.arc(180, 0.1),
    q.lineLen(300),
    q.arc(200, -0.32),
  ]);
  const L0 = { x: p.x, y: p.y };
  d.chain(
    p,
    'm_loop',
    { ...ice2, closed: true, heading: [1, 0], next: ['m_post_loop'], prev: ['m_ice_a'], tags: ['loop'] },
    (q) => [q.arc(40, -Math.PI * 2)],
  );
  p.place(L0.x, L0.y, 0);
  d.chain(p, 'm_post_loop', ice2, (q) => [q.flatTo(L0.x + 170)]);
  d.chain(p, 'm_half', { ...ice2, next: ['m_post_half'], tags: ['halfpipe'] }, (q) => replay(q, hp.segments));
  d.chain(p, 'm_post_half', snow, (q) => [...rise(q, 150, 0.36, 190), q.flatTo(5700)]);
  // Double pool jump: gap 6280..6470, island deck, gap 6660..6840.
  d.chain(p, 'm_approach1a', snow, (q) => [q.lineTo(6280, 95)]);
  p.place(6470, 95, 0);
  d.chain(p, 'm_approach1b', snow, (q) => [q.flatTo(6660)]);

  // ---- Convergence 1 (CP1) -----------------------------------------------------
  p.place(6840, 164, 0);
  d.chain(p, 'sh_cp1', { material: 'snow', route: 'shared' }, (q) => [q.flatTo(7400)]);

  // Section 3: Crystal Caverns (main).
  const cry3 = { material: 'crystal', route: 'main', section: 3 };
  d.chain(p, 's3_m_a', cry3, (q) => [...drop(q, 180, 0.4, 240), q.flatTo(7900)]);
  d.chain(p, 's3_m_b', cry3, (q) => [q.flatTo(8240)]);
  d.chain(p, 'm_bridge', { ...cry3, tags: ['collapsible'] }, (q) => [q.flatTo(8540)]);
  d.chain(p, 's3_m_c', cry3, (q) => [q.flatTo(8700)]);
  d.chain(p, 's3_m_d', cry3, (q) => [...drop(q, 150, 0.3, 120), q.flatTo(9080)]);
  d.chain(p, 's3_m_f', cry3, (q) => [...rise(q, 170, 0.42, 260), q.flatTo(9520)]);
  d.chain(p, 's3_m_g', cry3, (q) => [q.lineTo(9740, 170)]);

  // ---- Convergence 2 (CP2) -----------------------------------------------------
  p.place(9920, 238, 0);
  d.chain(p, 'sh_cp2', { material: 'snow', route: 'shared' }, (q) => [q.flatTo(10540)]);

  // Section 4: Glacial Ridge (main).
  const ice4 = { material: 'ice', route: 'main', section: 4 };
  d.chain(p, 's4_m_a', { ...ice4, next: ['m_loop2'] }, (q) => [
    q.flatTo(10680),
    q.arc(140, 0.24),
    q.lineLen(280),
    q.arc(180, 0.1),
    q.lineLen(260),
    q.arc(200, -0.34),
  ]);
  const L0b = { x: p.x, y: p.y };
  d.chain(
    p,
    'm_loop2',
    { ...ice4, closed: true, heading: [1, 0], next: ['s4_m_post_loop'], prev: ['s4_m_a'], tags: ['loop'] },
    (q) => [q.arc(40, -Math.PI * 2)],
  );
  p.place(L0b.x, L0b.y, 0);
  d.chain(p, 's4_m_post_loop', ice4, (q) => [q.flatTo(L0b.x + 160)]);
  d.chain(p, 's4_m_half', { ...ice4, next: ['s4_m_b'], tags: ['halfpipe'] }, (q) => replay(q, hp.segments));
  const snow4 = { material: 'snow', route: 'main', section: 4 };
  d.chain(p, 's4_m_b', snow4, (q) => [...rise(q, 150, 0.34, 210), q.flatTo(12360)]);
  // Bay 3 gap: 12360..12540 (fall in → stream 3 lake → surface in the bay).
  p.place(12540, 396.65, 0);
  d.chain(p, 's4_m_c', snow4, (q) => [q.flatTo(12840)]);
  d.chain(p, 's4_launch_kicker', snow4, (q) => [q.arc(130, -0.5), q.lineLen(90)]);
  // Landing deck after the kicker gap (40 px wide, a few px below flight path).
  p.place(13021, 396.65, 0);
  d.chain(p, 's4_land1', ice4, (q) => [q.flatTo(13420)]);
  d.chain(p, 's4_mid', snow4, (q) => [q.flatTo(14120)]);
  // Hidden pocket 3: a 52 px-high ice ledge above the ridge floor (jump up to it).
  {
    const pk = new Pen(13480, 344.65, 0);
    d.chain(pk, 's4_pocket', { ...ice4, tags: ['pocket'] }, (q) => [q.flatTo(13610)]);
  }
  d.chain(p, 's4_gap_a', ice4, (q) => [...drop(q, 150, 0.25, 140), q.flatTo(14480)]);
  // Gap 14480..14660: the ridge chasm (fall in → stream 3 lake).
  p.place(14660, 440.6, 0);
  d.chain(p, 's4_gap_b', snow4, (q) => [...rise(q, 160, 0.36, 250), q.flatTo(15320)]);
  d.chain(p, 's4_toharbour', snow4, (q) => [q.lineTo(16200, 164)]);

  // =============================================================================
  // UPPER ROUTE — Glacier Heights
  // =============================================================================
  // Stream 1: entry ramp on the first snow bank, ledges 140-155 px above the coast.
  const uSnow = { material: 'snow', route: 'upper', section: 1 };
  const uIce = { material: 'ice', route: 'upper', section: 1 };
  const u1 = new Pen(470, -46, 0);
  d.chain(u1, 'u1_entry', uSnow, (q) => [q.flatTo(560), ...rise(q, 150, 0.45, 180), q.flatTo(1150)]);
  const ledge = (
    pen: Pen,
    id: string,
    x: number,
    y: number,
    w: number,
    spec: { material: string; route: string; section: number },
  ) => {
    pen.place(x, y, 0);
    d.chain(pen, id, spec, (q) => [q.flatTo(round2(x + w))]);
  };
  ledge(u1, 'u1_p1', 1270, -154, 210, uSnow);
  ledge(u1, 'u1_p2', 1600, -156, 200, uIce);
  ledge(u1, 'u1_p3', 1920, -150, 230, uSnow);
  u1.place(2270, -150, 0);
  d.chain(u1, 'u1_rampdown', uSnow, (q) => [q.flatTo(2300), ...drop(q, 150, 0.3, 170), q.flatTo(2960)]);
  ledge(u1, 'u1_p6', 3080, -86.4, 270, uIce);
  ledge(u1, 'u1_p7', 3470, -84, 250, uSnow);
  ledge(u1, 'u1_p8', 3840, -80, 290, uIce);
  ledge(u1, 'u1_p9', 4255, -72, 255, uSnow);
  ledge(u1, 'u1_p10', 4635, -70, 245, uIce);
  ledge(u1, 'u1_p11', 5005, -68, 275, uSnow);
  ledge(u1, 'u1_p12', 5405, -64, 260, uIce);
  ledge(u1, 'u1_p13', 5790, -58, 250, uSnow);
  u1.place(6040, -58, 0);
  // Gentle run down to x=6700 (stays clear above the main route's two gap jumps), then a steeper
  // final ramp that merges into the start of the CP1 deck.
  d.chain(u1, 'u1_drop', uSnow, (q) => [q.lineTo(6700, 60), q.lineTo(6840, 164)]);

  // Stream 3: ledges above the crystal cavern; the alcove is hidden pocket 1.
  const u3Snow = { material: 'snow', route: 'upper', section: 3 };
  const u3Ice = { material: 'ice', route: 'upper', section: 3 };
  const u3 = new Pen(7460, 110, 0);
  d.chain(u3, 'u3_entry', u3Snow, (q) => [q.flatTo(7550), ...rise(q, 150, 0.45, 170), q.flatTo(8040)]);
  ledge(u3, 'u3_p1', 8160, 6, 240, u3Snow);
  ledge(u3, 'u3_p2', 8520, 4, 200, u3Ice);
  ledge(u3, 'u3_p3', 8840, -2, 180, u3Snow);
  ledge(u3, 'u3_step', 9060, -50, 80, u3Snow);
  ledge(u3, 'u3_alcove', 9200, -96, 160, { material: 'crystal', route: 'upper', section: 3 });
  ledge(u3, 'u3_p4', 9400, -16, 220, u3Snow);
  ledge(u3, 'u3_p5', 9750, -14, 230, u3Ice);
  u3.place(9980, -14, 0);
  d.chain(u3, 'u3_drop', u3Snow, (q) => [q.lineTo(10416, 238)]);

  // Stream 4: long ridge of ledges that glides down onto the harbour floor.
  const u4Snow = { material: 'snow', route: 'upper', section: 4 };
  const u4Ice = { material: 'ice', route: 'upper', section: 4 };
  const u4 = new Pen(10600, 190, 0);
  d.chain(u4, 'u4_entry', u4Snow, (q) => [q.flatTo(10690), ...rise(q, 150, 0.45, 160), q.flatTo(11160)]);
  ledge(u4, 'u4_p1', 11280, 90, 240, u4Snow);
  ledge(u4, 'u4_p2', 11650, 92, 220, u4Ice);
  ledge(u4, 'u4_p3', 12000, 96, 220, u4Snow);
  ledge(u4, 'u4_p4', 12350, 98, 250, u4Snow);
  ledge(u4, 'u4_p5', 12730, 100, 250, u4Ice);
  ledge(u4, 'u4_p6', 13110, 102, 240, u4Snow);
  ledge(u4, 'u4_p7', 13480, 104, 240, u4Snow);
  ledge(u4, 'u4_p8', 13850, 104, 250, u4Ice);
  ledge(u4, 'u4_p9', 14230, 106, 270, u4Snow);
  ledge(u4, 'u4_p10', 14630, 108, 270, u4Ice);
  ledge(u4, 'u4_p11', 15030, 108, 270, u4Snow);
  u4.place(15420, 100, 0);
  d.chain(u4, 'u4_join', u4Snow, (q) => [q.lineTo(16400, 164)]);

  // =============================================================================
  // LOWER ROUTE — Sapphire Depths (swim lakes + seabeds)
  // =============================================================================
  const bed = { material: 'rock', route: 'lower' };
  const lb = new Pen(840, 534, 0);
  // Lake 1 seabed: gentle dunes, always inside water (top of lake y=300, bottom y=664).
  d.chain(lb, 'l_bed_1', { ...bed, section: 1, next: ['sh_cp1'] }, (q) => [
    q.lineTo(1500, 534),
    q.lineTo(2100, 524),
    q.lineTo(2700, 532),
    q.lineTo(3400, 516),
    q.lineTo(4000, 524),
    q.lineTo(4700, 522),
    q.lineTo(5400, 530),
    q.lineTo(6100, 520),
    q.flatTo(6840),
  ]);
  lb.place(8240, 534, 0);
  d.chain(lb, 'l_bed_2', { ...bed, section: 3, next: ['sh_cp2'] }, (q) => [
    q.lineTo(9000, 522),
    q.lineTo(9500, 528),
    q.flatTo(9920),
  ]);
  lb.place(12360, 640, 0);
  // Lake 3 is the deep one: water top y=500, seabed around y=640 (inside water bottom 664).
  d.chain(lb, 'l_bed_3', { ...bed, section: 4, next: ['s4_m_c'] }, (q) => [
    q.lineTo(13300, 632),
    q.lineTo(13900, 648),
    q.lineTo(14500, 636),
    q.flatTo(14660),
  ]);

  const floor = (chainId: string, x: number): number => round2(d.atX(chainId, x).y);
  const pos = (chainId: string, x: number, lift = 0): { x: number; y: number } => {
    const s = d.atX(chainId, x, lift);
    return { x: round2(s.x), y: round2(s.y) };
  };

  // =============================================================================
  // HARBOUR, CHASE AND ARENA
  // =============================================================================
  const harbour = (material: string) => ({ material, route: 'harbour' });
  const p2 = new Pen(16200, 164, 0);
  d.chain(p2, 'h_floor_a', harbour('rock'), (q) => [q.flatTo(16600)]);
  d.chain(p2, 'h_floor_u', harbour('rock'), (q) => [q.flatTo(17050)]);
  d.chain(p2, 'h_floor_b', harbour('rock'), (q) => [q.lineTo(17800, 176)]);
  d.chain(p2, 'h_floor_c', harbour('rock'), (q) => [q.flatTo(18650)]);
  const chase = { material: 'rock', route: 'chase' };
  d.chain(p2, 'ch_floor_a', chase, (q) => [q.lineTo(19600, 186)]);
  d.chain(p2, 'ch_floor_b', chase, (q) => [q.lineTo(20600, 194)]);
  d.chain(p2, 'ar_floor', { material: 'rock', route: 'arena' }, (q) => [q.flatTo(21260)]);

  // =============================================================================
  // CEILINGS (icicle anchors, drawn right-to-left so the playable side faces down)
  // =============================================================================
  const ceil = (id: string, x0: number, x1: number, y: number, material: string, route: string) => {
    const c = new Pen(x0, y, Math.PI);
    d.chain(c, id, { material, route, tags: ['ceiling'] }, (q) => [q.lineTo(x1, y)]);
  };
  ceil('s3_ceil_a', 9040, 8580, 130, 'crystal', 'main');
  ceil('h_ceil_a', 17760, 17420, 86, 'rock', 'harbour');

  // =============================================================================
  // SOLIDS — water walls, pillars, arena wall, piston base
  // =============================================================================
  // Stream 1
  d.box('w1_wall_inlet_l', 816, 12, 840, 694, 'rock', ['water-wall']);
  d.box('w1_wall_shaft_r', 990, 12, 1014, 312, 'rock', ['water-wall']);
  d.box('w1_wall_pool2_l', 6256, 110, 6280, 312, 'rock', ['water-wall']);
  d.box('w1_wall_island_l', 6470, 110, 6494, 312, 'rock', ['water-wall']);
  d.box('w1_wall_bay_r', 6840, 178, 6864, 694, 'rock', ['water-wall']);
  // Stream 2
  d.box('w2_wall_entry_l', 8216, 292, 8240, 694, 'rock', ['water-wall']);
  d.box('w2_wall_entry_r', 8540, 292, 8564, 412, 'rock', ['water-wall']);
  d.box('w2_wall_bay_r', 9920, 252, 9944, 694, 'rock', ['water-wall']);
  // Stream 3
  d.box('w3_wall_bay_r', 12540, 410.65, 12564, 694, 'rock', ['water-wall']);
  d.box('w3_wall_entry_l', 14456, 461.6, 14480, 512, 'rock', ['water-wall']);
  d.box('w3_wall_entry_r', 14660, 461.6, 14684, 694, 'rock', ['water-wall']);
  // Underwater ruins (pillars rise from the seabed) and the hanging wall that hides pocket 2.
  const pillar = (id: string, chainId: string, x: number, w: number, height: number): void => {
    const bedY = floor(chainId, x + w / 2);
    d.box(id, x, round2(bedY - height), x + w, round2(bedY + 24), 'rock', ['ruin']);
  };
  pillar('ruin_p1', 'l_bed_1', 2084, 32, 120);
  pillar('ruin_p2', 'l_bed_1', 3764, 32, 140);
  pillar('ruin_p3', 'l_bed_1', 5064, 32, 96);
  pillar('ruin_p4', 'l_bed_2', 8700, 32, 110);
  pillar('ruin_p5', 'l_bed_2', 9348, 32, 130);
  pillar('ruin_p6', 'l_bed_3', 13100, 32, 120);
  pillar('ruin_p7', 'l_bed_3', 13900, 32, 100);
  // Hanging rock wall from the lake ceiling (300) down to y=468: swim under it to find pocket 2.
  d.box('pocket2_wall', 4400, 300, 4424, 468, 'rock', ['pocket-wall']);
  // Arena right wall + piston base on the harbour.
  d.box('arena_wall_r', 21260, 80, 21280, 194, 'metal', ['arena-wall']);
  d.box('piston_base', 18190, 124, 18220, 176, 'metal', ['machinery-base']);

  // =============================================================================
  // WATER
  // =============================================================================
  const water: WaterDef[] = [
    { id: 'w1_inlet', x: 840, y: 12, w: 150, h: 652, tags: ['stream1'] },
    { id: 'w1_pool2', x: 6280, y: 110, w: 190, h: 554, tags: ['stream1'] },
    { id: 'w1_lake', x: 840, y: 300, w: 6000, h: 364, tags: ['stream1', 'lake'] },
    { id: 'w1_bay', x: 6660, y: 150, w: 180, h: 514, tags: ['stream1', 'bay'] },
    { id: 'w2_entry', x: 8240, y: 292, w: 300, h: 372, tags: ['stream2'] },
    { id: 'w2_lake', x: 8240, y: 400, w: 1680, h: 264, tags: ['stream2', 'lake'] },
    { id: 'w2_bay', x: 9740, y: 224, w: 180, h: 440, tags: ['stream2', 'bay'] },
    { id: 'w3_entry', x: 14480, y: 461.6, w: 180, h: 202.4, tags: ['stream3'] },
    { id: 'w3_lake', x: 12360, y: 500, w: 2300, h: 164, tags: ['stream3', 'lake'] },
    { id: 'w3_bay', x: 12360, y: 382.65, w: 180, h: 281.35, tags: ['stream3', 'bay'] },
  ];

  // =============================================================================
  // LOOKUPS on compiled geometry
  // =============================================================================
  // =============================================================================
  // GEMS
  // =============================================================================
  const gems: GemDef[] = [];
  let gemCount = 0;
  const addGem = (x: number, y: number): void => {
    gemCount += 1;
    gems.push({ id: `g${String(gemCount).padStart(3, '0')}`, x: round2(x), y: round2(y) });
  };
  /** Gems following a chain's surface between world x0 and x1, lifted `lift` px. */
  const gemLine = (chainId: string, x0: number, x1: number, n: number, lift = 24): void => {
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      const pt = pos(chainId, x0 + (x1 - x0) * t, lift);
      addGem(pt.x, pt.y);
    }
  };
  /** Gems along a chain at arc-length s (for loops and half-pipes). */
  const gemS = (chainId: string, s: number, lift = 24): void => {
    const pt = d.at(chainId, s, lift);
    addGem(pt.x, pt.y);
  };
  /** Gems in an arc between two points, bulging upward by `peak` px. */
  const gemArc = (x0: number, y0: number, x1: number, y1: number, n: number, peak: number): void => {
    for (let i = 0; i < n; i++) {
      const t = (i + 1) / (n + 1);
      addGem(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - peak * 4 * t * (1 - t));
    }
  };

  // Main route — section 1
  gemLine('m_snow_a', 220, 360, 2);
  gemArc(862, -30, 968, -30, 4, 44);
  gemLine('m_snow_c', 1020, 1630, 9);
  gemLine('m_snow_d', 1720, 1900, 3);
  gemLine('m_snow_d', 2020, 2380, 3);
  gemLine('m_meadow', 2440, 2540, 2);
  gemLine('m_climb', 2880, 3320, 4);
  gemLine('m_ice_a', 3380, 3450, 1);
  gemLine('m_ice_a', 3520, 4190, 8);
  // Three gems inside each loop (around the inside of the top arc).
  {
    const ring = (cx: number, cy: number, r: number, angles: number[]): void => {
      for (const a of angles) addGem(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    };
    // Loop 1 centre (L0.x, L0.y - 40); inner radius 40 -> gems at radius 31.
    ring(L0.x, L0.y - 40, 31, [-Math.PI / 2, -Math.PI / 2 - 0.9, -Math.PI / 2 - 1.8]);
    ring(L0b.x, L0b.y - 40, 31, [-Math.PI / 2, -Math.PI / 2 - 0.9, -Math.PI / 2 - 1.8]);
  }
  gemLine('m_post_loop', 4290, 4370, 2);
  for (const s of [70, 130, 210, 290, 350]) gemS('m_half', s, 26);
  gemLine('m_post_half', 4900, 5080, 3);
  gemLine('m_post_half', 5180, 5680, 3);
  gemLine('m_approach1a', 5850, 6250, 3);
  gemArc(6300, 40, 6450, 60, 4, 40);
  gemLine('m_approach1b', 6520, 6620, 1);
  gemArc(6680, 44, 6826, 110, 4, 30);

  // Main route — section 3
  gemLine('sh_cp1', 6890, 7030, 2);
  gemLine('sh_cp1', 7220, 7380, 2);
  gemLine('s3_m_a', 7500, 7740, 4);
  gemLine('s3_m_b', 7860, 8220, 4);
  gemLine('m_bridge', 8280, 8500, 3);
  gemLine('s3_m_c', 8650, 8690, 1);
  gemLine('s3_m_d', 8720, 8880, 3, 28);
  gemLine('s3_m_f', 9140, 9500, 5);
  gemLine('s3_m_g', 9570, 9720, 2);
  gemArc(9760, 96, 9900, 150, 4, 40);

  // Main route — section 4
  gemLine('sh_cp2', 9945, 10080, 2);
  gemLine('sh_cp2', 10260, 10520, 3);
  gemLine('s4_m_a', 10720, 11340, 6);
  gemLine('s4_m_post_loop', 11400, 11490, 1);
  for (const s of [70, 140, 210, 280, 350]) gemS('s4_m_half', s, 26);
  gemLine('s4_m_b', 11970, 12300, 4);
  gemArc(12380, 300, 12526, 362, 4, 32);
  gemLine('s4_m_c', 12600, 12760, 2);
  gemS('s4_launch_kicker', 90, 24);
  gemS('s4_launch_kicker', 160, 24);
  gemArc(12995, 292, 13115, 322, 3, 42);
  gemLine('s4_land1', 13170, 13400, 3);
  gemLine('s4_pocket', 13510, 13590, 3, 18);
  gemLine('s4_mid', 13660, 13980, 4);
  gemLine('s4_mid', 14110, 14110, 1);
  gemLine('s4_gap_a', 14200, 14460, 3);
  gemArc(14500, 398, 14640, 398, 3, 26);
  gemLine('s4_gap_b', 14690, 14800, 2);
  gemLine('s4_gap_b', 14970, 15260, 3);
  gemLine('s4_toharbour', 15420, 16150, 5);

  // Upper route — stream 1
  gemLine('u1_entry', 500, 550, 1, 20);
  gemArc(560, -60, 700, -130, 3, 26);
  gemLine('u1_entry', 800, 1120, 3);
  gemLine('u1_p1', 1300, 1450, 2);
  gemArc(1480, -170, 1600, -172, 2, 26);
  gemLine('u1_p2', 1640, 1770, 2);
  gemArc(1800, -166, 1920, -160, 2, 26);
  gemLine('u1_p3', 1950, 2120, 2);
  gemArc(2150, -160, 2270, -160, 2, 26);
  gemLine('u1_rampdown', 2320, 2500, 2, 22);
  gemLine('u1_rampdown', 2620, 2930, 3);
  gemLine('u1_p6', 3100, 3330, 2);
  gemArc(3350, -96, 3470, -94, 2, 26);
  gemLine('u1_p7', 3500, 3690, 2);
  gemArc(3720, -90, 3840, -90, 2, 26);
  gemLine('u1_p8', 3870, 4100, 2);
  gemArc(4130, -82, 4255, -82, 2, 24);
  gemLine('u1_p9', 4290, 4480, 2);
  gemArc(4510, -80, 4635, -80, 2, 24);
  gemLine('u1_p10', 4670, 4850, 2);
  gemArc(4880, -78, 5005, -78, 2, 24);
  gemLine('u1_p11', 5040, 5250, 2);
  gemArc(5280, -74, 5405, -74, 2, 24);
  gemLine('u1_p12', 5440, 5640, 2);
  gemArc(5665, -68, 5790, -64, 2, 24);
  gemLine('u1_p13', 5820, 6010, 2);
  gemLine('u1_drop', 6300, 6700, 2, 22);

  // Upper route — stream 3
  gemArc(7650, 108, 7900, -6, 3, 26);
  gemLine('u3_p1', 8200, 8370, 2);
  gemArc(8400, -8, 8520, -10, 2, 24);
  gemLine('u3_p2', 8550, 8690, 2);
  gemArc(8720, -14, 8840, -16, 2, 24);
  gemLine('u3_p3', 8870, 8990, 2);
  gemArc(9020, -26, 9060, -64, 2, 14);
  gemLine('u3_step', 9080, 9120, 1, 18);
  gemArc(9140, -60, 9200, -112, 2, 12);
  gemLine('u3_alcove', 9230, 9330, 3, 18);
  gemArc(9360, -110, 9400, -34, 2, 10);
  gemLine('u3_p4', 9440, 9580, 2);
  gemArc(9620, -30, 9700, -28, 2, 22);
  gemLine('u3_p5', 9780, 9940, 2);
  gemLine('u3_drop', 10020, 10300, 3, 22);

  // Upper route — stream 4
  gemLine('u4_entry', 10630, 10680, 1, 20);
  gemArc(10690, 176, 10830, 110, 3, 24);
  gemLine('u4_entry', 10940, 11120, 2);
  gemLine('u4_p1', 11310, 11490, 2);
  gemArc(11520, 76, 11650, 78, 2, 24);
  gemLine('u4_p2', 11680, 11840, 2);
  gemArc(11870, 82, 12000, 84, 2, 24);
  gemLine('u4_p3', 12030, 12190, 2);
  gemArc(12220, 84, 12350, 86, 2, 24);
  gemLine('u4_p4', 12380, 12570, 2);
  gemArc(12600, 86, 12730, 88, 2, 24);
  gemLine('u4_p5', 12760, 12950, 2);
  gemArc(12980, 88, 13110, 90, 2, 24);
  gemLine('u4_p6', 13140, 13320, 2);
  gemArc(13350, 90, 13480, 92, 2, 24);
  gemLine('u4_p7', 13510, 13690, 2);
  gemArc(13720, 92, 13850, 92, 2, 24);
  gemLine('u4_p8', 13880, 14070, 2);
  gemArc(14100, 92, 14230, 94, 2, 24);
  gemLine('u4_p9', 14260, 14470, 2);
  gemArc(14500, 94, 14630, 96, 2, 24);
  gemLine('u4_p10', 14660, 14870, 2);
  gemArc(14930, 96, 15030, 96, 2, 24);
  gemLine('u4_p11', 15060, 15270, 2);
  gemLine('u4_join', 15500, 16300, 4, 22);

  // Lower route — stream 1: gems down the inlet shaft, lanes above the lake bed, the hidden pocket and up the bay.
  for (let i = 0; i < 8; i++) addGem(884 + (i % 2) * 46, 80 + i * 55);
  for (let i = 0; i < 8; i++)
    addGem(1300 + i * 300, floor('l_bed_1', 1300 + i * 300) - (i % 2 === 0 ? 150 : 100));
  for (let i = 0; i < 6; i++)
    addGem(3000 + i * 380, floor('l_bed_1', 3000 + i * 380) - (i % 2 === 0 ? 120 : 70));
  addGem(4460, 506);
  addGem(4510, 494);
  addGem(4560, 506);
  for (let i = 0; i < 5; i++)
    addGem(5700 + i * 150, floor('l_bed_1', 5700 + i * 150) - (i % 2 === 0 ? 130 : 80));
  for (let i = 0; i < 6; i++) addGem(6720 + (i % 2) * 40, 300 - i * 32);
  // Lower route — stream 2
  for (let i = 0; i < 6; i++) addGem(8320 + (i % 2) * 70, 330 + i * 42);
  for (let i = 0; i < 5; i++)
    addGem(8650 + i * 200, Math.max(414, floor('l_bed_2', 8650 + i * 200) - (i % 2 === 0 ? 130 : 80)));
  for (let i = 0; i < 4; i++) addGem(9300 + i * 120, floor('l_bed_2', 9300 + i * 120) - 60);
  for (let i = 0; i < 4; i++) addGem(9800 + (i % 2) * 35, 380 - i * 42);
  // Lower route — stream 3
  for (let i = 0; i < 6; i++) addGem(14520 + (i % 2) * 60, 520 + i * 18);
  for (let i = 0; i < 6; i++)
    addGem(13300 + i * 180, floor('l_bed_3', 13300 + i * 180) - (i % 2 === 0 ? 120 : 70));
  for (let i = 0; i < 4; i++) addGem(12385 + (i % 2) * 40, 560 - i * 40);

  // =============================================================================
  // HEALTH, CHECKPOINTS
  // =============================================================================
  const health: HealthDef[] = [
    { id: 'hp_alcove', ...pos('u3_alcove', 9290, 18) },
    { id: 'hp_pocket2', x: 4520, y: 500 },
    { id: 'hp_ridge', ...pos('s4_pocket', 13855, 18) },
    { id: 'hp_harbour', ...pos('h_floor_c', 18300, 20) },
  ];
  const checkpoints: CheckpointDef[] = [
    { id: 'cp1', x: 7100, y: floor('sh_cp1', 7100), order: 1 },
    { id: 'cp2', x: 10200, y: floor('sh_cp2', 10200), order: 2 },
  ];

  // =============================================================================
  // HAZARDS
  // =============================================================================
  const hazards: HazardDef[] = [];
  const spikes = (id: string, chainId: string, x: number, w: number, h = 12): SpikeDef => {
    const y = round2(floor(chainId, x + w / 2) - h + 2);
    const def: SpikeDef = { id, type: 'spikes', x: round2(x), y, w, h };
    hazards.push(def);
    return def;
  };
  spikes('sp_cavern', 's3_m_c', 8598, 30);
  spikes('sp_harbour', 'h_floor_b', 17588, 34);
  spikes('sp_chase', 'ch_floor_b', 19830, 32);
  const icicle = (id: string, x: number, ceilY: number, floorY: number): IcicleDef => {
    const def: IcicleDef = {
      id,
      type: 'icicle',
      x: round2(x),
      y: round2(ceilY),
      drop: round2(floorY - ceilY - 16),
      telegraph: 0.9,
      exposed: 1.0,
      regrow: 2.6,
      triggerRange: 110,
    };
    hazards.push(def);
    return def;
  };
  icicle('ic_a', 8740, 130, floor('s3_m_d', 8740));
  icicle('ic_b', 8810, 130, floor('s3_m_d', 8810));
  icicle('ic_c', 8880, 130, floor('s3_m_d', 8880));
  icicle('ic_d', 8950, 130, floor('s3_m_d', 8950));
  icicle('ic_e', 17500, 86, floor('h_floor_b', 17500));
  icicle('ic_f', 17576, 86, floor('h_floor_b', 17576));
  const crusher = (
    id: string,
    chainId: string,
    x: number,
    period: number,
    phase: number,
    range = 56,
  ): MachineryDef => {
    const w = 32;
    const h = 42;
    const fy = floor(chainId, x);
    const def: MachineryDef = {
      id,
      type: 'machinery',
      x: round2(x - w / 2),
      y: round2(fy - h - range),
      w,
      h,
      axis: 'y',
      range,
      period,
      phase,
    };
    hazards.push(def);
    return def;
  };
  crusher('cr_h1', 'h_floor_a', 16520, 2.0, 0.0);
  crusher('cr_h2', 'h_floor_u', 16700, 2.0, 0.0);
  crusher('cr_h3', 'h_floor_u', 16870, 2.0, 0.5);
  crusher('cr_h4', 'h_floor_b', 17320, 1.8, 0.25);
  crusher('cr_h5', 'h_floor_b', 17480, 1.8, 0.75);
  crusher('cr_r1', 's4_mid', 14020, 2.2, 0.0);
  crusher('cr_r2', 's4_mid', 14210, 2.2, 0.5);
  crusher('cr_c1', 'ch_floor_a', 19120, 1.9, 0.0, 52);
  crusher('cr_c2', 'ch_floor_a', 19440, 1.9, 0.45, 52);
  crusher('cr_c3', 'ch_floor_b', 19950, 1.8, 0.2, 52);
  crusher('cr_c4', 'ch_floor_b', 20300, 1.8, 0.7, 52);
  // Horizontal piston on the harbour (sweeps low along the floor).
  {
    const fy = floor('h_floor_c', 18230);
    const def: MachineryDef = {
      id: 'pi_h1',
      type: 'machinery',
      x: 18220,
      y: round2(fy - 24),
      w: 34,
      h: 24,
      axis: 'x',
      range: 84,
      period: 2.2,
      phase: 0.25,
    };
    hazards.push(def);
  }

  // =============================================================================
  // PLATFORMS (dynamic; only platforms with a chain are used in this level — none)
  // =============================================================================
  const collapsibles: CollapseDef[] = [{ id: 'c_bridge', chain: 'm_bridge', delay: 0.55, respawn: 3.5 }];

  // =============================================================================
  // ENEMIES
  // =============================================================================
  const enemies: EnemyDef[] = [
    // Frostbots patrol ledges.
    { id: 'fb_cavern', type: 'frostbot', x: 8070, y: floor('s3_m_b', 8070), range: 120, speed: 55 },
    { id: 'fb_chase', type: 'frostbot', x: 20060, y: floor('ch_floor_b', 20060), range: 100, speed: 60 },
    { id: 'fb_heights', type: 'frostbot', x: 5140, y: -68, range: 100, speed: 50 },
    // Snowhoppers telegraph and hop.
    {
      id: 'sh_cavern',
      type: 'snowhopper',
      x: 8995,
      y: floor('s3_m_d', 8995),
      range: 60,
      hopHeight: 46,
      hopPeriod: 1.6,
    },
    {
      id: 'sh_ridge',
      type: 'snowhopper',
      x: 13860,
      y: floor('s4_mid', 13860),
      range: 70,
      hopHeight: 50,
      hopPeriod: 1.5,
    },
    {
      id: 'sh_gap',
      type: 'snowhopper',
      x: 14800,
      y: floor('s4_gap_b', 14800),
      range: 80,
      hopHeight: 48,
      hopPeriod: 1.7,
    },
    {
      id: 'sh_harbour',
      type: 'snowhopper',
      x: 18420,
      y: floor('h_floor_c', 18420),
      range: 95,
      hopHeight: 46,
      hopPeriod: 1.4,
    },
    // Aqua Bots patrol the lakes and charge when they spot a swimmer.
    { id: 'ab_1', type: 'aquabot', x: 2600, y: 398, range: 170, speed: 70, axis: 'x' },
    { id: 'ab_2', type: 'aquabot', x: 5620, y: 400, range: 150, speed: 75, axis: 'x' },
    { id: 'ab_3', type: 'aquabot', x: 9030, y: 458, range: 160, speed: 75, axis: 'x' },
    { id: 'ab_4', type: 'aquabot', x: 13720, y: 574, range: 180, speed: 75, axis: 'x' },
  ];

  // =============================================================================
  // TRIGGERS, SIGNS
  // =============================================================================
  const triggers: TriggerDef[] = [
    { id: 'finish', type: 'finish', x: 18650 },
    { id: 'arena', type: 'arena', x: 20600 },
    { id: 'h_move', type: 'hint', x: 90, text: '← → to roll, JUMP to leap, SLIDE for speed' },
    { id: 'h_heights', type: 'hint', x: 470, text: 'Jump onto the high ramp to take Glacier Heights' },
    { id: 'h_creek', type: 'hint', x: 790, text: 'Leap the creek or dive in for the Sapphire Depths' },
    { id: 'h_slide', type: 'hint', x: 1180, text: 'Ice is slick! Hold SLIDE while moving to go fast' },
    {
      id: 'h_loop1',
      type: 'hint',
      x: 3960,
      text: 'Hit the loop fast! If you stall, roll back and charge again',
    },
    {
      id: 'h_half1',
      type: 'hint',
      x: 4300,
      text: 'Half-pipe! Carry speed through the bowl to pop out the far side',
    },
    {
      id: 'h_pools',
      type: 'hint',
      x: 6150,
      text: 'Swim the bay: hold ↑ to float up, then JUMP at the surface to leap out',
    },
    { id: 'h_cp1', type: 'hint', x: 6900, text: 'Checkpoint! Crystal Caverns: climb high or dive low' },
    { id: 'h_heights3', type: 'hint', x: 7340, text: 'Jump onto the ramp ahead to climb Glacier Heights' },
    { id: 'h_bridge', type: 'hint', x: 8150, text: 'Crystal bridges crack under your feet — keep moving!' },
    { id: 'h_icicles', type: 'hint', x: 8660, text: 'Icicles shake before they fall. Watch the ceiling' },
    {
      id: 'h_bay2',
      type: 'hint',
      x: 9620,
      text: 'Swim the bay: hold ↑ to reach the surface, JUMP to leap out, keep holding →',
    },
    {
      id: 'h_cp2',
      type: 'hint',
      x: 10250,
      text: 'Checkpoint! Glacial Ridge: loop, half-pipe and cliffs ahead',
    },
    {
      id: 'h_heights4',
      type: 'hint',
      x: 10560,
      text: 'Jump onto the ramp to climb the ridge, or ride the ice down',
    },
    { id: 'h_ledge', type: 'hint', x: 13520, text: 'A hidden ledge — jump up to reach it' },
    {
      id: 'h_sunset',
      type: 'hint',
      x: 16260,
      text: 'Harbour Approach. Mind the crushers and the sunset sprint',
    },
    { id: 'h_chase', type: 'hint', x: 18620, text: 'Run! Something big is on the ice behind you' },
  ];
  const signAt = (id: string, chainId: string, x: number, text: string): SignDef => {
    const pt = pos(chainId, x, 0);
    return { id, x: pt.x, y: pt.y, text };
  };
  const signs: SignDef[] = [
    signAt('sg_start', 'm_snow_a', 250, 'Frostfall Coast →'),
    signAt('sg_heights', 'm_snow_b', 560, 'Glacier Heights ↑ jump the ramp'),
    signAt('sg_creek', 'm_snow_b', 720, 'Sapphire Depths ↓ leap or dive'),
    signAt('sg_ice', 'm_snow_c', 1085, 'Ice! Hold SLIDE to slide'),
    signAt('sg_loop1', 'm_ice_a', 3400, 'Loop! Carry speed →'),
    signAt('sg_half', 'm_post_loop', 4300, 'Half-pipe'),
    signAt('sg_cp1a', 'sh_cp1', 6900, 'Checkpoint 1'),
    signAt('sg_heights3', 'sh_cp1', 7320, 'Glacier Heights ↑'),
    signAt('sg_cavern', 's3_m_b', 7900, 'Crystal Caverns'),
    signAt('sg_bay2', 's3_m_g', 9560, 'Sapphire Depths: leap or dive'),
    signAt('sg_cp2', 'sh_cp2', 9960, 'Checkpoint 2'),
    signAt('sg_ridge', 'sh_cp2', 10430, 'Glacial Ridge →'),
    signAt('sg_heights4', 'sh_cp2', 10560, 'Glacier Heights ↑ jump the ramp'),
    signAt('sg_harbour', 'h_floor_a', 16300, 'Harbour Approach'),
    signAt('sg_breakwater', 'h_floor_c', 17920, 'Breakwater →'),
    signAt('sg_arena', 'ar_floor', 20660, 'Breakwater Arena'),
  ];

  // =============================================================================
  // DECOR — auto-dressed per chain plus hand-placed set pieces
  // =============================================================================
  const decor: DecorDef[] = [];
  let decorCount = 0;
  const addDecor = (
    kind: string,
    x: number,
    y: number,
    opts: { scale?: number; flip?: boolean; layer?: 'back' | 'front' } = {},
  ): void => {
    decorCount += 1;
    const def: DecorDef = {
      id: `deco${String(decorCount).padStart(3, '0')}`,
      kind,
      x: round2(x),
      y: round2(y),
    };
    if (opts.scale !== undefined) def.scale = opts.scale;
    if (opts.flip !== undefined) def.flip = opts.flip;
    if (opts.layer !== undefined) def.layer = opts.layer;
    decor.push(def);
  };
  const skip = new Set(['m_loop', 'm_loop2', 'a', 's3_ceil_a', 'h_ceil_a', 'l_bed_1', 'l_bed_2', 'l_bed_3']);
  for (const def of d.chains) {
    if (skip.has(def.id) || (def.tags && (def.tags.includes('ceiling') || def.tags.includes('halfpipe'))))
      continue;
    if (def.closed) continue;
    const chain = d.compiled().get(def.id);
    if (!chain) continue;
    const rng = createRng(hashString(def.id) ^ 0x5eed);
    let s = rng.range(50, 130);
    while (s < chain.length - 30) {
      const sample = d.at(def.id, s, 0);
      let kind = 'snow_tuft';
      const route = def.route;
      const mat = def.material;
      if (route === 'lower') {
        kind = rng.next() < 0.5 ? 'crystal_flower' : 'ruin_pillar';
      } else if (route === 'harbour' || route === 'chase' || route === 'arena') {
        const r = rng.next();
        kind = r < 0.4 ? 'crate' : r < 0.72 ? 'lamp' : 'banner';
      } else if (mat === 'crystal' || route === 'upper') {
        const r = rng.next();
        kind = r < 0.45 ? 'crystal_cluster' : r < 0.75 ? 'snow_tuft' : 'spire';
      } else if (mat === 'ice') {
        kind = rng.next() < 0.6 ? 'spire' : 'snow_tuft';
      } else {
        const r = rng.next();
        kind = r < 0.55 ? 'snow_tuft' : r < 0.85 ? 'spire' : 'colony';
      }
      // Keep the running surface readable: small props only on playable decks.
      if (sample.tx < 0.3) kind = 'snow_tuft';
      addDecor(kind, sample.x, sample.y, {
        flip: rng.next() < 0.5,
        scale: kind === 'crystal_cluster' || kind === 'spire' ? round2(rng.range(0.8, 1.35)) : undefined,
      });
      s += rng.range(120, 210);
    }
  }
  // Set pieces (layer 'back' = drawn behind terrain where supported).
  addDecor('frozen_fall', 262, -6, { scale: 1.6, layer: 'back' });
  addDecor('arch', 1350, 12, { scale: 1.5 });
  addDecor('colony', 2080, 0, { scale: 1.25 });
  addDecor('frozen_fall', 5240, 0, { scale: 1.3, layer: 'back' });
  addDecor('ruin_arch', 3050, 532, { scale: 1.4 });
  addDecor('ruin_arch', 9080, 530, { scale: 1.3 });
  addDecor('ruin_arch', 13560, 532, { scale: 1.3 });
  addDecor('crane', 16450, 164, { scale: 1.4 });
  addDecor('crane', 17220, 170, { scale: 1.2, flip: true });
  addDecor('beacon', 16040, 150, { scale: 1.6, layer: 'back' });
  addDecor('crane', 18060, 176, { scale: 1.5 });
  addDecor('banner', 20680, 194, { scale: 1.4 });
  addDecor('banner', 21220, 194, { scale: 1.4, flip: true });
  for (const px of [2084, 3764, 5064, 8700, 9348, 13100, 13900])
    addDecor('ruin_pillar', px + 16, px < 3000 ? 524 : 540, { scale: 0.9 });
  // Water surface sparkles / glow markers at the three bays (layer back).
  addDecor('beacon', 7000, 164, { scale: 0.7, layer: 'back' });
  addDecor('beacon', 10120, 238, { scale: 0.7, layer: 'back' });
  addDecor('beacon', 12740, 396.65, { scale: 0.7, layer: 'back' });

  // =============================================================================
  // ASSEMBLE
  // =============================================================================
  const level: LevelJson = {
    schemaVersion: LEVEL_SCHEMA_VERSION,
    id: 'frostfall-coast',
    title: 'Frostfall Coast',
    music: 'frostfall',
    contentVersion: '2026.12.29-1',
    bounds: { minX: -200, minY: -900, maxX: 21800, maxY: 600, deathY: 820 },
    spawn: { x: 60, y: 0, facing: 1 },
    routes: ROUTES,
    zones: ZONES,
    parallax: { palette: 'coast', sunsetX0: 15400, sunsetX1: 17600, cavernX0: 7300, cavernX1: 10150 },
    arena: { x0: 20630, x1: 21250, floorY: 194, chaseStartX: 18650, arenaTriggerX: 20600, chaseTopY: 30 },
    chains: d.chains,
    solids: d.solids,
    water,
    gems,
    health,
    checkpoints,
    hazards,
    enemies,
    collapsibles,
    platforms: [],
    triggers,
    signs,
    decor,
    notes:
      'Frostfall Coast: main Frostfall Express / upper Glacier Heights / lower Sapphire Depths, converging at CP1 (x≈7100) and CP2 (x≈10200), then Harbour Approach, Harbour Chase and the Breakwater Arena boss.',
  };
  return level;
}

export { HALFPIPE_OPTS };
