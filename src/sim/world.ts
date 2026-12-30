/**
 * Pebble the Penguin — pure game simulation (no rendering, no DOM).
 *
 * `World.step(input)` advances exactly one fixed 1/60 s tick: the player
 * controller, pickup collection, checkpoints, hazards, enemies, the chase and
 * the boss fight. Everything the presentation layer needs is reported as a
 * list of SimEvents. Deterministic given the same inputs and the same seed.
 */
import { FIXED_DT, PLAYER_RADIUS } from '../config/physics';
import { DIFFICULTIES, difficultyFor, type DifficultyConfig, type DifficultyId } from '../config/difficulty';
import { EXTRA_LIFE_EVERY, HIT_INVULNERABILITY, SCORE } from '../config/scoring';
import type { BuiltLevel } from '../levels/loader';
import type {
  CheckpointDef,
  CollapseDef,
  HazardDef,
  IcicleDef,
  LevelJson,
  MachineryDef,
  SpikeDef,
} from '../levels/schema';
import {
  createPlayerState,
  emptyInput,
  type PlayerEvent,
  placeOnGround,
  stepPlayer,
  waterContaining,
  type InputFrame,
  type PlayerState,
  type SpawnAnchor,
  type WaterVolume,
  type WorldQuery,
} from '../physics/controller';
import { sampleChain, type Chain } from '../physics/surfaces';
import { createRng, hashString, type Rng } from '../utilities/rng';
import type { RunAnchor, RunSnapshot } from '../systems/save';
import { createEnemies, enemyOverlap, resetEnemy, updateEnemies, type EnemyCtx } from './enemies';
import {
  circleRectOverlap,
  createCollapse,
  createIcicle,
  createMachine,
  icicleHurtBox,
  resetCollapse,
  resetIcicle,
  syncMachine,
  updateCollapses,
  updateIcicles,
  updateMachines,
} from './hazards';
import {
  BOSS_TIMING,
  type BossArena,
  SHOCKWAVE_H,
  SHOCKWAVE_HALF_W,
  bossBox,
  bossContactHurts,
  bossVulnerable,
  createBossState,
  hitBoss,
  resetBoss,
  updateBoss,
} from './boss';
import type {
  BossState,
  ChaseState,
  CollapseState,
  EnemyState,
  IcicleState,
  MachineState,
  Phase,
  Projectile,
  SimEvent,
} from './types';

export interface GemRuntime {
  id: string;
  x: number;
  y: number;
  tint: number;
  taken: boolean;
}

export interface HealthRuntime {
  id: string;
  x: number;
  y: number;
  taken: boolean;
}

export interface WorldOptions {
  difficulty?: DifficultyId;
  /** Seed for gameplay randomness (snowball scatter). Defaults to a hash of the level id. */
  seed?: number;
}

export interface CheckpointRuntime {
  def: CheckpointDef;
  reached: boolean;
  healed: boolean;
}

interface RollbackSnapshot {
  anchor: RunAnchor;
  pebbles: Set<string>;
  health: Set<string>;
  score: number;
  checkpointIdx: number;
}

const PROJECTILE_GRAVITY = 1100;
const SNOWBALL_BURST_TIME = 0.3;
const SNOWBALL_BURST_RADIUS = 26;
const CHASE_FRONT_SPEED = 160;
const CHASE_BASE_Y = 420;

/** Result summary consumed by the results / game-over screens. */
export interface RunSummary {
  time: number;
  pebbles: number;
  pebblesTotal: number;
  score: number;
  hearts: number;
  maxHearts: number;
  lives: number;
  deaths: number;
  difficulty: DifficultyId;
  bossHp: number;
  cleared: boolean;
}

export class World {
  readonly level: LevelJson;
  readonly built: BuiltLevel;
  readonly query: WorldQuery;
  readonly player: PlayerState;
  readonly difficultyId: DifficultyId;
  readonly diff: DifficultyConfig;
  readonly arena: BossArena | null;

  phase: Phase = 'traversal';
  /** Run timer in seconds; runs through traversal, chase and boss, stops on results. */
  time = 0;
  /** Continuous animation clock (never reset). */
  clock = 0;
  ticks = 0;

  gems: GemRuntime[] = [];
  health: HealthRuntime[] = [];
  pebbles = new Set<string>();
  healthTaken = new Set<string>();
  score = 0;
  hearts: number;
  maxHearts: number;
  lives: number;
  nextExtraLife = EXTRA_LIFE_EVERY;

