/**
 * World integration: traversal from the spawn with a naive jump-bot, checkpoints,
 * damage / lives / game over (Standard), checkpoint rollback (Easy), run snapshots
 * and the harbour chase → boss arena hand-off. All driven through `world.step()`.
 */
import { describe, expect, it } from 'vitest';
import { getLevel } from '../../src/levels/registry';
import { buildLevel } from '../../src/levels/loader';
import { World } from '../../src/sim/world';
import { emptyInput, type InputFrame } from '../../src/physics/controller';
import type { DifficultyId } from '../../src/config/difficulty';
import { FIXED_DT } from '../../src/config/physics';
import { BOSS_MAX_HP } from '../../src/sim/boss';
import { EXTRA_LIFE_EVERY, HIT_INVULNERABILITY, SCORE } from '../../src/config/scoring';
import type { RunSnapshot } from '../../src/systems/save';
import type { SimEvent } from '../../src/sim/types';

const lv = getLevel('frostfall-coast');
const makeWorld = (difficulty: DifficultyId = 'standard', seed = 7): World =>
  new World(lv.raw, buildLevel(lv.raw), { difficulty, seed });

/** A naive bot: hold right, tap jump for 0.3 s every `period` seconds. */
function botInput(tick: number, period = 0.75, hold = 0.3, x = 1): InputFrame {
  const t = tick * FIXED_DT;
  const ph = t % period;
  const prev = (t - FIXED_DT + period * 1000) % period;
  const jump = ph < hold;
  return { ...emptyInput(), x, jumpPressed: jump && !(prev < hold), jumpHeld: jump };
}

/**
 * A route-following bot used to drive real traversal. It holds right and:
 * jumps when it reaches the end of the chain it is on (gap jumps), hops when
 * it stalls against something on the ground (moving pistons), and in water
 * swims up when blocked and jump-breaches the surface when it gets there.
 */
class RouteBot {
  private jumpUntil = -1;
  private prevJump = false;
  private stuckT = 0;
  private t = 0;

  constructor(
    readonly w: World,
    private readonly lead = 9,
    private readonly hold = 0.3,
  ) {}

  tick(): InputFrame {
    const w = this.w;
    const p = w.player;
    let y = 0;
    if (p.move === 'ground') {
      const c = w.built.geo.chains[p.chain];
      if (c && c.length - p.s < this.lead && this.t >= this.jumpUntil) this.jumpUntil = this.t + this.hold;
      if (Math.abs(p.vx) < 30) this.stuckT += FIXED_DT;
      else this.stuckT = 0;
      if (this.stuckT > 0.3 && this.t >= this.jumpUntil) {
        this.jumpUntil = this.t + this.hold;
        this.stuckT = 0;
      }
    } else if (p.move === 'swim') {
      if (p.vx < 240) y = -1;
      const wv = w.built.waters[p.waterId];
      if (wv && p.y <= wv.y + 6 && p.vy > -20 && this.t >= this.jumpUntil)
        this.jumpUntil = this.t + this.hold;
    }
    const jump = this.t < this.jumpUntil;
    const inp: InputFrame = {
      ...emptyInput(),
      x: 1,
      y,
      jumpPressed: jump && !this.prevJump,
      jumpHeld: jump,
      jumpReleased: !jump && this.prevJump,
    };
    this.prevJump = jump;
    this.t += FIXED_DT;
    return inp;
  }

  /** Advance until `pred` holds; returns all events seen on the way. */
  runUntil(pred: () => boolean, maxSeconds: number): SimEvent[] {
    const all: SimEvent[] = [];
    const max = Math.ceil(maxSeconds / FIXED_DT);
    for (let i = 0; i < max; i++) {
      if (pred()) return all;
      all.push(...this.w.step(this.tick()));
    }
    if (!pred()) {
      throw new Error(
        `route bot did not reach the target in ${maxSeconds}s (x=${this.w.player.x.toFixed(0)}, phase=${this.w.phase})`,
      );
    }
    return all;
  }
}

