/**
 * Physics lab (developer-only playground, `?lab=1` in dev builds).
 *
 * A compact strip that exercises every terrain feature in the game:
 * flat snow start, a ramp up to a plateau, a drop into a water pool with a bay
 * exit onto the right bank, then an ice run-up, a half-pipe, more ice and a
 * full loop with a run-out. It is emitted to `src/levels/lab/lab.json` by
 * `npm run levels:build`.
 */
import { Pen, LevelDraft } from '../authoring';
import { halfpipeSegments, loopSegments } from '../shapes';
import { LEVEL_SCHEMA_VERSION, type DecorDef, type GemDef, type LevelJson } from '../schema';
import type { ChainDef, SegmentDef } from '../../physics/surfaces';
import type { SolidDef } from '../../physics/collision';

/** Half-pipe tuned for the lab (low 20 degree banks so every entry speed exits). */
export const LAB_HALFPIPE = { lipRadius: 160, bowlRadius: 100, bankLength: 120, bankAngle: Math.PI / 9 };
/** Loop geometry: sits on the flat ice, centre one radius above the ground. */
export const LAB_LOOP = { cx: 2360, cy: -40, r: 40 };
/** X where the lab half-pipe starts. */
export const LAB_HALF_X = 900;

/** Append a segment list drawn from local (0,0,heading 0) at (ox, oy) heading 0. */
function replayLocal(pen: Pen, ox: number, oy: number, segs: readonly SegmentDef[]): SegmentDef[] {
  const out: SegmentDef[] = [];
  for (const seg of segs) {
    if ('line' in seg) out.push(pen.lineTo(ox + seg.line[0], oy + seg.line[1]));
    else out.push(pen.arc(seg.arc.r, seg.arc.sweep));
  }
  return out;
}