  checkpoints: CheckpointRuntime[] = [];
  respawnCheckpoint = -1;
  enemies: EnemyState[] = [];
  icicles: IcicleState[] = [];
  machines: MachineState[] = [];
  collapses: CollapseState[] = [];
  projectiles: Projectile[] = [];
  boss: BossState;
  chase: ChaseState = { frontX: 0, speed: CHASE_FRONT_SPEED, snowTimer: 1.5, ballsDropped: 0, active: false };

  /** Events generated during the most recent `step`. */
  events: SimEvent[] = [];
  hintsShown = new Set<string>();
  /** Countdown (s) of the death lock before respawning; > 0 while dead. */
  deathT = 0;
  /** True once the run has ended (results or game over). */
  ended = false;
  deaths = 0;

  private snapshot: RollbackSnapshot | null = null;
  private rng: Rng;
  private nextProjectileId = 1;
  private bossScored = false;
  private enemyWaterIds: number[] = [];
  private spikes: SpikeDef[] = [];
  private waterList: WaterVolume[] = [];
  private chainIndexById = new Map<string, number>();

  constructor(level: LevelJson, built: BuiltLevel, opts: WorldOptions = {}) {
    this.level = level;
    this.built = built;
    this.query = { geo: built.geo, waters: built.waters, bounds: built.bounds };
    this.difficultyId = opts.difficulty ?? 'standard';
    this.diff = DIFFICULTIES[this.difficultyId] ?? difficultyFor(this.difficultyId);
    this.maxHearts = this.diff.maxHearts;
    this.hearts = this.maxHearts;
    this.lives = this.diff.lives;
    this.player = makeFreshPlayer(built, built.spawn);
    this.rng = createRng((opts.seed ?? hashString(level.id)) | 0);
    this.arena = level.arena ? { x0: level.arena.x0, x1: level.arena.x1, floorY: level.arena.floorY } : null;
    this.boss = createBossState();

    for (const c of built.geo.chains) this.chainIndexById.set(c.id, c.index);
    this.waterList = built.waters;

    this.gems = level.gems.map((g, i) => ({
      id: g.id,
      x: g.x,
      y: g.y,
      tint: g.tint ?? i % 4,
      taken: false,
    }));
    this.health = level.health.map((h) => ({ id: h.id, x: h.x, y: h.y, taken: false }));
    this.checkpoints = level.checkpoints.map((def) => ({ def, reached: false, healed: false }));
    this.enemies = createEnemies(level.enemies);
    this.enemyWaterIds = level.enemies.map((d) => {
      const w = waterContaining(this.waterList, d.x, d.y);
      return w ? w.index : -1;
    });

    const hz: HazardDef[] = level.hazards;
    this.spikes = hz.filter((h): h is SpikeDef => h.type === 'spikes');
    this.icicles = hz.filter((h): h is IcicleDef => h.type === 'icicle').map((d, i) => createIcicle(d, i));
    this.machines = hz
      .filter((h): h is MachineryDef => h.type === 'machinery')
      .map((d, i) => createMachine(d, i));
    this.collapses = (level.collapsibles ?? [])
      .map((d: CollapseDef, i: number) => {
        const idx = this.chainIndexById.get(d.chain);
        return idx === undefined ? null : createCollapse(d, i, idx);
      })
      .filter((c): c is CollapseState => c !== null);

    this.updateMachinesAt(0);
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  /** Restore a persisted, unfinished run at its last safe anchor. */
  resumeFrom(snap: RunSnapshot): void {
    const valid = new Set<string>();
    for (const g of this.gems) valid.add(g.id);
    const validH = new Set<string>();
    for (const h of this.health) validH.add(h.id);
    this.pebbles = new Set(snap.pebbles.filter((id) => valid.has(id)));
    this.healthTaken = new Set(snap.health.filter((id) => validH.has(id)));
    for (const g of this.gems) g.taken = this.pebbles.has(g.id);
    for (const h of this.health) h.taken = this.healthTaken.has(h.id);
    this.score = snap.score;
    this.time = snap.time;
    this.lives = snap.lives;
    this.hearts = Math.min(this.maxHearts, Math.max(1, snap.hearts));
    this.nextExtraLife = (Math.floor(this.pebbles.size / EXTRA_LIFE_EVERY) + 1) * EXTRA_LIFE_EVERY;

    // Checkpoints up to the anchor count as reached.
    this.respawnCheckpoint = -1;
    if (snap.anchor === 'cp1') this.respawnCheckpoint = 0;
    if (snap.anchor === 'cp2') this.respawnCheckpoint = 1;
    this.checkpoints.forEach((cp, i) => {
      if (i <= this.respawnCheckpoint) {
        cp.reached = true;
        cp.healed = true;
      }
    });

    if (snap.anchor === 'arena' && this.arena) {
      this.placeAtAnchor('arena');
      this.enterArena(true);
    } else if (snap.anchor === 'chase') {
      this.placeAtAnchor('chase');
      this.enterChase(true);
    } else {
      this.placeAtAnchor(snap.anchor);
    }
    this.takeSnapshot(snap.anchor);
  }

  /** Snapshot for persistence (null once the run has ended). */
  makeSnapshot(): Omit<RunSnapshot, 'version' | 'savedAt'> | null {
    if (this.ended) return null;
    const anchor: RunAnchor =
      this.phase === 'boss'
        ? 'arena'
        : this.phase === 'chase'
          ? 'chase'
          : this.anchorName(this.currentCheckpointAnchor());
    return {
      levelId: this.level.id,
      contentVersion: this.level.contentVersion,
      difficulty: this.difficultyId,
      anchor,
      hearts: this.hearts,
      lives: this.lives,
      score: this.score,
      pebbles: [...this.pebbles],
      health: [...this.healthTaken],
      time: this.time,
    };
  }

  // ---------------------------------------------------------------------------
  // Main step
  // ---------------------------------------------------------------------------

  step(input: InputFrame = emptyInput()): SimEvent[] {
    const ev: SimEvent[] = [];
    this.events = ev;
    this.clock += FIXED_DT;
    this.ticks += 1;
    if (this.ended) return ev;

    // Death lock: wait, then respawn (or the run has already ended).
    if (this.deathT > 0) {
      this.deathT -= FIXED_DT;
      if (this.deathT <= 0) this.respawn();
      return ev;
    }

    this.time += FIXED_DT;
    const p = this.player;

    updateMachines(this.machines, FIXED_DT, this.clock, ev);

    // Collapsing ice.
    updateCollapses(
      this.collapses,
      FIXED_DT,
      {
        playerGroundedChain: p.move === 'ground' && !p.dead ? p.chain : -1,
        chainCentre: (idx) => {
          const b = this.built.geo.chains[idx].bbox;
          return { x: (b.minX + b.maxX) / 2, y: Math.max(b.minY, b.maxY) };
        },
      },
      this.built.geo.disabled,
      ev,
    );
    // If the tile under the player just broke, drop them into the air.
    if (p.move === 'ground' && this.built.geo.disabled.has(p.chain)) {
      p.move = 'air';
      p.airTime = 0;
      p.coyoteTimer = 0;
      p.jumpBufferTimer = 0;
      p.sliding = false;
      p.diving = false;
      p.vy += 30;
      p.chain = -1;
      p.s = 0;
      p.v = 0;
    }

    // --- Player controller -----------------------------------------------------
    const pev: PlayerEvent[] = [];
    if (!p.dead) stepPlayer(p, input, this.query, FIXED_DT, pev);
    this.emitPlayerEvents(pev, ev);

    if (p.dead || pev.includes('fell')) {
      this.onPlayerDied(ev);
      return ev;
    }

    // --- Pickups ----------------------------------------------------------------
    const pcx = p.x;
    const pcy = p.y;
    for (const g of this.gems) {
      if (g.taken) continue;
      if (Math.abs(g.x - pcx) <= 13 && Math.abs(g.y - pcy) <= 15) {
        g.taken = true;
        this.pebbles.add(g.id);
        this.score += SCORE.gem;
        ev.push({ type: 'gem', x: g.x, y: g.y, id: g.id, count: this.pebbles.size });
        if (this.lives >= 0 && this.pebbles.size >= this.nextExtraLife) {
          this.nextExtraLife += EXTRA_LIFE_EVERY;
          this.lives += 1;
          ev.push({ type: 'extraLife', lives: this.lives });
        }
      }
    }
    for (const h of this.health) {
      if (h.taken) continue;
      if (Math.abs(h.x - pcx) <= 14 && Math.abs(h.y - pcy) <= 16 && this.hearts < this.maxHearts) {
        h.taken = true;
        this.healthTaken.add(h.id);
        this.hearts = Math.min(this.maxHearts, this.hearts + 1);
        ev.push({ type: 'health', x: h.x, y: h.y });
      }
    }

    // --- Checkpoints ------------------------------------------------------------
    for (let i = 0; i < this.checkpoints.length; i++) {
      const cp = this.checkpoints[i];
      if (cp.reached) continue;
      if (i > this.respawnCheckpoint + 1) continue;
      if (Math.abs(p.x - cp.def.x) <= 26 && Math.abs(p.y - cp.def.y) <= 90) {
        cp.reached = true;
        this.respawnCheckpoint = i;
        // A checkpoint heals one heart, once per attempt.
        if (!cp.healed && this.hearts < this.maxHearts) {
          cp.healed = true;
          this.hearts = Math.min(this.maxHearts, this.hearts + 1);
        }
        cp.healed = true;
        ev.push({ type: 'checkpoint', id: cp.def.id, x: cp.def.x, y: cp.def.y });
        this.takeSnapshot(this.anchorName(this.currentCheckpointAnchor()));
      }
    }

    // --- Hints ---------------------------------------------------------------------
    for (const t of this.level.triggers) {
      if (t.type !== 'hint' || this.hintsShown.has(t.id)) continue;
      const w = t.w ?? 120;
      const h = t.h ?? 80;
      const x0 = t.x;
      const y0 = t.y ?? p.y - 60;
      if (p.x >= x0 && p.x <= x0 + w && p.y >= y0 && p.y <= y0 + h) {
        this.hintsShown.add(t.id);
        ev.push({ type: 'hint', id: t.id, text: t.text ?? '' });
      }
    }

    // --- Hazards -------------------------------------------------------------------
    for (const s of this.spikes) {
      if (circleRectOverlap(p.x, p.y, PLAYER_RADIUS, s.x, s.y, s.x + s.w, s.y + s.h)) {
        this.hurt(s.id, ev);
      }
    }
    updateIcicles(
      this.icicles,
      FIXED_DT,
      {
        playerX: p.x,
        playerY: p.y,
        telegraphScale: this.diff.telegraphScale,
        exposureScale: this.diff.exposureScale,
      },
      ev,
    );
    for (const ic of this.icicles) {
      const box = icicleHurtBox(ic);
      if (box && circleRectOverlap(p.x, p.y, PLAYER_RADIUS, box.x0, box.y0, box.x1, box.y1)) {
        this.hurt(ic.def.id, ev);
      }
    }
    for (const m of this.machines) {
      if (circleRectOverlap(p.x, p.y, PLAYER_RADIUS, m.x, m.y, m.x + m.def.w, m.y + m.def.h)) {
        this.hurt(m.def.id, ev);
      }
    }

    // --- Enemies -------------------------------------------------------------------
    if (this.enemies.length > 0) {
      const ectx: EnemyCtx = {
        dt: FIXED_DT,
        playerX: p.x,
        playerY: p.y,
        playerInWater: p.waterId >= 0,
        playerWaterId: p.waterId,
        playerSwimming: p.move === 'swim',
        telegraphScale: this.diff.telegraphScale,
        speedScale: this.diff.projectileSpeedScale,
        exposureScale: this.diff.exposureScale,
      };
      updateEnemies(this.enemies, ectx, this.enemyWaterIds, ev);
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (!enemyOverlap(e, p.x, p.y, PLAYER_RADIUS)) continue;
        const stomp = p.vy > 90 && p.y < e.y - 10 && p.move === 'air';
        const attackSlide = p.sliding && p.speed >= 140;
        const attackDive = p.diving && p.speed >= 200;
        let defeat = false;
        if (e.kind === 'aquabot') defeat = e.vulnerable;
        else defeat = stomp || attackSlide || attackDive;
        if (defeat) {
          e.alive = false;
          e.defeatedT = 0.9;
          this.score += SCORE.enemy;
          ev.push({ type: 'enemyDefeated', kind: e.kind, x: e.x, y: e.y, score: SCORE.enemy });
          if (stomp) {
            p.vy = -300;
            p.jumpCutArmed = false;
            p.diveAvailable = true;
            p.diving = false;
          }
        } else {
          this.hurt(e.kind, ev, e.x);
        }
      }
    }
    // Fade-out timers for defeated enemies.
    for (const e of this.enemies) {
      if (!e.alive && e.defeatedT > 0) e.defeatedT = Math.max(0, e.defeatedT - FIXED_DT);
    }

    // --- Projectiles (chase + boss volleys) -----------------------------------------
    for (const pr of this.projectiles) {
      if (pr.state === 'warn') {
        pr.t += FIXED_DT;
        if (pr.t >= pr.warn) {
          pr.state = 'falling';
          pr.t = 0;
          pr.vy = 0;
          pr.vx = 0;
          pr.gravity = PROJECTILE_GRAVITY;
        }
        continue;
      }
      if (pr.state === 'falling') {
        pr.vy += pr.gravity * FIXED_DT;
        pr.x += pr.vx * FIXED_DT;
        pr.y += pr.vy * FIXED_DT;
        if (pr.y >= pr.groundY - 6) {
          pr.y = pr.groundY - 6;
          pr.state = 'burst';
          pr.t = 0;
          ev.push({ type: 'snowBurst', x: pr.x, y: pr.groundY });
        }
        if (pr.harmful && circleCircle(p.x, p.y, PLAYER_RADIUS + 2, pr.x, pr.y, pr.radius)) {
          this.hurt('snowball', ev);
        }
        continue;
      }
      // burst
      pr.t += FIXED_DT;
      if (pr.harmful && pr.t <= SNOWBALL_BURST_TIME) {
        if (circleCircle(p.x, p.y, PLAYER_RADIUS, pr.x, pr.groundY - 8, SNOWBALL_BURST_RADIUS)) {
          this.hurt('snowball', ev);
        }
      }
      if (pr.t >= SNOWBALL_BURST_TIME + 0.15) pr.harmful = false;
    }
    this.projectiles = this.projectiles.filter(
      (pr) => !(pr.state === 'burst' && pr.t >= SNOWBALL_BURST_TIME + 0.2),
    );

    // --- Phase logic -------------------------------------------------------------------
    if (this.phase === 'traversal') {
      const finish = this.level.triggers.find((t) => t.type === 'finish');
      if (finish && p.x >= finish.x) this.enterChase(false, ev);
    } else if (this.phase === 'chase') {
      this.updateChase(ev);
      const at = this.level.triggers.find((t) => t.type === 'arena');
      if (at && p.x >= at.x && this.arena) this.enterArena(false, ev);
    } else if (this.phase === 'boss') {
      this.updateBossPhase(ev);
    }

    return ev;
  }

