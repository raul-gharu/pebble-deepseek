/** Boss FSM: entrance → idle → tell → attack → recover → hurt → … → defeat. */
import { describe, expect, it } from 'vitest';
import {
  BOSS_HOVER,
  BOSS_MAX_HP,
  BOSS_RAGE,
  BOSS_TIMING,
  bossBox,
  bossContactHurts,
  bossRage,
  bossVulnerable,
  createBossState,
  hitBoss,
  resetBoss,
  updateBoss,
  type BossArena,
  type BossCtx,
} from '../../src/sim/boss';
import { DIFFICULTIES } from '../../src/config/difficulty';
import { FIXED_DT } from '../../src/config/physics';
import type { Projectile, SimEvent } from '../../src/sim/types';

const ARENA: BossArena = { x0: 20630, x1: 21250, floorY: 194 };
const PLAYER_HOME = { x: 20820, y: ARENA.floorY - 10 };

function harness(player: Partial<BossCtx['player']> = {}, quick = false) {
  const boss = createBossState();
  resetBoss(boss, ARENA, quick);
  const events: SimEvent[] = [];
  const shots: Omit<Projectile, 'id'>[] = [];
  const p = { ...PLAYER_HOME, vx: 0, vy: 0, onGround: true, ...player };
  const step = (ticks = 1): void => {
    for (let i = 0; i < ticks; i++) {
      updateBoss(boss, {
        dt: FIXED_DT,
        arena: ARENA,
        player: p,
        diff: DIFFICULTIES.standard,
        events,
        spawnProjectile: (pr) => shots.push(pr),
      });
    }
  };
  /** Advance until the predicate holds or `maxSeconds` elapse; returns elapsed ticks. */
  const until = (pred: () => boolean, maxSeconds = 30): number => {
    const max = Math.ceil(maxSeconds / FIXED_DT);
    for (let i = 0; i < max; i++) {
      if (pred()) return i;
      step(1);
    }
    throw new Error(
      `condition not met within ${maxSeconds}s (mode=${boss.mode}, attack=${String(boss.attack)})`,
    );
  };
  return { boss, events, shots, player: p, step, until };
}