describe('World setup and summary', () => {
  it('starts a Standard run at the spawn with the designed rules', () => {
    const w = makeWorld();
    expect(w.phase).toBe('traversal');
    expect(w.hearts).toBe(3);
    expect(w.maxHearts).toBe(3);
    expect(w.lives).toBe(5);
    expect(w.time).toBe(0);
    expect(w.score).toBe(0);
    expect(w.pebblesTotal).toBe(367);
    expect(w.pebbles.size).toBe(0);
    expect(w.deaths).toBe(0);
    expect(w.ended).toBe(false);
    expect(w.finished).toBe(false);
    expect(w.player.x).toBeLessThan(80);
    expect(w.player.move).toBe('ground');
    expect(w.summary()).toEqual({
      time: 0,
      pebbles: 0,
      pebblesTotal: 367,
      score: 0,
      hearts: 3,
      maxHearts: 3,
      lives: 5,
      deaths: 0,
      difficulty: 'standard',
      bossHp: BOSS_MAX_HP,
      cleared: false,
    });
    expect(w.enemies.length).toBe(11);
    expect(w.enemies.filter((e) => e.kind === 'aquabot').length).toBe(4);
    expect(w.icicles.length).toBe(6);
    expect(w.machines.length).toBe(12);
    expect(w.collapses.length).toBe(1);
    expect(w.checkpoints.length).toBe(2);
  });

  it('starts the Easy run with five hearts and unlimited lives', () => {
    const w = makeWorld('easy');
    expect(w.hearts).toBe(5);
    expect(w.maxHearts).toBe(5);
    expect(w.lives).toBe(-1);
    expect(w.summary().difficulty).toBe('easy');
  });

  it('starts the run timer on the first playable tick and counts 60 Hz sim time', () => {
    const w = makeWorld();
    for (let i = 0; i < 60; i++) w.step(emptyInput());
    expect(w.time).toBeCloseTo(1, 5);
    expect(w.ticks).toBe(60);
  });
});

describe('Traversal from the spawn', () => {
  it('a naive hold-right jump bot reaches checkpoint 1 without dying and collects pebbles', () => {
    const w = makeWorld();
    const bot = new RouteBot(w);
    const events = bot.runUntil(() => w.checkpoints[0].reached, 30);
    expect(w.phase).toBe('traversal');
    expect(w.deaths).toBe(0);
    expect(w.lives).toBe(5);
    expect(w.hearts).toBeGreaterThanOrEqual(1);
    expect(w.player.x).toBeGreaterThan(7000);
    expect(w.player.x).toBeLessThan(7300);
    expect(w.time).toBeGreaterThan(15);
    expect(w.time).toBeLessThan(30);
    expect(events.some((e) => e.type === 'checkpoint' && e.id === 'cp1')).toBe(true);
    expect(w.respawnCheckpoint).toBe(0);
    expect(w.checkpoints[0]).toMatchObject({ reached: true, healed: true });
    expect(w.checkpoints[1].reached).toBe(false);
    // Pebbles collected along the way score 100 each; enemy stomps add 200 each.
    expect(w.pebbles.size).toBeGreaterThanOrEqual(20);
    expect(w.score).toBeGreaterThanOrEqual(w.pebbles.size * SCORE.gem);
    expect(w.score % 100).toBe(0);
    // Hints fire along the route.
    expect(w.hintsShown.size).toBeGreaterThanOrEqual(2);
  });
});

