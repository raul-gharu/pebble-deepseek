/**
 * GameScene — the playable level: fixed-step simulation, world rendering, camera,
 * HUD feed, audio events and save checkpoints.
 *
 * The scene owns no physics of its own: every tick comes from `World.step(input)`
 * (src/sim/world.ts). This file only turns World state into pixels and sound.
 */
import Phaser from 'phaser';
import { getApp } from './context';
import { getLevel, zoneAt, type LevelEntry } from '../levels/registry';
import { World } from '../sim/world';
import { FixedStepper } from '../sim/fixedStep';
import { VIEW_H, VIEW_W } from '../config/game';
import type { DifficultyId } from '../config/difficulty';
import type { RunSnapshot } from '../systems/save';
import type { InputFrame } from '../physics/controller';
import type { SimEvent } from '../sim/types';
import type { BossMode } from '../sim/types';
import type { MusicId } from '../rendering/assets';
import type { EnemyKind } from '../sim/types';
import type { Chain } from '../physics/surfaces';
import { TerrainRenderer, chainPolyline, drawWater } from '../rendering/TerrainRenderer';
import { ADHESION_TOLERANCE } from '../config/physics';
import { Backdrop } from '../rendering/Parallax';
import { PROP_INDEX } from '../rendering/assets';
import { ICICLE_HALF_W, ICICLE_H } from '../sim/hazards';
import { SHOCKWAVE_H, SHOCKWAVE_HALF_W } from '../sim/boss';
import type { HUDState } from '../ui/ui';

export interface GameSceneData {
  levelId: string;
  difficulty: DifficultyId;
  snapshot?: RunSnapshot | null;
  lab?: boolean;
}

type Zone = 'coast' | 'cavern' | 'sunset';

const CAM_LOOKAHEAD = 0.26;
const CAM_LOOKAHEAD_MAX = 84;
const CAM_LERP = 9;
const CAM_LERP_Y = 6;
const BOSS_ZOOM = 0.7;

interface Flake {
  img: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  phase: number;
}

const ENEMY_ORIGIN: Record<EnemyKind, [number, number]> = {
  frostbot: [0.5, 29 / 32],
  snowhopper: [0.5, 1],
  aquabot: [0.5, 0.5],
};

export class GameScene extends Phaser.Scene {
  private app!: ReturnType<typeof getApp>;
  private entry!: LevelEntry;
  private world!: World;
  private stepper = new FixedStepper();
  private isLab = false;
  private paused = false;
  private ended = false;

  private terrain!: TerrainRenderer;
  private waterG!: Phaser.GameObjects.Graphics;
  private staticG!: Phaser.GameObjects.Graphics;
  private fxG!: Phaser.GameObjects.Graphics;
  private backdrops!: Record<Zone, Backdrop>;
  private bgAlpha: Record<Zone, number> = { coast: 1, cavern: 0, sunset: 0 };

  private player!: Phaser.GameObjects.Sprite;
  private boss!: Phaser.GameObjects.Sprite;
  private gemSprites: Phaser.GameObjects.Sprite[] = [];
  private healthSprites: Phaser.GameObjects.Sprite[] = [];
  private enemySprites: Phaser.GameObjects.Sprite[] = [];
  private projSprites: Phaser.GameObjects.Sprite[] = [];
  private burstSprites: Phaser.GameObjects.Sprite[] = [];
  private flakes: Flake[] = [];
  private debugText: Phaser.GameObjects.Text | null = null;

  private camX = 0;
  private camY = 0;
  private camZoom = 1;
  private visT = 0;
  private hurtT = 0;
  private landT = 0;
  private idleT = 0;
  private curAnim = '';
  private saveTimer = 0;
  private collapseSig = '';
  private prevPhase = '';
  private zone: Zone = 'coast';
  private bossDead = false;

