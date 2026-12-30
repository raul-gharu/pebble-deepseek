/**
 * Boss-fight integration: a reactive bot plays the Captain Blubber fight in
 * the real arena on Standard and on Easy, using only the same `InputFrame`
 * inputs a keyboard player produces. It proves the fight is winnable: the
 * boss goes down in five single hits (one per recovery window), the run ends
 * on the results screen with the +1000 boss bonus, and the bot never dies.
 */
import { describe, expect, it } from 'vitest';
import { getLevel } from '../../src/levels/registry';
import { buildLevel } from '../../src/levels/loader';
import { World } from '../../src/sim/world';
import { emptyInput, type InputFrame } from '../../src/physics/controller';
import { FIXED_DT } from '../../src/config/physics';
import { BOSS_MAX_HP } from '../../src/sim/boss';
import { SCORE } from '../../src/config/scoring';
import type { SimEvent } from '../../src/sim/types';

const lv = getLevel('frostfall-coast');

/**
 * A fair, reactive player: it reads only what is on screen (boss mode/attack,
 * boss position, shockwaves, snowballs and the player's own state) and emits
 * ordinary left/right/jump inputs.
 *
 *   - hops incoming floor shockwaves;
 *   - leaves the landing / burst zone of every snowball before it arrives;
 *   - jumps over the boss as it sweeps past;
 *   - steps clear of the drill target column while it is marked;
 *   - runs in and touches the boss whenever it is dazed on the floor;
 *   - otherwise waits near the middle of the arena.
 */
class BossBot {
  private t = 0;
  private jumpUntil = -1;
  private prevJump = false;

  constructor(readonly w: World) {}

  private jump(hold = 0.28): void {
    if (this.t >= this.jumpUntil) this.jumpUntil = this.t + hold;
  }

  tick(): InputFrame {
    const w = this.w;
    const p = w.player;
    const b = w.boss;
    const A = w.arena!;
    const lo = A.x0 + 24;
    const hi = A.x1 - 24;
    const mid = (A.x0 + A.x1) / 2;
    let x = 0;
    const toward = (tx: number, tol = 6): number => (tx > p.x + tol ? 1 : tx < p.x - tol ? -1 : 0);
    const jumpNow = (): void => {
      if (p.move === 'ground') this.jump(0.28);
    };

    // 1. Shockwaves hugging the floor: hop over incoming ones.
    let threat = false;
    for (const sw of b.shockwaves) {
      if (sw.hit) continue;
      const dx = p.x - sw.x;
      if (dx * sw.dir > 0 && Math.abs(dx) < 72) {
        threat = true;
        jumpNow();
      }
    }

    // 2. Snowballs: the union of landing / burst zones (widened by our radius).
    const zones: Array<[number, number]> = [];
    for (const pr of w.projectiles) {
      if (pr.kind !== 'snowball') continue;
      let cx = NaN;
      if (pr.state === 'falling') {
        const dy = pr.groundY - 6 - pr.y;
        const disc = pr.vy * pr.vy + 2 * pr.gravity * dy;
        const tl = (-pr.vy + Math.sqrt(Math.max(0, disc))) / pr.gravity;
        if (tl < 0.62) cx = pr.x + pr.vx * tl;
      } else if (pr.state === 'burst' && pr.t <= 0.36) {
        cx = pr.x;
      }
      if (Number.isFinite(cx)) zones.push([cx - 40, cx + 40]);
    }
    zones.sort((a, b2) => a[0] - b2[0]);
    let dangerLo = NaN;
    let dangerHi = NaN;
    for (const z of zones) {
      if (Number.isNaN(dangerLo)) {
        dangerLo = z[0];
        dangerHi = z[1];
      } else if (z[0] <= dangerHi) {
        dangerHi = Math.max(dangerHi, z[1]);
      } else {
        if (p.x >= dangerLo && p.x <= dangerHi) break;
        dangerLo = z[0];
        dangerHi = z[1];
      }
    }
    if (!(p.x >= dangerLo && p.x <= dangerHi)) {
      dangerLo = NaN;
      dangerHi = NaN;
    }
    let dodging = 0;
    if (!Number.isNaN(dangerLo)) {
      const leftRoom = dangerLo - lo;
      const rightRoom = hi - dangerHi;
      const leftBlocked = dangerLo <= lo - 1;
      const rightBlocked = dangerHi >= hi - 1;
      if (leftBlocked && !rightBlocked) dodging = 1;
      else if (rightBlocked && !leftBlocked) dodging = -1;
      else dodging = leftRoom <= rightRoom ? -1 : 1;
    }

    // 3. Boss-specific positioning.
    if (dodging !== 0) {
      x = dodging;
    } else if (b.mode === 'recover' && b.hitsThisWindow === 0) {
      x = toward(b.x, 4); // dazed on the floor: run in and touch it
    } else if (b.mode === 'tell' || b.mode === 'attack') {
      if (b.attack === 'sweep') {
        x = toward(mid, 8);
        const approaching = b.mode === 'attack' && b.vx * (p.x - b.x) > 0;
        if (b.y > 158 && Math.abs(b.x - p.x) < 96 && (approaching || (b.mode === 'tell' && b.t > 0.4)))
          jumpNow();
        if (approaching && p.move === 'air' && Math.abs(b.x - p.x) < 70) x = b.vx > 0 ? 1 : -1;
      } else if (b.attack === 'drill') {
        const away = p.x >= b.drillTargetX ? 1 : -1;
        const tx = Math.min(hi, Math.max(lo, b.drillTargetX + away * 140));
        x = toward(tx, 6);
        if (Math.abs(p.x - b.drillTargetX) < 46) x = away;
      } else {
        x = toward(mid, 4); // volley: stay centred, dodge as the zones appear
      }
    } else {
      // entrance / idle / hurt / defeat: drift back to mid so the charge meets us there.
      x = toward(mid, 12);
    }
    if (threat && p.move === 'air') x = 0;

    const jump = this.t < this.jumpUntil;
    const inp: InputFrame = {
      ...emptyInput(),
      x,
      jumpPressed: jump && !this.prevJump,
      jumpHeld: jump,
      jumpReleased: !jump && this.prevJump,
    };
    this.prevJump = jump;
    this.t += FIXED_DT;
    return inp;
  }
}