describe('Checkpoints', () => {
  it('heals one heart once when first reached and never again', () => {
    const w = makeWorld();
    const bot = new RouteBot(w);
    let hurtDone = false;
    let heartsBeforeHurt = -1;
    let heartsAtCp = -1;
    let cpEvents = 0;
    for (let i = 0; i < 60 * 30 && cpEvents === 0; i++) {
      // Take one hit on the approach (the knockback pushes forward, along the route).
      if (!hurtDone && w.player.x > 6000 && w.player.move === 'ground') {
        w.player.invuln = 0;
        heartsBeforeHurt = w.hearts;
        expect(heartsBeforeHurt).toBeGreaterThanOrEqual(2);
        expect(w.hurt('test', [], w.player.x - 10)).toBe(true);
        expect(w.hearts).toBe(heartsBeforeHurt - 1);
        hurtDone = true;
      }
      for (const e of w.step(bot.tick())) {
        if (e.type === 'checkpoint' && e.id === 'cp1') {
          cpEvents += 1;
          heartsAtCp = w.hearts;
        }
      }
    }
    expect(hurtDone).toBe(true);
    expect(cpEvents).toBe(1);
    // The checkpoint heal (+1 heart, capped at max) brought the missing heart back.
    expect(heartsAtCp).toBe(Math.min(w.maxHearts, heartsBeforeHurt));
    expect(heartsAtCp).toBe(heartsBeforeHurt);
    expect(w.checkpoints[0]).toMatchObject({ reached: true, healed: true });

    // Hurt again and cross the checkpoint line once more: no second heal, no second event.
    w.player.invuln = 0;
    expect(w.hurt('test', [], w.player.x)).toBe(true);
    const heartsAfterHurt = w.hearts;
    expect(heartsAfterHurt).toBe(heartsBeforeHurt - 1);
    w.player.x = 7100;
    w.player.y = 140;
    w.player.vx = 0;
    w.player.vy = 0;
    w.player.move = 'air';
    let extraEvents = 0;
    for (let i = 0; i < 30; i++) {
      const ev = w.step({ ...emptyInput(), x: i % 10 < 5 ? 1 : -1 });
      extraEvents += ev.filter((e) => e.type === 'checkpoint').length;
    }
    expect(extraEvents).toBe(0);
    expect(w.hearts).toBe(Math.min(w.maxHearts, heartsAfterHurt));
  });
});

describe('Damage, lives and game over (Standard)', () => {
  it('one heart per hit, 2 s invulnerability, no damage while invulnerable', () => {
    const w = makeWorld();
    w.debugPlaceAt('cp1');
    w.player.invuln = 0;
    expect(w.hurt('spikes', [], w.player.x)).toBe(true);
    expect(w.hearts).toBe(2);
    expect(w.player.invuln).toBeCloseTo(HIT_INVULNERABILITY, 5);
    expect(w.hurt('spikes', [], w.player.x)).toBe(false);
    expect(w.hearts).toBe(2);
    // Invulnerability ticks down in simulation time.
    for (let i = 0; i < 60; i++) w.step(emptyInput());
    expect(w.player.invuln).toBeCloseTo(HIT_INVULNERABILITY - 1, 1);
    expect(w.hurt('spikes', [], w.player.x)).toBe(false);
    for (let i = 0; i < 62; i++) w.step(emptyInput());
    expect(w.hurt('spikes', [], w.player.x)).toBe(true);
    expect(w.hearts).toBe(1);
  });

  it('losing the last heart costs a life, resets the world and respawns at the checkpoint', () => {
    const w = makeWorld();
    w.debugPlaceAt('cp1');
    // Defeat an enemy so we can check the reset brings it back.
    w.enemies[0].alive = false;
    for (let k = 0; k < 3; k++) {
      w.player.invuln = 0;
      w.hurt('spikes', [], w.player.x);
    }
    expect(w.player.dead).toBe(true);
    expect(w.lives).toBe(4);
    expect(w.deaths).toBe(1);
    expect(w.phase).toBe('traversal');
    expect(w.ended).toBe(false);
    expect(w.deathT).toBeGreaterThan(0);
    // World is frozen during the death lock; the timer does not run.
    const tAtDeath = w.time;
    for (let i = 0; i < 30; i++) w.step(botInput(i));
    expect(w.time).toBe(tAtDeath);
    // …then the respawn applies a full reset at checkpoint 1.
    let respawnEv: SimEvent[] = [];
    for (let i = 0; i < 80 && !respawnEv.some((e) => e.type === 'respawn'); i++)
      respawnEv = w.step(emptyInput());
    expect(respawnEv.some((e) => e.type === 'respawn' && e.anchor === 'cp1')).toBe(true);
    expect(w.player.dead).toBe(false);
    expect(w.player.move).toBe('ground');
    expect(w.player.x).toBeCloseTo(7100, -1);
    expect(w.hearts).toBe(3);
    expect(w.lives).toBe(4);
    expect(w.enemies.every((e) => e.alive)).toBe(true);
    expect(w.phase).toBe('traversal');
    expect(w.ended).toBe(false);
  });

  it('ends the run in game over when the last life is lost', () => {
    const w = makeWorld();
    w.lives = 1;
    w.hearts = 1;
    w.player.invuln = 0;
    w.hurt('spikes', [], w.player.x);
    expect(w.lives).toBe(0);
    expect(w.phase).toBe('gameover');
    expect(w.ended).toBe(true);
    expect(w.player.dead).toBe(true);
    expect(w.deaths).toBe(1);
    expect(w.makeSnapshot()).toBeNull();
    const s = w.summary();
    expect(s).toMatchObject({ cleared: false, lives: 0, hearts: 0, difficulty: 'standard', deaths: 1 });
    // The world is inert after game over.
    const t = w.time;
    for (let i = 0; i < 300; i++) expect(w.step(botInput(i))).toEqual([]);
    expect(w.time).toBe(t);
    expect(w.phase).toBe('gameover');
    // No further damage can be taken.
    w.player.invuln = 0;
    expect(w.hurt('spikes', [], w.player.x)).toBe(false);
  });

  it('grants an extra life at every 100 pebbles in Standard', () => {
    const w = makeWorld();
    w.player.invuln = 1e9;
    const extras: number[] = [];
    for (let pass = 0; pass < 8 && w.pebbles.size < EXTRA_LIFE_EVERY; pass++) {
      for (const g of w.gems) {
        if (g.taken || w.pebbles.size >= EXTRA_LIFE_EVERY) continue;
        if (w.deathT > 0) w.deathT = 0;
        w.player.dead = false;
        w.player.x = g.x;
        w.player.y = g.y;
        w.player.vx = 0;
        w.player.vy = 0;
        w.player.invuln = 1e9;
        for (const e of w.step(emptyInput())) if (e.type === 'extraLife') extras.push(e.lives);
      }
    }
    expect(w.pebbles.size).toBe(EXTRA_LIFE_EVERY);
    expect(extras).toEqual([6]);
    expect(w.lives).toBe(6);
    expect(w.nextExtraLife).toBe(200);
    expect(w.score).toBe(EXTRA_LIFE_EVERY * SCORE.gem);
  });
});