  // ---------------------------------------------------------------------------
  // Chase
  // ---------------------------------------------------------------------------

  private enterChase(resume: boolean, ev?: SimEvent[]): void {
    this.phase = 'chase';
    const chaseStart = this.level.arena?.chaseStartX ?? this.player.x;
    this.chase = {
      frontX: resume ? this.player.x - 150 : chaseStart - 18,
      speed: CHASE_FRONT_SPEED * this.diff.aggression,
      snowTimer: 1.6,
      ballsDropped: 0,
      active: true,
    };
    if (!resume) {
      ev?.push({ type: 'finish' });
      this.takeSnapshot('chase');
    }
  }

  private updateChase(ev: SimEvent[]): void {
    const p = this.player;
    const ch = this.chase;
    const arena = this.level.arena;
    const stopX = (arena?.arenaTriggerX ?? p.x + 500) - 10;
    ch.frontX = Math.min(stopX, ch.frontX + ch.speed * FIXED_DT);
    if (p.x - 12 < ch.frontX) {
      ch.frontX = Math.min(stopX, p.x - 34);
      this.hurt('avalanche', ev, p.x - 40);
    }
    if (!arena) return;
    ch.snowTimer -= FIXED_DT;
    if (ch.snowTimer <= 0 && this.phase === 'chase') {
      ch.snowTimer = 1.45 / this.diff.aggression;
      ch.ballsDropped += 1;
      const lead = p.vx * 0.35 + this.rng.range(-46, 46);
      const x = clamp(p.x + lead, (arena.chaseStartX ?? p.x) + 60, arena.arenaTriggerX - 20);
      const groundY = arena.floorY;
      this.spawnProjectile({
        kind: 'snowball',
        state: 'warn',
        x,
        y: groundY - CHASE_BASE_Y,
        vx: 0,
        vy: 0,
        gravity: 0,
        groundY,
        t: 0,
        warn: 0.78 * this.diff.telegraphScale,
        radius: 9,
        harmful: true,
      });
      ev.push({ type: 'chaseWarn', x, groundY });
    }
  }

