/**
 * Hazard state machines: icicles, moving machinery (crushers / pistons) and
 * collapsing ice chains. All positions are world px; `y` is the hazard's
 * authored anchor (icicle: ceiling tip; machinery: base top-left corner).
 */
import type { CollapseDef, IcicleDef, MachineryDef } from '../levels/schema';
import type { CollapseState, IcicleState, MachineState, SimEvent } from './types';
import { TAU } from '../physics/math';

export const ICICLE_HALF_W = 6;
export const ICICLE_H = 22;
export const ICICLE_FALL_ACCEL = 1500;
export const ICICLE_REGROW_TIME = 0.7;

export function createIcicle(def: IcicleDef, index: number): IcicleState {
  return { index, def, phase: 'idle', t: 0, dy: 0, vy: 0 };
}

export function resetIcicle(s: IcicleState): void {
  s.phase = 'idle';
  s.t = 0;
  s.dy = 0;
  s.vy = 0;
}

export interface IcicleCtx {
  playerX: number;
  playerY: number;
  telegraphScale: number;
  exposureScale: number;
}

export function updateIcicles(list: IcicleState[], dt: number, ctx: IcicleCtx, events: SimEvent[]): void {
  for (const s of list) {
    const def = s.def;
    switch (s.phase) {
      case 'idle': {
        const dx = Math.abs(ctx.playerX - s.def.x);
        const withinY = ctx.playerY > def.y - 12 && ctx.playerY < def.y + def.drop + 72;
        if (dx <= def.triggerRange && withinY) {
          s.phase = 'telegraph';
          s.t = 0;
          events.push({ type: 'icicleTelegraph', x: def.x, y: def.y });
        }
        break;
      }
      case 'telegraph': {
        s.t += dt;
        if (s.t >= def.telegraph * ctx.telegraphScale) {
          s.phase = 'falling';
          s.vy = 0;
          events.push({ type: 'icicleFall', x: def.x, y: def.y });
        }
        break;
      }
      case 'falling': {
        s.vy += ICICLE_FALL_ACCEL * dt;
        s.dy += s.vy * dt;
        if (s.dy >= def.drop) {
          s.dy = def.drop;
          s.phase = 'fallen';
          s.t = 0;
          events.push({ type: 'icicleShatter', x: def.x, y: def.y + def.drop });
        }
        break;
      }
      case 'fallen': {
        s.t += dt;
        if (s.t >= def.exposed * ctx.exposureScale) {
          s.phase = 'regrow';
          s.t = 0;
        }
        break;
      }
      case 'regrow': {
        s.t += dt;
        const u = Math.min(1, s.t / ICICLE_REGROW_TIME);
        s.dy = def.drop * (1 - u);
        if (u >= 1) {
          s.phase = 'idle';
          s.dy = 0;
          s.t = 0;
        }
        break;
      }
    }
  }
}

/** Current hurt box of a dangerous icicle, or null. */
export function icicleHurtBox(s: IcicleState): { x0: number; y0: number; x1: number; y1: number } | null {
  if (s.phase === 'falling' || s.phase === 'fallen') {
    const top = s.def.y + s.dy;
    return { x0: s.def.x - ICICLE_HALF_W, y0: top, x1: s.def.x + ICICLE_HALF_W, y1: top + ICICLE_H };
  }
  return null;
}

// -----------------------------------------------------------------------------
// Machinery
// -----------------------------------------------------------------------------
export function createMachine(def: MachineryDef, index: number): MachineState {
  const m: MachineState = {
    index,
    def,
    x: def.x,
    y: def.y,
    prevX: def.x,
    prevY: def.y,
    vx: 0,
    vy: 0,
    slammed: false,
  };
  syncMachine(m, 0);
  return m;
}

/** Offset factor in [0,1]; 1 = fully extended toward the player area. */
export function machineOffset(u: number): number {
  return (1 + Math.sin(TAU * u)) / 2;
}

export function syncMachine(m: MachineState, time: number): void {
  const def = m.def;
  const k = machineOffset(time / def.period + def.phase);
  m.prevX = m.x;
  m.prevY = m.y;
  m.x = def.x + (def.axis === 'x' ? def.range * k : 0);
  m.y = def.y + (def.axis === 'y' ? def.range * k : 0);
  m.slammed = false;
}

export function updateMachines(list: MachineState[], dt: number, time: number, events: SimEvent[]): void {
  for (const m of list) {
    const before = machineOffset((time - dt) / m.def.period + m.def.phase);
    syncMachine(m, time);
    m.vx = dt > 0 ? (m.x - m.prevX) / dt : 0;
    m.vy = dt > 0 ? (m.y - m.prevY) / dt : 0;
    const after = machineOffset(time / m.def.period + m.def.phase);
    if (after >= 0.995 && before < 0.995) {
      m.slammed = true;
      events.push({ type: 'machineSlam', x: m.x + m.def.w / 2, y: m.y + m.def.h });
    }
  }
}

export function resetMachine(m: MachineState, time: number): void {
  syncMachine(m, time);
}

// -----------------------------------------------------------------------------
// Collapsing ice
// -----------------------------------------------------------------------------
export function createCollapse(def: CollapseDef, index: number, chainIndex: number): CollapseState {
  return { index, def, chainIndex, phase: 'solid', t: 0, warned: false };
}

export function resetCollapse(c: CollapseState, disabled: Set<number>): void {
  c.phase = 'solid';
  c.t = 0;
  c.warned = false;
  disabled.delete(c.chainIndex);
}

export interface CollapseCtx {
  playerGroundedChain: number;
  /** Centre of a chain's bounding box (for event positions). */
  chainCentre: (chainIndex: number) => { x: number; y: number };
}

export function updateCollapses(
  list: CollapseState[],
  dt: number,
  ctx: CollapseCtx,
  disabled: Set<number>,
  events: SimEvent[],
): void {
  for (const c of list) {
    const at = ctx.chainCentre(c.chainIndex);
    if (c.phase === 'solid') {
      if (ctx.playerGroundedChain === c.chainIndex) {
        c.phase = 'cracking';
        c.t = 0;
        if (!c.warned) {
          c.warned = true;
          events.push({ type: 'collapseCrack', x: at.x, y: at.y });
        }
      }
    } else if (c.phase === 'cracking') {
      c.t += dt;
      if (c.t >= c.def.delay) {
        c.phase = 'broken';
        c.t = 0;
        disabled.add(c.chainIndex);
        events.push({ type: 'collapseBreak', x: at.x, y: at.y });
      }
    } else {
      c.t += dt;
      if (c.t >= c.def.respawn) {
        c.phase = 'solid';
        c.t = 0;
        c.warned = false;
        disabled.delete(c.chainIndex);
        events.push({ type: 'collapseRespawn', x: at.x, y: at.y });
      }
    }
  }
}

// -----------------------------------------------------------------------------
// Shared helpers
// -----------------------------------------------------------------------------
export function circleRectOverlap(
  cx: number,
  cy: number,
  r: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  const nx = Math.max(x0, Math.min(cx, x1));
  const ny = Math.max(y0, Math.min(cy, y1));
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy <= r * r;
}