describe('Easy mode rollback', () => {
  it('never runs out of lives and restores score, pebbles and pickups from the checkpoint', () => {
    const w = makeWorld('easy');
    const cpEv = new RouteBot(w).runUntil(() => w.checkpoints[0].reached, 40);
    expect(cpEv.some((e) => e.type === 'checkpoint' && e.id === 'cp1')).toBe(true);
    expect(w.lives).toBe(-1);
    expect(w.deaths).toBe(0);
    const snapPebbles = w.pebbles.size;
    const snapScore = w.score;
    const snapHealth = w.healthTaken.size;
    expect(snapPebbles).toBeGreaterThanOrEqual(10);

    // Collect more pebbles after the checkpoint (teleport onto untaken gems).
    w.player.invuln = 1e9;
    let extra = 0;
    for (const g of w.gems) {
      if (g.taken || extra >= 5) continue;
      w.player.x = g.x;
      w.player.y = g.y;
      w.player.vx = 0;
      w.player.vy = 0;
      w.player.invuln = 1e9;
      w.step(emptyInput());
      if (g.taken) extra += 1;
    }
    expect(extra).toBe(5);
    const pebblesAfter = w.pebbles.size;
    expect(pebblesAfter).toBeGreaterThanOrEqual(snapPebbles + 5);
    expect(w.score).toBeGreaterThan(snapScore);

    // Lose all five hearts.
    let hits = 0;
    while (!w.player.dead && hits < 10) {
      w.player.invuln = 0;
      if (w.hurt('test', [], w.player.x)) hits += 1;
      for (let i = 0; i < 130 && !w.player.dead; i++) w.step(emptyInput());
    }
    expect(hits).toBe(5);
    expect(w.player.dead).toBe(true);
    expect(w.lives).toBe(-1);
    expect(w.ended).toBe(false);
    expect(w.phase).toBe('traversal');

    // Wait out the death lock: the run rolls back to the checkpoint snapshot.
    for (let i = 0; i < 80; i++) w.step(emptyInput());
    expect(w.player.dead).toBe(false);
    expect(w.player.x).toBeCloseTo(7100, -1);
    expect(w.hearts).toBe(5);
    expect(w.lives).toBe(-1);
    // Score, pebbles and pickups roll back to the checkpoint snapshot.
    expect(w.pebbles.size).toBe(snapPebbles);
    expect(w.score).toBe(snapScore);
    expect(w.healthTaken.size).toBe(snapHealth);
    expect(w.deaths).toBe(1);
    expect(w.gems.filter((g) => g.taken).length).toBe(snapPebbles);
    expect(w.ended).toBe(false);
    // Gems collected after the checkpoint are available again.
    expect(w.gems.filter((g) => !g.taken && g.x > 7100).length).toBeGreaterThan(pebblesAfter - snapPebbles);
  });

  it('a death before the first checkpoint restarts from the spawn with no snapshot', () => {
    const w = makeWorld('easy');
    for (let i = 0; i < 5; i++) {
      w.player.invuln = 0;
      w.hurt('test', [], w.player.x);
    }
    expect(w.player.dead).toBe(true);
    for (let i = 0; i < 80; i++) w.step(emptyInput());
    expect(w.player.x).toBeLessThan(80);
    expect(w.hearts).toBe(5);
    expect(w.lives).toBe(-1);
    expect(w.phase).toBe('traversal');
  });
});