export function buildLab(): LevelJson {
  const d = new LevelDraft();
  const snow = { material: 'snow', route: 'lab' } as const;
  const ice = { material: 'ice', route: 'lab' } as const;
  const rock = { material: 'rock', route: 'lab' } as const;

  // --- Flat snow start, ramp up, plateau, drop ---------------------------------
  const p = new Pen(0, 0, 0);
  d.chain(p, 'lab_flat', { ...snow, section: 1 }, (q) => [q.lineTo(360, 0)]);
  d.chain(p, 'lab_ramp', { ...snow, section: 1 }, (q) => [q.arc(400, -0.145), q.lineTo(520, -58.5)]);
  d.chain(p, 'lab_plateau', { ...snow, section: 1 }, (q) => [q.lineTo(600, -58.5), q.lineTo(700, 0)]);
  d.chain(p, 'lab_ice1', { ...ice, section: 1, next: ['lab_half'] }, (q) => [q.lineTo(LAB_HALF_X, 0)]);

  // --- Half-pipe (enters at x=900, exits ~1321.5) -------------------------------
  const hpPen = new Pen(LAB_HALF_X, 0, 0);
  const hp = halfpipeSegments(LAB_HALFPIPE);
  d.chain(
    hpPen,
    'lab_half',
    { ...snow, section: 1, tags: ['halfpipe'], next: ['lab_post'], prev: ['lab_ice1'] },
    (q) => replayLocal(q, LAB_HALF_X, 0, hp.segments),
  );
  const postPen = new Pen(hpPen.x, hpPen.y, 0);
  d.chain(postPen, 'lab_post', { ...snow, section: 2 }, (q) => [
    q.flatTo(1400),
    q.lineTo(1470, -60),
    q.flatTo(1500),
  ]);

  // --- Water pool with a bay exit onto the right bank ---------------------------
  const pool = new Pen(1500, 240, 0);
  d.chain(pool, 'lab_pool_bed', { ...rock, section: 2 }, (q) => [q.flatTo(1920)]);
  const bank = new Pen(1920, 0, 0);
  d.chain(bank, 'lab_bank', { ...snow, section: 2, next: ['lab_ice2'] }, (q) => [q.lineTo(2220, 0)]);

  // --- Ice run-up, loop, post run-out -------------------------------------------
  d.chain(bank, 'lab_ice2', { ...ice, section: 3, next: ['lab_loop'] }, (q) => [q.lineTo(LAB_LOOP.cx, 0)]);
  const loopPen = new Pen(LAB_LOOP.cx, 0, 0);
  d.chain(
    loopPen,
    'lab_loop',
    { ...ice, section: 3, closed: true, tags: ['loop'], next: ['lab_after_loop'], prev: ['lab_ice2'] },
    () => loopSegments(LAB_LOOP),
  );
  const after = new Pen(LAB_LOOP.cx, 0, 0);
  d.chain(after, 'lab_after_loop', { ...snow, section: 3, next: [] }, (q) => [q.flatTo(2540)]);

  // --- Solids --------------------------------------------------------------------
  // Right pool bank: blocks swimming under the landing deck (deck top at y=0, water surface 16).
  d.box('lab_bank_wall', 1920, 6, 1950, 260, 'rock', ['pool-wall']);
  // End wall.
  d.box('lab_end_wall', 2540, -80, 2560, 140, 'rock');

  // --- Gems, enemies, hints ----------------------------------------------------------
  const gems: GemDef[] = [];
  let gi = 0;
  const gem = (x: number, y: number): void => {
    gems.push({ id: `lg${String(++gi).padStart(3, '0')}`, x, y });
  };
  for (let i = 0; i < 12; i++) gem(40 + i * 28, -16);
  for (let i = 0; i < 4; i++) gem(455 + i * 26, -74);
  for (let i = 0; i < 7; i++) gem(1010 + i * 46, -72);
  for (let i = 0; i < 5; i++) gem(1560 + i * 60, 110 + (i % 2) * 46);
  for (let i = 0; i < 8; i++) gem(1990 + i * 46, -18);
  for (let i = 0; i < 3; i++)
    gem(LAB_LOOP.cx - 22 + i * 22, -40 - Math.sqrt(Math.max(0, 31 * 31 - Math.pow(-22 + i * 22, 2))));

  const decor: DecorDef[] = [
    { id: 'ldeco1', kind: 'signpost', x: 120, y: 0 },
    { id: 'ldeco2', kind: 'snow_tuft', x: 300, y: 0 },
    { id: 'ldeco3', kind: 'crystal_cluster', x: 1600, y: 240, scale: 1.2 },
    { id: 'ldeco4', kind: 'snow_tuft', x: 2100, y: 0 },
  ];

  const chains: ChainDef[] = d.chains;
  const solids: SolidDef[] = d.solids;

  return {
    schemaVersion: LEVEL_SCHEMA_VERSION,
    id: 'lab',
    title: 'Physics Lab',
    music: 'frostfall',
    contentVersion: 'lab-1',
    bounds: { minX: -80, minY: -420, maxX: 2680, maxY: 300, deathY: 340 },
    spawn: { x: 40, y: 0, facing: 1 },
    chains,
    solids,
    water: [{ id: 'lab_pool', x: 1500, y: 16, w: 420, h: 244, tags: ['pool'] }],
    gems,
    health: [],
    checkpoints: [],
    hazards: [],
    enemies: [
      { id: 'lab_fb', type: 'frostbot', x: 210, y: 0, range: 90, speed: 55 },
      { id: 'lab_sh', type: 'snowhopper', x: 2080, y: 0, range: 70, hopHeight: 46, hopPeriod: 1.6 },
      { id: 'lab_ab', type: 'aquabot', x: 1700, y: 205, range: 90, speed: 70, axis: 'x' },
    ],
    triggers: [
      {
        id: 'h_lab',
        type: 'hint',
        x: 20,
        y: -80,
        w: 140,
        h: 80,
        text: 'Lab: hold right to run, Down to slide, jump to dive. Ride the half-pipe, swim out of the pool, then loop.',
      },
    ],
    signs: [{ id: 'sign_lab', x: 330, y: -22, text: 'Lab' }],
    decor,
    routes: [{ id: 'lab', label: 'Lab', colour: '#72C9ED' }],
    zones: [{ x: 0, label: 'Lab' }],
    parallax: { palette: 'lab', sunsetX0: 1000000, sunsetX1: 1000001 },
    notes: 'Developer-only physics playground. Not part of the Frostfall Coast campaign.',
  };
}

void LAB_HALFPIPE;