  // ---------------------------------------------------------------------------
  // Boss
  // ---------------------------------------------------------------------------

  private enterArena(resume: boolean, ev?: SimEvent[]): void {
    if (!this.arena) return;
    this.phase = 'boss';
    this.chase.active = false;
    resetBoss(this.boss, this.arena, resume);
    this.bossScored = false;
    if (!resume) {
      ev?.push({ type: 'arena' });
      this.takeSnapshot('arena');
    }
  }

  private updateBossPhase(ev: SimEvent[]): void {
    const arena = this.arena;
    if (!arena) return;
    const p = this.player;
    const b = this.boss;

    // The ice wall of the chase seals the arena entrance.
    const leftWall = arena.x0 + 16;
    if (p.x < leftWall) {
      p.x = leftWall;
      if (p.vx < 0) p.vx = 0;
    }

    const prevMode = b.mode;
    updateBoss(b, {
      dt: FIXED_DT,
      arena,
      player: { x: p.x, y: p.y, vx: p.vx, vy: p.vy, onGround: p.move === 'ground' },
      diff: this.diff,
      events: ev,
      spawnProjectile: (pr) => this.spawnProjectile(pr),
    });

    if (b.mode === 'defeat' && prevMode !== 'defeat' && !this.bossScored) {
      this.bossScored = true;
      this.score += SCORE.boss;
    }
    if (b.mode === 'defeat' && b.t >= BOSS_TIMING.defeat) {
      this.phase = 'results';
      this.ended = true;
      ev.push({ type: 'results' });
      return;
    }

    // Shockwaves hug the floor: jump or dive over them.
    for (const sw of b.shockwaves) {
      if (sw.hit) continue;
      if (
        circleRectOverlap(
          p.x,
          p.y,
          PLAYER_RADIUS - 1,
          sw.x - SHOCKWAVE_HALF_W,
          arena.floorY - SHOCKWAVE_H,
          sw.x + SHOCKWAVE_HALF_W,
          arena.floorY,
        )
      ) {
        sw.hit = true;
        this.hurt('shockwave', ev, sw.x);
      }
    }

    // Player vs boss body.
    const box = bossBox(b);
    const touching = circleRectOverlap(p.x, p.y, PLAYER_RADIUS, box.x0, box.y0, box.x1, box.y1);
    if (touching) {
      if (bossVulnerable(b)) {
        if (hitBoss(b, p.x)) {
          ev.push({ type: 'bossHit', x: b.x, y: b.y, hp: b.hp });
          ev.push({ type: 'bossHurt', x: b.x, y: b.y });
          if (b.hp <= 0) {
            // Defeat begins after the hurt animation; scoring happens on the transition.
          }
        }
      } else if (bossContactHurts(b)) {
        this.hurt('boss', ev, b.x);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Damage, death, respawn
  // ---------------------------------------------------------------------------

  private emitPlayerEvents(names: PlayerEvent[], ev: SimEvent[]): void {
    const p = this.player;
    for (const n of names) {
      switch (n) {
        case 'jump':
          ev.push({ type: 'jump', x: p.x, y: p.y });
          break;
        case 'land':
          ev.push({ type: 'land', x: p.x, y: p.y, impact: 0 });
          break;
        case 'dive':
          ev.push({ type: 'dive', x: p.x, y: p.y });
          break;
        case 'splash':
          ev.push({ type: 'splash', x: p.x, y: p.y });
          break;
        case 'exitWater':
          ev.push({ type: 'exitWater', x: p.x, y: p.y });
          break;
        case 'slideStart':
          ev.push({ type: 'slideStart', x: p.x, y: p.y });
          break;
        case 'skid':
          ev.push({ type: 'skid', x: p.x, y: p.y });
          break;
        case 'bump':
          ev.push({ type: 'bump', x: p.x, y: p.y });
          break;
        case 'detach':
          ev.push({ type: 'detach', x: p.x, y: p.y });
          break;
        default:
          break;
      }
    }
  }

  /** Apply one heart of damage (honouring invulnerability). */
  hurt(source: string, ev: SimEvent[], fromX?: number): boolean {
    const p = this.player;
    if (p.dead || p.invuln > 0 || this.deathT > 0) return false;
    if (this.phase === 'results' || this.phase === 'gameover') return false;
    this.hearts -= 1;
    p.invuln = HIT_INVULNERABILITY;
    p.diving = false;
    p.sliding = false;
    // Small knockback away from the source (along the ground tangent if grounded).
    if (fromX !== undefined && p.move === 'ground') {
      const dir = p.x >= fromX ? 1 : -1;
      if (Math.abs(p.v) < 160) p.v = dir * 170;
      p.v = dir * Math.abs(p.v) * 0.6 + dir * 90;
    } else if (fromX !== undefined) {
      p.vx = (p.x >= fromX ? 1 : -1) * 150;
      p.vy = Math.min(p.vy, -170);
    }
    ev.push({ type: 'hurt', x: p.x, y: p.y, source });
    if (this.hearts <= 0) this.onPlayerDied(ev);
    return true;
  }

  private onPlayerDied(ev: SimEvent[]): void {
    const p = this.player;
    p.dead = true;
    p.vx = 0;
    p.vy = 0;
    this.deaths += 1;
    this.projectiles = [];
    if (this.lives > 0) this.lives -= 1;
    ev.push({ type: 'death', x: p.x, y: p.y });
    if (this.lives === 0) {
      this.phase = 'gameover';
      this.ended = true;
      this.deathT = 0;
      ev.push({ type: 'gameover' });
      return;
    }
    this.deathT = this.diff.deathLock;
  }

  private currentCheckpointAnchor(): number {
    return this.respawnCheckpoint;
  }

  private anchorName(idx: number): RunAnchor {
    if (idx === 0) return 'cp1';
    if (idx === 1) return 'cp2';
    return 'spawn';
  }

  private anchorFor(name: RunAnchor): SpawnAnchor {
    switch (name) {
      case 'cp1':
      case 'cp2': {
        const a = this.built.checkpointAnchors[name];
        if (a) return a;
        return this.built.spawn;
      }
      case 'chase': {
        const idx = this.chainIndexById.get('ch_floor_a');
        if (idx !== undefined) return { chain: idx, s: 2, v: 0, facing: 1 };
        return this.built.spawn;
      }
      case 'arena': {
        const idx = this.chainIndexById.get('ar_floor');
        if (idx !== undefined) return { chain: idx, s: 220, v: 0, facing: 1 };
        return this.built.spawn;
      }
      default:
        return this.built.spawn;
    }
  }

  private placeAtAnchor(name: RunAnchor): void {
    placeOnGround(this.player, this.built.geo, this.anchorFor(name));
    this.player.invuln = 1.3;
    this.player.dead = false;
  }

  /** Reset dynamic world state (enemies, hazards, projectiles). */
  private resetDynamics(): void {
    for (const e of this.enemies) resetEnemy(e);
    for (const ic of this.icicles) resetIcicle(ic);
    for (const m of this.machines) syncMachine(m, this.clock);
    for (const c of this.collapses) resetCollapse(c, this.built.geo.disabled);
    this.projectiles = [];
    this.boss.shockwaves = [];
  }

  private respawn(): void {
    const easy = this.diff.checkpointRespawn && this.snapshot !== null;
    let anchor: RunAnchor;
    if (easy && this.snapshot) {
      const s = this.snapshot;
      anchor = s.anchor;
      // Easy: roll back score, pebbles and collected pickups to the checkpoint snapshot.
      this.pebbles = new Set(s.pebbles);
      this.healthTaken = new Set(s.health);
      for (const g of this.gems) g.taken = this.pebbles.has(g.id);
      for (const h of this.health) h.taken = this.healthTaken.has(h.id);
      this.score = s.score;
      this.respawnCheckpoint = s.checkpointIdx;
      this.nextExtraLife = (Math.floor(this.pebbles.size / EXTRA_LIFE_EVERY) + 1) * EXTRA_LIFE_EVERY;
      this.hearts = this.maxHearts;
    } else {
      anchor =
        this.phase === 'boss'
          ? 'arena'
          : this.phase === 'chase'
            ? 'chase'
            : this.anchorName(this.respawnCheckpoint);
      this.hearts = this.maxHearts;
    }
    this.resetDynamics();
    // Reset hazard-internal state that is not player data.
    for (const cp of this.checkpoints) {
      if (this.diff.checkpointRespawn && cp.reached) cp.healed = true;
    }
    this.placeAtAnchor(anchor);
    if (anchor === 'arena' && this.arena) {
      this.phase = 'boss';
      this.chase.active = false;
      resetBoss(this.boss, this.arena, true);
      this.bossScored = false;
    } else if (anchor === 'chase') {
      this.phase = 'chase';
      this.chase = {
        frontX: this.player.x - 150,
        speed: CHASE_FRONT_SPEED * this.diff.aggression,
        snowTimer: 1.8,
        ballsDropped: 0,
        active: true,
      };
    } else {
      this.phase = 'traversal';
      this.chase.active = false;
    }
    this.events.push({ type: 'respawn', x: this.player.x, y: this.player.y, anchor });
  }

  private takeSnapshot(anchor: RunAnchor): void {
    this.snapshot = {
      anchor,
      pebbles: new Set(this.pebbles),
      health: new Set(this.healthTaken),
      score: this.score,
      checkpointIdx: this.respawnCheckpoint,
    };
  }

  private spawnProjectile(p: Omit<Projectile, 'id'>): void {
    this.projectiles.push({ ...p, id: this.nextProjectileId++ });
  }

  private updateMachinesAt(time: number): void {
    for (const m of this.machines) syncMachine(m, time);
  }

  /**
   * Development / test helper: teleport to a safe anchor (spawn, cp1, cp2,
   * chase start or the arena) with the matching phase. Marks earlier
   * checkpoints as reached. Not exposed in production builds.
   */
  debugPlaceAt(anchor: RunAnchor): void {
    this.deathT = 0;
    this.ended = false;
    this.projectiles = [];
    this.resetDynamics();
    if (anchor === 'cp1') {
      this.respawnCheckpoint = 0;
      this.checkpoints.forEach((cp, i) => {
        if (i <= 0) {
          cp.reached = true;
          cp.healed = true;
        }
      });
    } else if (anchor === 'cp2' || anchor === 'chase' || anchor === 'arena') {
      this.respawnCheckpoint = Math.max(this.respawnCheckpoint, Math.min(1, this.checkpoints.length - 1));
      this.checkpoints.forEach((cp) => {
        cp.reached = true;
        cp.healed = true;
      });
    }
    if (anchor === 'arena' && this.arena) {
      this.placeAtAnchor('arena');
      this.enterArena(false);
      this.boss.t = -1.2;
    } else if (anchor === 'chase') {
      this.placeAtAnchor('chase');
      this.enterChase(false);
    } else {
      this.placeAtAnchor(anchor);
      this.phase = 'traversal';
      this.chase.active = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Introspection helpers (HUD, tests, debug hooks)
  // ---------------------------------------------------------------------------

  get pebblesTotal(): number {
    return this.gems.length;
  }

  get finished(): boolean {
    return this.phase === 'results';
  }

  /** Short summary used by the results screen. */
  summary(): RunSummary {
    return {
      time: this.time,
      pebbles: this.pebbles.size,
      pebblesTotal: this.gems.length,
      score: this.score,
      hearts: this.hearts,
      maxHearts: this.maxHearts,
      lives: this.lives,
      deaths: this.deaths,
      difficulty: this.difficultyId,
      bossHp: this.boss.hp,
      cleared: this.phase === 'results',
    };
  }
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------
function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function circleCircle(ax: number, ay: number, ar: number, bx: number, by: number, br: number): boolean {
  const dx = ax - bx;
  const dy = ay - by;
  const r = ar + br;
  return dx * dx + dy * dy <= r * r;
}

/** Build a fresh player state standing on the given anchor. */
export function makeFreshPlayer(built: BuiltLevel, anchor: SpawnAnchor): PlayerState {
  const p = createPlayerState();
  placeOnGround(p, built.geo, anchor);
  return p;
}

/** Sample helper for renderers: surface point plus tangent/normal at chain arc-length s. */
export function sampleAt(chain: Chain, s: number): ReturnType<typeof sampleChain> {
  return sampleChain(chain, s);
}