describe('Run snapshots', () => {
  it('makeSnapshot reflects progress and resumeFrom restores each anchor', () => {
    const w = makeWorld();
    w.score = 1500;
    w.pebbles.add('g001');
    w.gems[0].taken = true;
    w.hearts = 2;
    w.debugPlaceAt('cp2');
    const snap = w.makeSnapshot();
    expect(snap).not.toBeNull();
    expect(snap).toMatchObject({
      levelId: 'frostfall-coast',
      contentVersion: lv.raw.contentVersion,
      difficulty: 'standard',
      anchor: 'cp2',
      hearts: 2,
      lives: 5,
      score: 1500,
      pebbles: ['g001'],
    });
    const stored: RunSnapshot = { ...snap!, version: 1, savedAt: 123 };

    for (const anchor of ['spawn', 'cp1', 'cp2', 'chase', 'arena'] as const) {
      const w2 = makeWorld();
      w2.resumeFrom({ ...stored, anchor });
      expect(w2.time).toBe(w.time);
      expect(w2.lives).toBe(5);
      expect(w2.hearts).toBe(2);
      expect(w2.pebbles.has('g001')).toBe(true);
      expect(w2.gems[0].taken).toBe(true);
      if (anchor === 'arena') {
        expect(w2.phase).toBe('boss');
        expect(w2.boss.mode).toBe('idle');
        expect(w2.player.x).toBeGreaterThan(20630);
        expect(w2.player.x).toBeLessThan(20880);
        expect(w2.chase.active).toBe(false);
      } else if (anchor === 'chase') {
        expect(w2.phase).toBe('chase');
        expect(w2.chase.active).toBe(true);
        expect(w2.chase.frontX).toBeCloseTo(w2.player.x - 150, 0);
        expect(w2.player.x).toBeGreaterThanOrEqual(18650);
      } else {
        expect(w2.phase).toBe('traversal');
        expect(w2.chase.active).toBe(false);
        expect(w2.player.move).toBe('ground');
      }
    }
    const wCp1 = makeWorld();
    wCp1.resumeFrom({ ...stored, anchor: 'cp1' });
    expect(wCp1.player.x).toBeCloseTo(7100, -1);
    expect(wCp1.respawnCheckpoint).toBe(0);
    expect(wCp1.checkpoints[0].reached).toBe(true);
    expect(wCp1.checkpoints[1].reached).toBe(false);
    const wSpawn = makeWorld();
    wSpawn.resumeFrom({ ...stored, anchor: 'spawn' });
    expect(wSpawn.player.x).toBeLessThan(80);
    expect(wSpawn.respawnCheckpoint).toBe(-1);
    expect(wSpawn.checkpoints.every((c) => !c.reached)).toBe(true);
  });

  it('ignores unknown pebble ids in a restored snapshot and keeps hearts within bounds', () => {
    const w = makeWorld();
    w.resumeFrom({
      version: 1,
      levelId: 'frostfall-coast',
      contentVersion: lv.raw.contentVersion,
      difficulty: 'standard',
      anchor: 'cp1',
      hearts: 99,
      lives: 3,
      score: 500,
      pebbles: ['g001', 'not-a-pebble'],
      health: ['not-health'],
      time: 12,
      savedAt: 0,
    });
    expect([...w.pebbles]).toEqual(['g001']);
    expect(w.hearts).toBe(3);
    expect(w.lives).toBe(3);
    expect(w.nextExtraLife).toBe(100);
  });

  it('returns no snapshot once the run has ended', () => {
    const w = makeWorld();
    expect(w.makeSnapshot()).not.toBeNull();
    w.lives = 1;
    w.hearts = 1;
    w.player.invuln = 0;
    w.hurt('test', [], w.player.x);
    expect(w.makeSnapshot()).toBeNull();
  });
});