interface FightResult {
  w: World;
  events: SimEvent[];
  hits: number;
  hurts: number;
  seconds: number;
  /** Ordered sequence of bossExposed / bossHit / bossDefeated events. */
  sequence: string[];
}

function playBossFight(difficulty: 'standard' | 'easy', maxSeconds = 90): FightResult {
  const w = new World(lv.raw, buildLevel(lv.raw), { difficulty, seed: 7 });
  w.debugPlaceAt('arena');
  expect(w.phase).toBe('boss');
  const bot = new BossBot(w);
  const events: SimEvent[] = [];
  const sequence: string[] = [];
  let hits = 0;
  let hurts = 0;
  let seconds = 0;
  const max = Math.ceil(maxSeconds / FIXED_DT);
  for (let i = 0; i < max; i++) {
    const ev = w.step(bot.tick());
    events.push(...ev);
    for (const e of ev) {
      if (e.type === 'bossHit') {
        hits += 1;
        sequence.push('hit');
      } else if (e.type === 'bossExposed') sequence.push('exposed');
      else if (e.type === 'bossDefeated') sequence.push('defeated');
      else if (e.type === 'hurt') hurts += 1;
    }
    seconds = (i + 1) * FIXED_DT;
    if (w.phase === 'results' || w.phase === 'gameover') break;
  }
  return { w, events, hits, hurts, seconds, sequence };
}

describe('Boss fight winnability (Captain Blubber)', () => {
  it('a reactive bot beats the boss on Standard without dying', () => {
    const { w, events, hits, hurts, seconds, sequence } = playBossFight('standard');

    // The fight ends on the results screen with the boss defeated.
    expect(w.phase).toBe('results');
    expect(w.ended).toBe(true);
    expect(w.boss.hp).toBe(0);
    expect(w.boss.mode).toBe('defeat');
    expect(hits).toBe(BOSS_MAX_HP);
    expect(seconds).toBeLessThan(60);

    // One hit per recovery window at most: every hit follows an exposed window and no
    // window is ever used twice; the fight closes with the defeat animation.
    let openWindows = 0;
    for (const s of sequence) {
      if (s === 'exposed')
        openWindows = 1; // a second exposure means a missed window
      else if (s === 'hit') {
        expect(openWindows).toBe(1);
        openWindows = 0;
      }
    }
    expect(sequence[sequence.length - 1]).toBe('defeated');
    expect(sequence.filter((s) => s === 'exposed').length).toBeGreaterThanOrEqual(BOSS_MAX_HP);
    expect(sequence.filter((s) => s === 'hit')).toHaveLength(BOSS_MAX_HP);
    expect(openWindows).toBe(0);

    // The bot survives: no deaths, no game over, at least one heart left, all lives intact.
    expect(w.deaths).toBe(0);
    expect(w.hearts).toBeGreaterThanOrEqual(1);
    expect(w.lives).toBe(5);
    expect(hurts).toBeLessThanOrEqual(3);
    expect(events.some((e) => e.type === 'death')).toBe(false);
    expect(events.some((e) => e.type === 'gameover')).toBe(false);

    // All three attacks were telegraphed and used before the fight ended.
    const tells = events.filter((e) => e.type === 'bossTell').map((e) => (e as { attack: string }).attack);
    expect(tells.slice(0, 5)).toEqual(['sweep', 'volley', 'drill', 'sweep', 'volley']);
    expect(events.some((e) => e.type === 'bossCharge')).toBe(true);
    expect(events.some((e) => e.type === 'bossVolley')).toBe(true);
    expect(events.some((e) => e.type === 'bossLand')).toBe(true);

    // Score: five hits are worth one boss bonus, and the summary reports a clear.
    expect(w.score).toBe(SCORE.boss);
    expect(events.filter((e) => e.type === 'bossDefeated')).toHaveLength(1);
    expect(events[events.length - 1]).toMatchObject({ type: 'results' });
    expect(w.summary()).toMatchObject({
      cleared: true,
      bossHp: 0,
      score: SCORE.boss,
      lives: 5,
      deaths: 0,
      difficulty: 'standard',
    });
    // Once the results are in, the run can no longer be persisted or hurt.
    expect(w.makeSnapshot()).toBeNull();
    expect(w.hurt('test', [])).toBe(false);
  });

  it('the same bot wins on Easy with unlimited lives available', () => {
    const { w, hits, seconds, sequence } = playBossFight('easy');
    expect(w.phase).toBe('results');
    expect(w.boss.hp).toBe(0);
    expect(hits).toBe(BOSS_MAX_HP);
    expect(sequence.filter((s) => s === 'exposed').length).toBeGreaterThanOrEqual(BOSS_MAX_HP);
    expect(sequence.filter((s) => s === 'hit')).toHaveLength(BOSS_MAX_HP);
    expect(sequence[sequence.length - 1]).toBe('defeated');
    expect(w.deaths).toBe(0);
    expect(w.lives).toBe(-1);
    expect(w.hearts).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThan(60);
    expect(w.summary()).toMatchObject({
      cleared: true,
      bossHp: 0,
      difficulty: 'easy',
      lives: -1,
      maxHearts: 5,
    });
  });
});
