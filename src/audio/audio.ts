/**
 * AudioDirector — thin layer over Phaser's Sound Manager.
 *
 * - One looping music track at a time, keyed by MusicId. Asking for the track that is
 *   already playing is a no-op, so the shared boss theme continues unbroken from the
 *   harbour chase into the arena fight.
 * - Volumes come from Settings (master × music/sfx, plus mute) and can be changed live.
 * - SFX one-shots are limited to MAX_SFX_VOICES concurrent voices.
 */
import type Phaser from 'phaser';
import { MAX_SFX_VOICES } from '../config/game';
import type { SimEvent } from '../sim/types';
import type { Settings } from '../systems/settings';
import { MUSIC_TRACKS, SFX_KEYS, type MusicId, type SfxKey } from '../rendering/assets';

type BaseSound = Phaser.Sound.BaseSound;

const SFX_SET = new Set<string>(SFX_KEYS);

export interface SfxOptions {
  rate?: number;
  vol?: number;
  pan?: number;
}

export class AudioDirector {
  private settings: Settings | null = null;
  private current: MusicId | null = null;
  private sounds = new Map<MusicId, BaseSound>();
  private paused = false;
  private lastSfxAt = new Map<string, number>();

  constructor(private readonly sound: Phaser.Sound.BaseSoundManager | null) {}

  setSettings(settings: Settings): void {
    this.settings = settings;
    this.applyVolumes();
  }

  private get master(): number {
    const s = this.settings;
    if (!s || s.muted) return 0;
    return s.masterVolume;
  }

  private musicGain(): number {
    return Math.max(0, Math.min(1, this.master * (this.settings?.musicVolume ?? 1)));
  }

  private sfxGain(): number {
    return Math.max(0, Math.min(1, this.master * (this.settings?.sfxVolume ?? 1)));
  }

  /** Volume/mute are only declared on concrete sound classes, not the BaseSound type. */
  private tune(s: BaseSound, volume: number): void {
    const v = s as unknown as { setVolume?: (n: number) => unknown; setMute?: (b: boolean) => unknown };
    v.setVolume?.(volume);
    v.setMute?.(this.master <= 0);
  }

  applyVolumes(): void {
    for (const [, s] of this.sounds) this.tune(s, this.musicGain());
  }

  /** Music id currently selected (may be pending audio unlock). */
  get currentMusic(): MusicId | null {
    return this.current;
  }

  isMusicPlaying(id?: MusicId): boolean {
    const k = id ?? this.current;
    if (!k) return false;
    const s = this.sounds.get(k);
    return !!s && s.isPlaying && !s.isPaused;
  }

  private getOrAdd(id: MusicId): BaseSound | null {
    if (!this.sound) return null;
    let s = this.sounds.get(id);
    if (!s) {
      try {
        const def = MUSIC_TRACKS[id];
        s = this.sound.add(`music_${id}`, { loop: def.loop, volume: this.musicGain() });
        this.sounds.set(id, s);
      } catch {
        return null;
      }
    }
    return s ?? null;
  }

  /** Start looping/one-shot music. No-op when this track is already the active, playing one. */
  playMusic(id: MusicId): void {
    if (this.current === id) {
      const s = this.sounds.get(id);
      if (s && s.isPlaying) {
        if (this.paused) s.resume();
        return;
      }
      // Same track finished (non-looping) or was interrupted: restart it.
      if (s && !MUSIC_TRACKS[id].loop) {
        s.play();
        return;
      }
    } else {
      this.stopMusic();
      this.current = id;
    }
    const s = this.getOrAdd(id);
    if (!s) return;
    this.tune(s, this.musicGain());
    try {
      s.play();
    } catch {
      /* audio unavailable — ignore */
    }
    this.paused = false;
  }

  stopMusic(): void {
    for (const [, s] of this.sounds) {
      if (s.isPlaying || s.isPaused) s.stop();
    }
    this.current = null;
    this.paused = false;
  }

  /** Freeze the current track (pause menu / visibility loss). */
  pauseMusic(): void {
    if (!this.current) return;
    const s = this.sounds.get(this.current);
    if (s && s.isPlaying && !s.isPaused) {
      s.pause();
      this.paused = true;
    }
  }

  resumeMusic(): void {
    if (!this.current) return;
    const s = this.sounds.get(this.current);
    if (s && this.paused) {
      s.resume();
      this.paused = false;
    }
  }

  private activeSfxCount(): number {
    if (!this.sound) return 0;
    try {
      const all = this.sound.getAllPlaying() ?? [];
      let n = 0;
      for (const s of all) {
        const key = (s as { key?: string }).key ?? '';
        if (key.startsWith('sfx_')) n++;
      }
      return n;
    } catch {
      return 0;
    }
  }