describe('Harbour chase and arena hand-off', () => {
  it('the avalanche starts just behind the chase anchor and advances at 160 px/s', () => {
    const w = makeWorld();
    w.debugPlaceAt('chase');
    expect(w.phase).toBe('chase');
    expect(w.chase.active).toBe(true);
    expect(w.chase.frontX).toBeCloseTo(18650 - 18, 5);
    expect(w.player.x).toBeGreaterThan(18650);
    expect(w.player.invuln).toBeGreaterThan(0);
    // Run right: once up to speed the wall is never clamped to the player, so it
    // advances at exactly 160 px/s (30 ticks = 80 px).
    for (let i = 0; i < 40; i++) w.step({ ...emptyInput(), x: 1 });
    expect(w.player.x - w.chase.frontX).toBeGreaterThan(30);
    const front40 = w.chase.frontX;
    for (let i = 0; i < 30; i++) w.step({ ...emptyInput(), x: 1 });
    expect(w.chase.frontX - front40).toBeCloseTo(160 * 0.5, 2);
    expect(w.hearts).toBe(3);
    // A player who stands still is caught, hurt (avalanche) and pinned behind the wall.
    const still = makeWorld();
    still.debugPlaceAt('chase');
    still.player.invuln = 0;
    const caught: SimEvent[] = [];
    for (let i = 0; i < 60; i++) caught.push(...still.step(emptyInput()));
    expect(still.hearts).toBe(2);
    expect(caught.some((e) => e.type === 'hurt' && e.source === 'avalanche')).toBe(true);
    expect(still.chase.frontX).toBeLessThanOrEqual(still.player.x - 12);
  });

  it('holding right outruns the avalanche, survives the snowballs and reaches the arena', () => {
    const w = makeWorld();
    w.debugPlaceAt('chase');
    const events: SimEvent[] = [];
    let tChase = 0;
    for (let i = 0; i < 60 * 20; i++) {
      const ev = w.step({ ...emptyInput(), x: 1 });
      events.push(...ev);
      if (w.phase === 'chase') tChase += FIXED_DT;
      if (w.phase !== 'chase') break;
    }
    expect(w.phase).toBe('boss');
    expect(w.chase.active).toBe(false);
    expect(w.deaths).toBe(0);
    expect(w.hearts).toBeGreaterThanOrEqual(1);
    expect(tChase).toBeGreaterThan(4);
    expect(tChase).toBeLessThan(12);
    expect(events.some((e) => e.type === 'chaseWarn')).toBe(true);
    expect(events.some((e) => e.type === 'arena')).toBe(true);
    expect(w.player.x).toBeGreaterThan(20600);
    expect(w.boss.mode).not.toBe('dormant');
    // The boss entrance plays before the first attack.
    expect(['entrance', 'idle', 'tell', 'attack']).toContain(w.boss.mode);
  });

  it('being caught by the avalanche costs a heart and the chase keeps going', () => {
    const w = makeWorld();
    w.debugPlaceAt('chase');
    const events: SimEvent[] = [];
    // Stand still: the wall catches the player once its invulnerability grace ends.
    for (let i = 0; i < 60 * 4; i++) events.push(...w.step(emptyInput()));
    expect(w.phase).toBe('chase');
    expect(events.some((e) => e.type === 'hurt' && e.source === 'avalanche')).toBe(true);
    expect(w.hearts).toBeLessThan(3);
    expect(w.deaths).toBe(0);
    // The wall never falls more than 34 px behind the player.
    expect(w.chase.frontX).toBeGreaterThanOrEqual(w.player.x - 35);
  });
});