  constructor() {
    super('Game');
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  create(data: GameSceneData): void {
    const app = getApp();
    this.app = app;
    this.isLab = !!data.lab;
    this.entry = getLevel(data.levelId);
    this.world = new World(this.entry.raw, this.entry.built, { difficulty: data.difficulty });
    if (data.snapshot) this.world.resumeFrom(data.snapshot);
    this.stepper = new FixedStepper();
    this.paused = false;
    this.ended = false;
    this.visT = 0;
    this.hurtT = 0;
    this.landT = 0;
    this.idleT = 0;
    this.curAnim = '';
    this.saveTimer = 0;
    this.collapseSig = '';
    this.prevPhase = this.world.phase;
    this.bossDead = false;
    this.gemSprites = [];
    this.healthSprites = [];
    this.enemySprites = [];
    this.projSprites = [];
    this.burstSprites = [];
    this.flakes = [];

    const cam = this.cameras.main;
    cam.setBackgroundColor('#162b4a');
    cam.setRoundPixels(true);

    const level = this.entry.raw;
    const zoneFn = (x: number): Zone => zoneAt(level, x);

    // --- backdrops (created first so they sit at the back of the display list)
    this.backdrops = {
      coast: new Backdrop(
        this,
        'sky_coast',
        [
          { key: 'far_coast', factor: 0.12 },
          { key: 'mid_coast', factor: 0.3 },
        ],
        -40,
      ),
      cavern: new Backdrop(
        this,
        'sky_cavern',
        [
          { key: 'far_cavern', factor: 0.12 },
          { key: 'mid_cavern', factor: 0.3 },
        ],
        -40,
      ),
      sunset: new Backdrop(this, 'sky_sunset', [{ key: 'mid_sunset', factor: 0.24 }], -40),
    };
    this.bgAlpha = { coast: 0, cavern: 0, sunset: 0 };

    // --- terrain, water, statics
    this.terrain = new TerrainRenderer(this, this.entry.built, zoneFn);
    this.staticG = this.add.graphics().setDepth(-4);
    this.waterG = this.add.graphics().setDepth(-2);
    this.fxG = this.add.graphics().setDepth(14);
    this.drawStatic();

    // --- decor props
    for (const d of level.decor ?? []) {
      const frame = PROP_INDEX[d.kind];
      if (frame === undefined) continue;
      this.add
        .sprite(d.x, d.y, 'props', frame)
        .setOrigin(0.5, 1)
        .setScale(d.scale ?? 1)
        .setFlipX(!!d.flip)
        .setDepth(-3);
    }

    // --- signs
    for (const s of level.signs ?? []) {
      this.add
        .text(s.x, s.y - 28, s.text, {
          fontFamily: 'monospace',
          fontSize: '8px',
          color: '#f1f0df',
          backgroundColor: '#1b2f4a',
          padding: { x: 3, y: 2 },
          align: 'center',
        })
        .setOrigin(0.5, 1)
        .setDepth(-1);
    }

    // --- pickups
    this.gemSprites = this.world.gems.map((g) =>
      this.add.sprite(g.x, g.y, 'gems', (g.tint ?? 0) * 2).setDepth(1),
    );
    this.healthSprites = this.world.health.map((h) => this.add.sprite(h.x, h.y, 'health', 0).setDepth(1));

    // --- enemies
    this.enemySprites = this.world.enemies.map((e) => {
      const [ox, oy] = ENEMY_ORIGIN[e.kind];
      const spr = this.add.sprite(e.x, e.y, e.kind, 0).setOrigin(ox, oy).setDepth(4);
      if (e.kind === 'frostbot') spr.play('frostbot-move');
      return spr;
    });

    // --- boss
    this.boss = this.add
      .sprite(0, 0, 'boss', 0)
      .setOrigin(0.5, 40 / 72)
      .setDepth(8)
      .setVisible(false);

    // --- player
    const p = this.world.player;
    this.player = this.add
      .sprite(p.x, p.y, 'pebble', 0)
      .setOrigin(22 / 48, 30 / 48)
      .setDepth(6);

    // --- ambient snow
    for (let i = 0; i < 26; i++) {
      const img = this.add.image(0, 0, 'fx', 3).setDepth(13).setAlpha(0.55).setScale(0.35);
      this.flakes.push({
        img,
        vx: -6 - Math.random() * 10,
        vy: 12 + Math.random() * 18,
        phase: Math.random() * 6.28,
      });
    }

    if (this.isLab) {
      this.debugText = this.add
        .text(4, 4, '', {
          fontFamily: 'monospace',
          fontSize: '8px',
          color: '#ffffff',
          backgroundColor: '#0b1420cc',
          padding: { x: 3, y: 2 },
        })
        .setScrollFactor(0)
        .setDepth(1000);
    }

    // --- camera start
    const vw = VIEW_W;
    const vh = VIEW_H;
    this.camZoom = 1;
    this.camX = p.x;
    this.camY = p.y - 30;
    this.clampCamera(vw, vh, true);
    cam.setZoom(this.camZoom);
    cam.setScroll(Math.round(this.camX - VIEW_W / 2), Math.round(this.camY - VIEW_H / 2));

    // NB: game state started by app just before the scene starts (music, HUD)
    app.onGameSceneReady(this);
  }

  /** Called by GameApp when the pause menu opens/closes. */
  setPaused(v: boolean): void {
    this.paused = v;
  }

  /** Read-only access for tests and the HUD. */
  getWorld(): World {
    return this.world;
  }

  hudState(): HUDState {
    const w = this.world;
    return {
      hearts: w.hearts,
      maxHearts: w.maxHearts,
      lives: w.lives,
      difficulty: w.difficultyId,
      pebbles: w.pebbles.size,
      pebblesTotal: w.pebblesTotal,
      score: w.score,
      time: w.time,
      bossHp: w.boss.hp,
      bossMax: w.boss.maxHp,
      bossActive: w.phase === 'boss' && !this.bossDead,
    };
  }

  // ---------------------------------------------------------------------------
  // Static props drawn once (spikes, machine housings, sign posts, lighthouse)
  // ---------------------------------------------------------------------------

  private drawStatic(): void {
    const g = this.staticG;
    const level = this.entry.raw;
    // sign posts
    for (const s of level.signs ?? []) {
      g.fillStyle(0x5a3a22, 1).fillRect(s.x - 2, s.y - 22, 4, 22);
      g.fillStyle(0x7a5230, 1).fillRect(s.x - 14, s.y - 26, 28, 6);
    }
    // hazards
    for (const h of level.hazards) {
      if (h.type === 'spikes') {
        g.fillStyle(0x5f7789, 1).fillRect(h.x, h.y + h.h - 4, h.w, 4);
        g.fillStyle(0xd6e4ee, 1);
        const n = Math.max(1, Math.round(h.w / 7));
        for (let i = 0; i < n; i++) {
          const x0 = h.x + (h.w * i) / n;
          const x1 = h.x + (h.w * (i + 1)) / n;
          g.fillTriangle(x0, h.y + h.h, x1, h.y + h.h, (x0 + x1) / 2, h.y);
        }
      } else if (h.type === 'machinery') {
        // housing / rail mount (the moving head is drawn every frame)
        g.fillStyle(0x28384c, 1);
        g.fillStyle(0x3a4c5b, 1);
        if (h.axis === 'y') {
          g.fillRect(h.x + 3, h.y - 16, h.w - 6, 16);
          g.fillStyle(0xe3a44a, 1).fillRect(h.x + h.w / 2 - 3, h.y - 10, 6, 6);
        } else {
          g.fillRect(h.x - 16, h.y + 3, 16, h.h - 6);
          g.fillStyle(0xe3a44a, 1).fillRect(h.x - 10, h.y + h.h / 2 - 3, 6, 6);
        }
      }
    }
    // arena boundary lamps
    const arena = this.entry.raw.arena;
    if (arena) {
      for (const x of [arena.x0 - 6, arena.x1 + 6]) {
        g.fillStyle(0x28384c, 1).fillRect(x - 4, arena.floorY - 46, 8, 46);
        g.fillStyle(0xe3a44a, 1).fillCircle(x, arena.floorY - 50, 5);
        g.fillStyle(0xffd447, 0.3).fillCircle(x, arena.floorY - 50, 9);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------------

  override update(_time: number, delta: number): void {
    if (!this.world) return;
    if (this.paused) return;
    const app = this.app;
    const world = this.world;
    const dt = Math.min(delta, 100) / 1000;
    this.visT += dt;

    if (!this.ended) {
      if (!this.isLab && app.input.consumePause()) {
        app.pauseGame();
        return;
      }
      if (this.isLab && Phaser.Input.Keyboard.JustDown(this.input.keyboard!.addKey('R')))
        this.world.debugPlaceAt('spawn');
      const steps = this.stepper.advance(dt);
      for (let i = 0; i < steps; i++) {
        const input: InputFrame = app.input.poll();
        const ev = world.step(input);
        if (ev.length) this.onEvents(ev);
        if (world.phase === 'results' || world.phase === 'gameover') break;
      }
      // periodic autosave during the traversal
      this.saveTimer += dt;
      if (this.saveTimer >= 2) {
        this.saveTimer = 0;
        if (world.phase === 'traversal' && !this.isLab) app.persistRun(world.makeSnapshot());
      }
      if (world.phase !== this.prevPhase) this.onPhaseChange(this.prevPhase, world.phase);
      this.prevPhase = world.phase;
    }

    this.syncToWorld(dt);
    app.updateHud(this.hudState());

    if (!this.ended) {
      if (world.phase === 'results') {
        this.ended = true;
        app.onRunCleared(world.summary());
      } else if (world.phase === 'gameover') {
        this.ended = true;
        app.onRunGameOver(world.summary());
      }
    }
  }

  private onPhaseChange(_from: string, to: string): void {
    const app = this.app;
    if (to === 'chase' || to === 'boss') {
      app.audio.playMusic('boss');
    } else if (to === 'traversal') {
      app.audio.playMusic(this.entry.raw.music as MusicId);
    }
  }

  private onEvents(ev: SimEvent[]): void {
    const app = this.app;
    app.audio.handleEvents(ev);
    const w = this.world;
    for (const e of ev) {
      switch (e.type) {
        case 'hint':
          app.ui.toast(e.text, 4800);
          break;
        case 'checkpoint':
          app.persistRun(w.makeSnapshot());
          app.ui.banner('Checkpoint!', 1300);
          break;
        case 'finish':
          app.persistRun(w.makeSnapshot());
          app.ui.banner('The Harbour Chase!', 1700, true);
          break;
        case 'arena':
          app.persistRun(w.makeSnapshot());
          app.ui.banner('Captain Blubber!', 1800, true);
          break;
        case 'hurt':
          this.hurtT = 0.35;
          this.shake(4, 180);
          this.spawnBurst(w.player.x, w.player.y - 8, 0.8);
          break;
        case 'death':
          this.shake(5, 260);
          break;
        case 'extraLife':
          app.ui.banner('Extra life!', 1400);
          break;
        case 'enemyDefeated':
          this.spawnBurst(e.x, e.y, 1);
          break;
        case 'icicleShatter':
          this.spawnBurst(e.x, e.y, 0.9);
          break;
        case 'snowBurst':
          this.spawnBurst(e.x, e.y, 0.8);
          break;
        case 'collapseCrack':
        case 'collapseBreak':
        case 'collapseRespawn':
          this.terrain.invalidate();
          break;
        case 'bossLand':
          this.shake(6, 280);
          this.spawnBurst(e.x, e.y, 1.2);
          break;
        case 'bossHit':
          this.shake(5, 200);
          this.spawnBurst(e.x, e.y, 1.3);
          break;
        case 'bossDefeated':
          this.bossDead = false;
          app.ui.banner('Captain Blubber defeated!', 2200);
          break;
        case 'land':
          this.landT = 0.12;
          break;
        default:
          break;
      }
    }
  }

  private shake(intensity: number, ms: number): void {
    const s = this.app.settings;
    if (s.reducedMotion || !s.screenShake) return;
    const cam = this.cameras.main;
    cam.shake(ms, intensity / VIEW_W);
  }

  // ---------------------------------------------------------------------------
  // Camera
  // ---------------------------------------------------------------------------

  private clampCamera(vw: number, vh: number, _snap = false): void {
    const b = this.world.query.bounds;
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const halfW = vw / 2;
    const halfH = vh / 2;
    if (w <= vw) this.camX = b.minX + w / 2;
    else this.camX = Math.max(b.minX + halfW, Math.min(b.maxX - halfW, this.camX));
    if (h <= vh) this.camY = b.minY + h / 2;
    else this.camY = Math.max(b.minY + halfH, Math.min(b.maxY - halfH, this.camY));
  }

  private updateCamera(dt: number): void {
    const w = this.world;
    const p = w.player;
    const phase = w.phase;
    const reduced = this.app.settings.reducedMotion;
    const zoomTarget = phase === 'boss' ? BOSS_ZOOM : 1;
    const zLerp = reduced ? 1 : Math.min(1, dt * 3.2);
    this.camZoom += (zoomTarget - this.camZoom) * zLerp;
    const vw = VIEW_W / this.camZoom;
    const vh = VIEW_H / this.camZoom;

    let tx: number;
    let ty: number;
    if (phase === 'boss' && w.arena) {
      const a = w.arena;
      tx = Math.max(a.x0 + vw / 2, Math.min(a.x1 - vw / 2, p.x + Phaser.Math.Clamp(p.vx * 0.12, -30, 30)));
      ty = a.floorY + 34 - vh / 2;
    } else {
      const look = Phaser.Math.Clamp(p.vx * CAM_LOOKAHEAD, -CAM_LOOKAHEAD_MAX, CAM_LOOKAHEAD_MAX);
      tx = p.x + look;
      ty = p.y - 32;
      if (phase === 'chase' && w.chase.active) {
        // Frame the avalanche wall (about 20-30% from the left) and the runner
        // together, keeping the player between 38% and 62% of the view.
        const byFront = w.chase.frontX + vw * 0.3;
        tx = Phaser.Math.Clamp(byFront, p.x - vw * 0.12, p.x + vw * 0.12);
      }
    }
    const kx = reduced ? 1 : Math.min(1, dt * CAM_LERP);
    const ky = reduced ? 1 : Math.min(1, dt * CAM_LERP_Y);
    this.camX += (tx - this.camX) * kx;
    this.camY += (ty - this.camY) * ky;
    this.clampCamera(vw, vh);

    const cam = this.cameras.main;
    cam.setZoom(this.camZoom);
    // NB: a Phaser camera's scroll is measured in unscaled game units around its
    // midpoint (scroll + VIEW/2), independent of zoom — zoom only widens the view.
    cam.setScroll(Math.round(this.camX - VIEW_W / 2), Math.round(this.camY - VIEW_H / 2));
  }

  // ---------------------------------------------------------------------------
  // Rendering sync
  // ---------------------------------------------------------------------------

  private syncToWorld(dt: number): void {
    const w = this.world;
    const p = w.player;
    this.updateCamera(dt);
    const cam = this.cameras.main;
    const z = cam.zoom;
    const vw = VIEW_W / z;
    const vh = VIEW_H / z;
    // Visible world span: the view is centred on scroll + VIEW/2 with size VIEW/zoom.
    const camL = cam.scrollX + (VIEW_W - vw) / 2;
    const camR = camL + vw;
    const L = camL - 48;
    const R = camR + 48;

    // --- backdrop cross-fade by zone
    const zt = zoneAt(this.entry.raw, this.camX);
    const zoneKey: Zone = zt === 'cavern' ? 'cavern' : zt === 'sunset' ? 'sunset' : 'coast';
    if (zoneKey !== this.zone) this.zone = zoneKey;
    for (const k of ['coast', 'cavern', 'sunset'] as Zone[]) {
      const target = k === this.zone ? 1 : 0;
      if (this.app.settings.reducedMotion) this.bgAlpha[k] = target;
      else this.bgAlpha[k] += (target - this.bgAlpha[k]) * Math.min(1, dt * 3);
      const bd = this.backdrops[k];
      bd.setVisible(this.bgAlpha[k] > 0.01);
      bd.setAlpha(Math.max(0, Math.min(1, this.bgAlpha[k])));
      bd.update(this.camX, z);
    }

    // --- terrain chunks
    const sig = this.collapseSigOf();
    if (sig !== this.collapseSig) {
      this.collapseSig = sig;
      this.terrain.invalidate();
    }
    this.terrain.sync(camL, camR);
    drawWater(this.waterG, this.entry.built, this.visT, camL, camR, (x) => zoneAt(this.entry.raw, x));

    // --- player
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.landT = Math.max(0, this.landT - dt);
    if (Math.abs(p.vx) < 12 && p.move === 'ground') this.idleT += dt;
    else this.idleT = 0;
    const anim = this.playerAnim();
    if (anim !== this.curAnim) {
      this.curAnim = anim;
      this.player.play(`pebble-${anim}`, true);
    }
    this.player.setPosition(p.x, p.y);
    this.player.setRotation(p.move === 'swim' && !p.dead ? p.angle : p.angle);
    this.player.setFlipX(p.facing < 0 && p.move !== 'swim');
    if (p.invuln > 0 && !p.dead) {
      this.player.setAlpha(Math.floor(this.visT * 18) % 2 === 0 ? 0.35 : 1);
    } else {
      this.player.setAlpha(1);
    }
    const pv = p.dead ? false : true;
    this.player.setVisible(pv);

    // --- boss
    this.syncBoss();

    // --- enemies
    this.syncEnemies(L, R);

    // --- pickups
    const tMs = this.visT * 1000;
    for (let i = 0; i < this.gemSprites.length; i++) {
      const g = w.gems[i];
      const spr = this.gemSprites[i];
      if (g.taken || g.x < L || g.x > R) {
        spr.setVisible(false);
        continue;
      }
      spr.setVisible(true);
      spr.setFrame((g.tint ?? 0) * 2 + (Math.floor(tMs / 280 + i * 0.37) % 2));
    }
    for (let i = 0; i < this.healthSprites.length; i++) {
      const h = w.health[i];
      const spr = this.healthSprites[i];
      if (h.taken || h.x < L || h.x > R) {
        spr.setVisible(false);
        continue;
      }
      spr.setVisible(true);
      spr.setFrame(Math.floor(tMs / 380 + i) % 2);
    }

    // --- projectiles (airborne snowballs)
    for (let i = 0; i < w.projectiles.length; i++) {
      const pr = w.projectiles[i];
      let spr = this.projSprites[i];
      if (!spr) {
        spr = this.add.sprite(0, 0, 'fx', 0).setDepth(11);
        this.projSprites[i] = spr;
      }
      if (pr.state === 'falling') {
        spr
          .setVisible(true)
          .setPosition(pr.x, pr.y)
          .setScale(Math.max(0.6, pr.radius / 7));
      } else {
        spr.setVisible(false);
      }
    }
    for (let i = w.projectiles.length; i < this.projSprites.length; i++)
      this.projSprites[i].setVisible(false);

    // --- ambient snow
    const top = cam.scrollY;
    for (const f of this.flakes) {
      f.phase += dt * 1.2;
      f.img.x += (f.vx + Math.sin(f.phase) * 9) * dt;
      f.img.y += f.vy * dt;
      if (f.img.y > top + vh + 6 || f.img.x < camL - 6) {
        f.img.y = top - 6 + Math.random() * 12;
        f.img.x = camL + Math.random() * (vw + 40);
      }
      if (f.img.x > camR + 10) f.img.x = camL - 6;
    }

    this.drawFx(L, R, cam.scrollY - 40, cam.scrollY + vh + 40);

    if (this.debugText) {
      const chain = p.chain >= 0 ? w.built.geo.chains[p.chain] : undefined;
      const tx = Math.cos(p.angle);
      const ty = Math.sin(p.angle);
      const nx = ty;
      const ny = -tx;
      const fps = Math.round(this.game.loop.actualFps);
      const adh =
        p.move === 'ground'
          ? `${p.adhesion.toFixed(0)} ${p.adhesion < -ADHESION_TOLERANCE ? 'DETACH' : 'ok'} (limit ${-ADHESION_TOLERANCE})`
          : '-';
      this.debugText.setText(
        [
          `LAB  fps ${fps}`,
          `x ${p.x.toFixed(1)}  y ${p.y.toFixed(1)}`,
          `vx ${p.vx.toFixed(0)}  vy ${p.vy.toFixed(0)}  spd ${p.speed.toFixed(0)}  v ${p.v.toFixed(0)}`,
          `move ${p.move}  surface ${chain?.id ?? '-'}  s ${p.s.toFixed(1)}  mat ${chain?.material ?? '-'}`,
          `T (${tx.toFixed(2)}, ${ty.toFixed(2)})  N (${nx.toFixed(2)}, ${ny.toFixed(2)})`,
          `normal force ${adh}`,
          `slide ${p.sliding ? 'Y' : 'n'} dive ${p.diving ? 'Y' : 'n'} water ${p.waterId ?? '-'}`,
          `R: respawn`,
        ].join('\n'),
      );
    }
  }

  private collapseSigOf(): string {
    let s = '';
    for (const c of this.world.collapses)
      s += c.phase === 'broken' ? '0' : c.phase === 'cracking' ? 'c' : '1';
    return s;
  }

  private playerAnim(): string {
    const w = this.world;
    const p = w.player;
    if (w.phase === 'results') return 'victory';
    if (p.dead || w.phase === 'gameover') return 'defeat';
    if (this.hurtT > 0) return 'hurt';
    if (p.move === 'swim') return p.speed > 220 ? 'swim_fast' : 'swim';
    if (p.move === 'air') {
      if (p.diving) return 'dive';
      if (p.vy < -60) return 'jump';
      return 'fall';
    }
    if (p.sliding) return 'slide';
    if (p.speed > 80 && p.vx * p.facing < -10) return 'skid';
    if (this.landT > 0 && p.speed > 120) return 'land';
    const sp = Math.abs(p.vx);
    if (sp < 14) return this.idleT > 5 ? 'idle_impatient' : 'idle';
    if (sp < 150) return 'walk';
    if (sp < 300) return 'run';
    return 'sprint';
  }

  private syncBoss(): void {
    const b = this.world.boss;
    const mode: BossMode = b.mode;
    if (mode === 'dormant') {
      this.boss.setVisible(false);
      return;
    }
    this.boss.setVisible(true);
    let anim = 'boss-hover';
    if (mode === 'tell') anim = 'boss-tell';
    else if (mode === 'recover') anim = 'boss-recover';
    else if (mode === 'hurt') anim = 'boss-hurt';
    else if (mode === 'defeat') anim = 'boss-defeat';
    if (this.boss.anims.currentAnim?.key !== anim) this.boss.play(anim, true);
    const bob = mode === 'idle' || mode === 'entrance' ? Math.sin(this.visT * 3.2) * 4 : 0;
    let x = b.x;
    let y = b.y + bob;
    if (mode === 'defeat') {
      y += Math.min(60, Math.max(0, b.t) * 60);
      this.boss.setAlpha(Math.max(0.25, 1 - Math.max(0, b.t - 1.2) * 0.5));
    } else {
      this.boss.setAlpha(1);
    }
    if (mode === 'hurt') x += Math.sin(this.visT * 60) * 2;
    this.boss.setPosition(x, y + 22 - 0);
    // box centre is b.x,b.y ; the sprite's origin sits at the box bottom (b.y + 22)
    this.boss.setPosition(x, b.y + 22 + bob);
    this.boss.setFlipX(b.facing < 0);
    let rot = 0;
    if (mode === 'attack') {
      if (b.attack === 'sweep') rot = b.facing * 0.16 * Math.sin(this.visT * 18) + b.facing * 0.1;
      else if (b.attack === 'drill')
        rot = Math.sin(this.visT * 40) * 4 * (1 - Math.min(1, Math.max(0, b.t) / 0.25));
    } else if (mode === 'tell') {
      rot = Math.sin(this.visT * 46) * 0.045;
      if (b.attack === 'drill') rot = Math.sin(this.visT * 46) * 0.05;
    } else if (mode === 'recover') {
      rot = Math.sin(this.visT * 5) * 0.06;
    }
    this.boss.setRotation(rot);
  }

  private syncEnemies(L: number, R: number): void {
    const w = this.world;
    for (let i = 0; i < this.enemySprites.length; i++) {
      const e = w.enemies[i];
      const spr = this.enemySprites[i];
      if (!e.alive) {
        if (e.defeatedT > 0) {
          spr.setVisible(true);
          spr.setAlpha(Math.min(1, e.defeatedT / 0.35));
          spr.setScale(1, Math.max(0.25, e.defeatedT / 0.5));
          spr.setPosition(e.x, e.y);
        } else {
          spr.setVisible(false);
        }
        continue;
      }
      if (e.x < L || e.x > R) {
        spr.setVisible(false);
        continue;
      }
      spr.setVisible(true).setAlpha(1);
      if (e.kind === 'frostbot') {
        spr.setPosition(e.x, e.y);
        spr.setFlipX(e.dir < 0);
        if (spr.anims.currentAnim?.key !== 'frostbot-move') spr.play('frostbot-move', true);
        spr.setY(e.y - Math.abs(Math.sin(this.visT * 9 + e.bob)) * 1.5);
      } else if (e.kind === 'snowhopper') {
        spr.setPosition(e.x, e.y);
        const f = e.hopState === 'rest' ? 0 : e.hopState === 'crouch' ? 1 : e.hopState === 'hop' ? 2 : 3;
        spr.setFrame(f);
        spr.setFlipX(e.dir < 0);
        // telegraph: crouch wobble + warning glint
        if (e.hopState === 'crouch') {
          spr.setPosition(e.x + Math.sin(this.visT * 55) * 0.8, e.y);
          spr.setTint(0xffe08a);
        } else {
          spr.clearTint();
        }
      } else {
        spr.setPosition(e.x, e.y + Math.sin(this.visT * 2.4 + e.bob) * 2);
        spr.setFlipX(e.dir < 0);
        if (e.mode === 'cooldown' || e.vulnerable) {
          if (spr.anims.currentAnim?.key !== 'aquabot-dazed') spr.play('aquabot-dazed', true);
        } else if (e.mode === 'tell') {
          if (spr.anims.currentAnim?.key !== 'aquabot-tell') spr.play('aquabot-tell', true);
          spr.setPosition(e.x + Math.sin(this.visT * 50) * 1.2, spr.y);
          spr.setTint(0xffb0a0);
        } else {
          if (spr.anims.currentAnim?.key !== 'aquabot-patrol') spr.play('aquabot-patrol', true);
          spr.anims.timeScale = e.mode === 'charge' ? 2.6 : 1;
        }
        if (e.mode !== 'tell') spr.clearTint();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Burst sprite pool
  // ---------------------------------------------------------------------------

  private spawnBurst(x: number, y: number, scale = 1): void {
    let spr = this.burstSprites.find((s) => !s.visible);
    if (!spr) {
      if (this.burstSprites.length >= 28) return;
      spr = this.add.sprite(0, 0, 'fx', 1).setDepth(15);
      this.burstSprites.push(spr);
      const burst = spr;
      spr.on('animationcomplete', () => burst.setVisible(false));
    }
    spr.setVisible(true).setPosition(x, y).setScale(scale).setAlpha(1);
    spr.play('burst', true);
  }

  // ---------------------------------------------------------------------------
  // Per-frame vector FX (hazards, projectiles, shockwaves, chase wall, telegraphs)
  // ---------------------------------------------------------------------------

  private drawFx(L: number, R: number, T: number, B: number): void {
    // (B is the bottom of the visible slice; vh is not needed separately)
    const g = this.fxG;
    g.clear();
    const w = this.world;
    const t = this.visT;

    // --- machinery heads
    for (const m of w.machines) {
      const d = m.def;
      const x1 = d.x + d.w + d.range + 20;
      if (x1 < L || d.x - 20 > R) continue;
      const hx = m.x;
      const hy = m.y;
      // drop shadow on the floor while descending
      if (d.axis === 'y') {
        const ext = (m.y - d.y) / Math.max(1, d.range);
        g.fillStyle(0x0b1420, 0.18 * ext);
        g.fillRect(hx + 2, d.y + d.h + d.range + 2, d.w - 4, 4);
      }
      g.fillStyle(0x121e30, 1);
      g.fillRect(hx - 2, hy - 2, d.w + 4, d.h + 4);
      g.fillStyle(0x9fb4c4, 1);
      g.fillRect(hx, hy, d.w, d.h);
      g.fillStyle(0x5f7789, 1);
      g.fillRect(hx, hy + d.h - 10, d.w, 10);
      g.fillStyle(0xd6e4ee, 0.9);
      g.fillRect(hx + 2, hy + 2, d.w - 4, 3);
      // hazard chevrons
      g.fillStyle(0xffd447, 1);
      for (let sx = hx + 3; sx < hx + d.w - 4; sx += 9) {
        g.fillTriangle(sx, hy + d.h - 9, sx + 5, hy + d.h - 9, sx + 2.5, hy + d.h - 3);
      }
      // crusher teeth on the leading face
      g.fillStyle(0xd6e4ee, 1);
      if (d.axis === 'y') {
        for (let i = 2; i < d.w - 4; i += 8)
          g.fillTriangle(hx + i, hy + d.h, hx + i + 6, hy + d.h, hx + i + 3, hy + d.h + 6);
      } else {
        for (let i = 2; i < d.h - 4; i += 8)
          g.fillTriangle(hx + d.w, hy + i, hx + d.w, hy + i + 6, hx + d.w + 6, hy + i + 3);
      }
      // motion warning stripe when moving quickly toward the play area
      const speed = Math.hypot(m.vx, m.vy);
      if (speed > 40) {
        g.fillStyle(0xffd447, 0.22 + 0.16 * Math.sin(t * 26));
        if (d.axis === 'y') g.fillRect(hx - 3, hy + d.h, d.w + 6, 5);
        else g.fillRect(hx + d.w, hy - 3, 5, d.h + 6);
      }
    }

    // --- icicles
    for (const s of w.icicles) {
      const d = s.def;
      if (d.x < L - 24 || d.x > R + 24) continue;
      let y = d.y;
      let alpha = 0.95;
      let shake = 0;
      if (s.phase === 'telegraph') {
        shake = Math.sin(t * 68) * 1.7;
        const pulse = 0.28 + 0.22 * Math.sin(t * 22);
        g.fillStyle(0xffd447, pulse);
        g.fillCircle(d.x, d.y + 10, 13);
      } else if (s.phase === 'falling' || s.phase === 'fallen') {
        y = d.y + s.dy;
      } else if (s.phase === 'regrow') {
        y = d.y + s.dy;
        alpha = 0.35 + 0.65 * Math.min(1, s.t / 0.35);
      }
      if (s.phase === 'fallen') {
        // shattered chunks resting on the floor
        g.fillStyle(0x8fd3ee, 0.85);
        g.fillTriangle(
          d.x - ICICLE_HALF_W - 2,
          y + ICICLE_H,
          d.x - 3,
          y + ICICLE_H - 6,
          d.x + 1,
          y + ICICLE_H,
        );
        g.fillTriangle(
          d.x + 2,
          y + ICICLE_H,
          d.x + 6,
          y + ICICLE_H - 5,
          d.x + ICICLE_HALF_W + 4,
          y + ICICLE_H,
        );
        continue;
      }
      const x = d.x + shake;
      g.fillStyle(0x7cc9e8, alpha);
      g.fillTriangle(x - ICICLE_HALF_W, y, x + ICICLE_HALF_W, y, x, y + ICICLE_H);
      g.fillStyle(0xe6fbff, alpha);
      g.fillTriangle(x - 2.5, y + 2, x + 1.5, y + 2, x - 0.5, y + ICICLE_H - 6);
      if (s.phase === 'telegraph') {
        g.fillStyle(0xffffff, 0.85);
        g.fillRect(x - 1, y - 8, 2, 5);
        g.fillRect(x - 1, y - 2, 2, 2);
      }
    }

    // --- collapsing bridges (cracking overlay + fall-through gap markers)
    for (const c of w.collapses) {
      if (c.phase === 'solid') continue;
      const chain = w.built.geo.chains[c.chainIndex];
      if (!chain || chain.bbox.maxX < L || chain.bbox.minX > R) continue;
      const pts = chainPolyline(chain as Chain, 8);
      if (c.phase === 'cracking') {
        g.lineStyle(1.4, 0x0b1420, 0.85);
        g.beginPath();
        pts.forEach((p, i) => (i === 0 ? g.moveTo(p.x, p.y + 3) : g.lineTo(p.x, p.y + 3)));
        g.strokePath();
        const flash = 0.35 + 0.35 * Math.sin(t * 30);
        g.lineStyle(1.2, 0xffd447, flash);
        g.beginPath();
        pts.forEach((p, i) => {
          const jig = i % 2 === 0 ? 2 : -2;
          if (i === 0) g.moveTo(p.x, p.y + jig);
          else g.lineTo(p.x, p.y + jig);
        });
        g.strokePath();
      } else {
        // broken: small warning posts at the ends
        g.fillStyle(0xd63845, 0.8);
        for (const p of [pts[0], pts[pts.length - 1]]) g.fillRect(p.x - 1, p.y - 6, 2, 6);
      }
    }

    // --- projectiles: ground warning markers + bursts
    for (const pr of w.projectiles) {
      if (pr.x < L - 40 || pr.x > R + 40) continue;
      if (pr.state === 'warn') {
        const u = Math.max(0, Math.min(1, pr.t / Math.max(0.01, pr.warn)));
        const r = pr.radius + 14 * (1 - u);
        g.lineStyle(1.6, 0xff8f7a, 0.55 + 0.35 * Math.sin(t * 30));
        g.strokeCircle(pr.x, pr.groundY - 2, r);
        g.fillStyle(0xff8f7a, 0.25);
        g.fillRect(pr.x - 1, pr.groundY - 14, 2, 12);
        g.fillTriangle(pr.x - 4, pr.groundY - 6, pr.x + 4, pr.groundY - 6, pr.x, pr.groundY);
      } else if (pr.state === 'burst') {
        const u = Math.max(0, Math.min(1, pr.t / 0.3));
        g.fillStyle(0xffffff, 0.55 * (1 - u));
        g.fillCircle(pr.x, pr.groundY - 6, 8 + 16 * u);
      }
    }

    // --- boss shockwaves
    for (const sw of w.boss.shockwaves) {
      if (sw.x < L - 40 || sw.x > R + 40) continue;
      const top = sw.y - SHOCKWAVE_H;
      const x0 = sw.x - SHOCKWAVE_HALF_W;
      g.fillStyle(0xb8e7f5, 0.9);
      g.fillRect(x0, top, SHOCKWAVE_HALF_W * 2, SHOCKWAVE_H);
      g.fillStyle(0xffffff, 0.95);
      const n = 4;
      for (let i = 0; i < n; i++) {
        const bx = x0 + (i * SHOCKWAVE_HALF_W * 2) / n;
        const sway = Math.sin(t * 22 + i) * 1.5;
        g.fillTriangle(
          bx + sway,
          top + 6,
          bx + (SHOCKWAVE_HALF_W * 2) / n + sway,
          top + 6,
          bx + SHOCKWAVE_HALF_W / n + sway,
          top - 6,
        );
      }
      g.fillStyle(0x73d9d7, 0.8);
      g.fillRect(x0, sw.y - 4, SHOCKWAVE_HALF_W * 2, 4);
    }

    // --- boss telegraphs
    const b = w.boss;
    if (b.mode === 'tell' && w.arena) {
      const a = w.arena;
      const pulse = 0.3 + 0.3 * Math.abs(Math.sin(t * 12));
      if (b.attack === 'drill') {
        const tx = b.drillTargetX;
        g.fillStyle(0xff8f7a, pulse * 0.55);
        g.fillRect(tx - 30, a.floorY - 2, 60, 4);
        g.fillStyle(0xffd447, pulse);
        g.fillTriangle(tx - 7, a.floorY - 34, tx + 7, a.floorY - 34, tx, a.floorY - 18);
        g.lineStyle(1.4, 0xff8f7a, pulse);
        g.lineBetween(tx, b.y + 10, tx, a.floorY - 38);
      } else if (b.attack === 'sweep') {
        // arrow along the floor showing the sweep lane
        const dir = b.facing;
        g.fillStyle(0xffd447, pulse * 0.5);
        for (let i = 0; i < 6; i++) {
          const ax = b.x + dir * (44 + i * 46);
          if (ax < a.x0 || ax > a.x1) break;
          g.fillTriangle(ax, a.floorY - 10, ax + dir * 10, a.floorY - 5, ax, a.floorY);
        }
      } else if (b.attack === 'volley') {
        g.fillStyle(0xffffff, pulse * 0.35);
        g.fillCircle(b.x, b.y, 20 + 8 * Math.sin(t * 10));
      }
    }
    if (b.mode === 'recover') {
      // exposed! sparkle ring so players know it is safe to hit
      const pulse = 0.35 + 0.3 * Math.sin(t * 16);
      g.lineStyle(2, 0xffd447, pulse);
      g.strokeCircle(b.x, b.y, 34 + 4 * Math.sin(t * 8));
    }

    // --- chase avalanche wall
    if (w.chase.active && (w.phase === 'chase' || w.phase === 'boss')) {
      const fx = w.chase.frontX;
      if (fx > L - 20) {
        const left = L - 80;
        const width = Math.max(0, fx - left);
        g.fillStyle(0x9cc3dc, 1);
        g.fillRect(left, T, width, B - T);
        g.fillStyle(0xb8e7f5, 1);
        g.fillRect(left + width * 0.35, T, width * 0.65, B - T);
        g.fillStyle(0xf3fafc, 1);
        g.fillRect(left + width * 0.72, T, width * 0.28, B - T);
        // tumbling snow boulders along the leading edge
        for (let y = T + 8; y < B; y += 18) {
          const wob = Math.sin(y * 0.09 + t * 7) * 7 + Math.sin(y * 0.31 - t * 3) * 3;
          const r = 9 + 3 * Math.sin(y * 0.13 + t * 4);
          g.fillStyle(0xffffff, 1);
          g.fillCircle(fx + wob, y, r);
          g.fillStyle(0xd6eefb, 0.8);
          g.fillCircle(fx + wob - 4, y + 4, r * 0.55);
        }
        // flying spray ahead of the wall
        g.fillStyle(0xffffff, 0.75);
        for (let i = 0; i < 10; i++) {
          const sy = T + ((i * 97 + 31) % Math.max(1, B - T));
          const sx = fx + 10 + (Math.sin(t * 9 + i * 2.1) + 1) * 0.5 * 26;
          g.fillRect(sx, sy, 2.5, 2.5);
        }
      }
    }

    // --- low-health vignette hint (drawn as thin frame strips)
    if (w.hearts <= 1 && w.phase !== 'results' && w.phase !== 'gameover' && !this.isLab) {
      const a = 0.1 + 0.06 * Math.sin(t * 5);
      g.fillStyle(0xd63845, a);
      const vw = R - L;
      g.fillRect(L - 40, T - 40, vw + 80, 44);
      g.fillRect(L - 40, B - 4, vw + 80, 48);
    }
  }
}