describe('Captain Blubber boss FSM', () => {
  it('starts dormant, then plays the entrance before idling inside the arena', () => {
    const b = createBossState();
    expect(b.mode).toBe('dormant');
    expect(b.hp).toBe(BOSS_MAX_HP);
    const h = harness();
    expect(h.boss.mode).toBe('entrance');
    h.until(() => h.boss.mode === 'idle');
    expect(h.boss.y).toBeGreaterThan(ARENA.floorY - 260);
    expect(h.boss.x).toBeGreaterThan(ARENA.x0);
    expect(h.boss.x).toBeLessThan(ARENA.x1);
  });

  it('cycles sweep → volley → drill and exposes itself once per attack', () => {
    const h = harness();
    h.until(() => h.boss.mode === 'idle');
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      h.until(() => h.boss.mode === 'tell');
      const attack = h.boss.attack as string;
      seen.push(attack);
      // During tell/attack the boss is dangerous and cannot be hurt.
      expect(h.boss.mode).toBe('tell');
      expect(bossContactHurts(h.boss)).toBe(true);
      expect(bossVulnerable(h.boss)).toBe(false);
      expect(hitBoss(h.boss, h.player.x)).toBe(false);
      expect(h.boss.hp).toBe(BOSS_MAX_HP - i);
      h.until(() => h.boss.mode === 'attack');
      expect(hitBoss(h.boss, h.player.x)).toBe(false);
      h.until(() => h.boss.mode === 'recover');
      // Recover: dazed on the floor, exactly one hit allowed.
      expect(h.boss.y).toBe(ARENA.floorY - 22);
      expect(bossContactHurts(h.boss)).toBe(false);
      expect(bossVulnerable(h.boss)).toBe(true);
      expect(hitBoss(h.boss, h.player.x)).toBe(true);
      expect(h.boss.hp).toBe(BOSS_MAX_HP - 1 - i);
      expect(h.boss.mode).toBe('hurt');
      expect(hitBoss(h.boss, h.player.x)).toBe(false);
      h.until(() => h.boss.mode === 'idle');
    }
    expect(seen).toEqual(['sweep', 'volley', 'drill']);
  });

  it('sweep charges across the floor and ends dazed against the far wall', () => {
    const h = harness({ x: 20800 });
    h.until(() => h.boss.mode === 'tell');
    expect(h.boss.attack).toBe('sweep');
    h.until(() => h.boss.mode === 'attack');
    h.until(() => h.boss.mode === 'recover');
    const atEdge = Math.min(Math.abs(h.boss.x - (ARENA.x0 + 34)), Math.abs(h.boss.x - (ARENA.x1 - 34)));
    expect(atEdge).toBeLessThan(1);
    expect(h.events.some((e) => e.type === 'bossCharge')).toBe(true);
    expect(h.events.filter((e) => e.type === 'bossExposed').length).toBe(1);
  });

  it('volley lobs five snowballs at the floor', () => {
    const h = harness({ x: 20900 });
    h.until(() => h.boss.mode === 'idle');
    h.boss.nextAttack = 1; // start the cycle at the volley
    h.until(() => h.boss.mode === 'idle' && h.boss.t > 0.1);
    h.until(() => h.boss.mode === 'tell');
    h.until(() => h.boss.mode === 'attack');
    expect(h.boss.attack).toBe('volley');
    h.until(() => h.boss.mode === 'recover');
    expect(h.shots.length).toBe(BOSS_TIMING.volleyCount);
    for (const s of h.shots) {
      expect(s.kind).toBe('snowball');
      expect(s.state).toBe('falling');
      expect(s.groundY).toBe(ARENA.floorY);
      expect(s.x).toBeGreaterThan(ARENA.x0);
      expect(s.x).toBeLessThan(ARENA.x1);
    }
    expect(h.events.filter((e) => e.type === 'bossVolley').length).toBe(5);
  });

  it('drill locks onto the player, lands with two floor shockwaves and leaves the boss exposed', () => {
    const h = harness({ x: 21000, y: ARENA.floorY - 10, onGround: true });
    // Swoop past the first two attacks (sweep, volley) by taking a hit in each window.
    for (let i = 0; i < 2; i++) {
      h.until(() => h.boss.mode === 'recover');
      expect(hitBoss(h.boss, h.player.x)).toBe(true);
      h.until(() => h.boss.mode === 'idle');
    }
    h.until(() => h.boss.mode === 'tell');
    expect(h.boss.attack).toBe('drill');
    expect(h.boss.drillTargetX).toBe(21000);
    h.until(() => h.boss.mode === 'attack');
    expect(h.boss.attack).toBe('drill');
    h.until(() => h.boss.mode === 'recover');
    expect(h.boss.x).toBeCloseTo(21000, 0);
    expect(h.boss.y).toBe(ARENA.floorY - 22);
    expect(h.events.some((e) => e.type === 'bossLand')).toBe(true);
    expect(h.boss.shockwaves.length).toBe(2);
    expect(h.boss.shockwaves.map((s) => s.dir).sort()).toEqual([-1, 1]);
    expect(h.boss.shockwaves[0].y).toBe(ARENA.floorY);
    // Shockwaves travel outward and eventually leave the arena.
    h.step(240);
    expect(h.boss.shockwaves.length).toBe(0);
  });

  it('needs five hits: the fifth sends it to defeat and the hurt box tracks its position', () => {
    const h = harness({}, true);
    for (let i = 0; i < 5; i++) {
      h.until(() => h.boss.mode === 'recover');
      h.player.x = h.boss.x;
      expect(hitBoss(h.boss, h.player.x)).toBe(true);
      const box = bossBox(h.boss);
      expect(h.player.x).toBeGreaterThan(box.x0);
      expect(h.player.x).toBeLessThan(box.x1);
      h.until(() => h.boss.mode === 'idle' || h.boss.mode === 'defeat');
    }
    expect(h.boss.hp).toBe(0);
    expect(h.boss.mode).toBe('defeat');
    // Defeat sinks to the floor and then stays down.
    h.step(60 * (BOSS_TIMING.defeat + 1));
    expect(h.boss.y).toBeCloseTo(ARENA.floorY - 22, 0);
    expect(h.boss.mode).toBe('defeat');
  });

  it('hovers at the designed clearance while idle and tracks the player without leaving the arena', () => {
    const h = harness({ x: ARENA.x0 + 20 });
    h.until(() => h.boss.mode === 'idle');
    h.step(30);
    expect(h.boss.mode).toBe('idle');
    expect(h.boss.y).toBeCloseTo(ARENA.floorY - BOSS_HOVER, 0);
    expect(h.boss.x).toBeGreaterThanOrEqual(ARENA.x0 + 80);
    const h2 = harness({ x: ARENA.x1 + 200 }, true);
    h2.step(60);
    expect(h2.boss.mode).toBe('idle');
    expect(h2.boss.x).toBeLessThanOrEqual(ARENA.x1 - 80 + 0.01);
    expect(h2.boss.x).toBeGreaterThanOrEqual(ARENA.x0 + 80);
  });

  it('never damages the player through hitBoss outside a recover window', () => {
    const h = harness({}, true);
    // idle
    expect(hitBoss(h.boss, 0)).toBe(false);
    h.until(() => h.boss.mode === 'tell');
    expect(hitBoss(h.boss, 0)).toBe(false);
    h.until(() => h.boss.mode === 'attack');
    expect(hitBoss(h.boss, 0)).toBe(false);
    expect(h.boss.hp).toBe(BOSS_MAX_HP);
  });
  it('escalates modestly after 2 and 4 hits: shorter tells and tighter recovery, same attack cycle', () => {
    // Stage lookup: calm with 5–4 hp, stage 1 from the second hit taken, stage 2 from the fourth.
    const b = createBossState();
    const stage = (hp: number): number => {
      b.hp = hp;
      return BOSS_RAGE.indexOf(bossRage(b));
    };
    expect([stage(5), stage(4), stage(3), stage(2), stage(1), stage(0)]).toEqual([0, 0, 1, 1, 2, 2]);
    for (const r of BOSS_RAGE) {
      expect(r.tell).toBeLessThanOrEqual(1);
      expect(r.recover).toBeLessThanOrEqual(1);
      expect(r.recover).toBeGreaterThanOrEqual(0.8);
      expect(r.speed).toBeGreaterThanOrEqual(1);
    }

    // Measure one full sweep cycle (tell → charge → recovery) at each stage.
    const measureSweep = (hp: number) => {
      const h = harness({}, true);
      h.until(() => h.boss.mode === 'idle');
      h.boss.hp = hp;
      h.boss.nextAttack = 0;
      h.boss.t = BOSS_TIMING.idle;
      h.step(1);
      expect(h.boss.mode).toBe('tell');
      expect(h.boss.attack).toBe('sweep');
      const count = (mode: string): number => {
        let n = 0;
        while (h.boss.mode === mode && n < 600) {
          h.step(1);
          n += 1;
        }
        return n * FIXED_DT;
      };
      const tell = count('tell');
      expect(h.boss.mode).toBe('attack');
      const charge = count('attack');
      expect(h.boss.mode).toBe('recover');
      const recover = count('recover');
      expect(h.boss.mode).toBe('idle');
      return { tell, charge, recover };
    };
    const calm = measureSweep(5);
    const stage1 = measureSweep(3);
    const stage2 = measureSweep(1);
    expect(calm.tell).toBeCloseTo(BOSS_TIMING.tellSweep, 2);
    expect(calm.recover).toBeCloseTo(BOSS_TIMING.recoverSweep, 1);
    // Faster tells, charges and tighter exposures as health drops, but never drastically so.
    expect(stage1.tell).toBeLessThan(calm.tell);
    expect(stage2.tell).toBeLessThan(stage1.tell);
    expect(stage1.charge).toBeLessThan(calm.charge);
    expect(stage2.charge).toBeLessThan(stage1.charge);
    expect(stage1.recover).toBeLessThan(calm.recover);
    expect(stage2.recover).toBeLessThan(stage1.recover);
    expect(stage2.tell).toBeGreaterThan(calm.tell * 0.8);
    expect(stage2.recover).toBeGreaterThan(calm.recover * 0.8);
    // Every window still admits exactly one hit, even at full rage.
    const h = harness({}, true);
    h.boss.hp = 1;
    h.until(() => h.boss.mode === 'tell');
    expect(hitBoss(h.boss, 0)).toBe(false);
    h.until(() => h.boss.mode === 'recover');
    expect(hitBoss(h.boss, 0)).toBe(true);
    expect(hitBoss(h.boss, 0)).toBe(false);
    expect(h.boss.hp).toBe(0);
  });
});