  playSfx(key: SfxKey, opts: SfxOptions = {}): void {
    const gain = this.sfxGain();
    if (!this.sound || gain <= 0) return;
    if (!SFX_SET.has(key)) return;
    if (this.activeSfxCount() >= MAX_SFX_VOICES) return;
    // Light rate-limit so repeated events in one frame don't stack identical voices.
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const last = this.lastSfxAt.get(key) ?? -1e9;
    if (now - last < 35) return;
    this.lastSfxAt.set(key, now);
    try {
      this.sound.play(`sfx_${key}`, {
        volume: gain * (opts.vol ?? 1),
        rate: opts.rate ?? 1,
        pan: opts.pan ?? 0,
      });
    } catch {
      /* ignore missing key / locked audio */
    }
  }

  /** Map simulation events to sounds. Returns nothing; safe to call with any batch. */
  handleEvents(events: SimEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'jump':
          this.playSfx('jump', { vol: 0.55 });
          break;
        case 'land':
          this.playSfx('land', { vol: 0.45 });
          break;
        case 'dive':
          this.playSfx('dive', { vol: 0.5 });
          break;
        case 'splash':
          this.playSfx('splash', { vol: 0.6 });
          break;
        case 'exitWater':
          this.playSfx('exit_water', { vol: 0.5 });
          break;
        case 'slideStart':
          this.playSfx('slide_start', { vol: 0.45 });
          break;
        case 'skid':
          this.playSfx('skid', { vol: 0.4 });
          break;
        case 'bump':
          this.playSfx('bump', { vol: 0.4 });
          break;
        case 'detach':
          this.playSfx('detach', { vol: 0.4 });
          break;
        case 'gem':
          this.playSfx('gem', { vol: 0.5 });
          break;
        case 'health':
          this.playSfx('health', { vol: 0.6 });
          break;
        case 'extraLife':
          this.playSfx('extra_life', { vol: 0.75 });
          break;
        case 'checkpoint':
          this.playSfx('checkpoint', { vol: 0.65 });
          break;
        case 'hurt':
          this.playSfx('hurt', { vol: 0.7 });
          break;
        case 'death':
          this.playSfx('death', { vol: 0.7 });
          break;
        case 'respawn':
          this.playSfx('respawn', { vol: 0.55 });
          break;
        case 'enemyTelegraph':
          this.playSfx('telegraph', { vol: 0.4 });
          break;
        case 'enemyDefeated':
          this.playSfx('enemy_defeat', { vol: 0.6 });
          break;
        case 'icicleTelegraph':
          this.playSfx('icicle_telegraph', { vol: 0.45 });
          break;
        case 'icicleFall':
          this.playSfx('icicle_fall', { vol: 0.35 });
          break;
        case 'icicleShatter':
          this.playSfx('icicle_shatter', { vol: 0.5 });
          break;
        case 'machineSlam':
          this.playSfx('machine_slam', { vol: 0.55 });
          break;
        case 'collapseCrack':
          this.playSfx('collapse_crack', { vol: 0.55 });
          break;
        case 'collapseBreak':
          this.playSfx('collapse_break', { vol: 0.6 });
          break;
        case 'collapseRespawn':
          this.playSfx('collapse_respawn', { vol: 0.4 });
          break;
        case 'chaseWarn':
          this.playSfx('chase_warn', { vol: 0.45 });
          break;
        case 'snowBurst':
          this.playSfx('snow_burst', { vol: 0.5 });
          break;
        case 'bossTell':
          this.playSfx('boss_tell', { vol: 0.6 });
          break;
        case 'bossCharge':
          this.playSfx('boss_charge', { vol: 0.55 });
          break;
        case 'bossVolley':
          this.playSfx('boss_volley', { vol: 0.55 });
          break;
        case 'bossAttack':
          this.playSfx('boss_attack', { vol: 0.5 });
          break;
        case 'bossLand':
          this.playSfx('boss_land', { vol: 0.7 });
          break;
        case 'bossExposed':
          this.playSfx('boss_block', { vol: 0.35 });
          break;
        case 'bossHit':
          this.playSfx('boss_hit', { vol: 0.85 });
          break;
        case 'bossHurt':
          this.playSfx('enemy_hurt', { vol: 0.6 });
          break;
        case 'bossDefeated':
          this.playSfx('boss_defeat', { vol: 0.9 });
          break;
        case 'finish':
          this.playSfx('finish', { vol: 0.75 });
          break;
        case 'arena':
          this.playSfx('arena', { vol: 0.75 });
          break;
        case 'hint':
          this.playSfx('hint', { vol: 0.35 });
          break;
        case 'results':
          this.playSfx('results', { vol: 0.7 });
          break;
        case 'gameover':
          this.playSfx('gameover', { vol: 0.8 });
          break;
        default:
          break;
      }
    }
  }
}
