/**
 * GameApp — top-level coordinator wiring together persistence, settings, input,
 * audio, DOM UI and the Phaser game (Boot → Title → Intro → Game).
 */
import Phaser from 'phaser';
import { BootScene } from './scenes/BootScene';
import { TitleScene } from './scenes/TitleScene';
import { IntroScene, INTRO_PANELS } from './scenes/IntroScene';
import { GameScene } from './scenes/GameScene';
import { setApp } from './scenes/context';
import { AudioDirector } from './audio/audio';
import { InputManager } from './input/InputManager';
import { LEVEL_FROSTFALL, LEVEL_LAB } from './levels/registry';
import { SaveStore, detectStorage, type RunSnapshot } from './systems/save';
import { sanitizeSettings, type Settings } from './systems/settings';
import type { DifficultyId } from './config/difficulty';
import { VIEW_H, VIEW_W } from './config/game';
import { UIController, type HUDState, type UIHandlers } from './ui/ui';
import type { RunSummary } from './sim/world';

export type ResolvedQuality = 'low' | 'medium' | 'high';

export interface QualityProfile {
  resolved: ResolvedQuality;
  canvas: boolean;
  flakes: number;
  powerPreference: 'default' | 'high-performance' | 'low-power';
}

export const INTRO_CAPTIONS: string[] = [
  'Frostfall Coast: a peaceful harbour where Pebble the Penguin guards a beach full of pebble-gems.',
  'One sunset, Captain Blubber’s ice-drilling hovercraft roared in and scooped up every shiny pebble.',
  'Pebble grabbed a crystal lantern and set off along the coast — over snow, through the Crystal Caverns, across the Glacial Ridge.',
  'Three routes wind through the coast: Frostfall Express, Glacier Heights above and Sapphire Depths below. They meet at the old checkpoints, then lead to the harbour.',
  'Captain Blubber is waiting at the Breakwater Arena. Time to slide, dive and bounce that bully back out to sea!',
];

export function resolveQuality(setting: Settings['renderQuality']): QualityProfile {
  let resolved: ResolvedQuality;
  if (setting === 'auto') {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const cores = nav.hardwareConcurrency ?? 4;
    const mem = nav.deviceMemory ?? 4;
    if (cores <= 2 || mem <= 2) resolved = 'low';
    else if (window.matchMedia?.('(pointer: coarse)').matches) resolved = 'medium';
    else resolved = 'high';
  } else {
    resolved = setting;
  }
  if (resolved === 'low') return { resolved, canvas: true, flakes: 10, powerPreference: 'low-power' };
  if (resolved === 'medium') return { resolved, canvas: false, flakes: 18, powerPreference: 'default' };
  return { resolved, canvas: false, flakes: 30, powerPreference: 'high-performance' };
}

export class GameApp {
  readonly store: SaveStore;
  settings: Settings;
  readonly input: InputManager;
  readonly ui: UIController;
  audio: AudioDirector;
  game: Phaser.Game | null = null;
  quality: QualityProfile;

  private sceneRef: GameScene | null = null;
  private state: 'boot' | 'title' | 'intro' | 'game' | 'results' | 'gameover' = 'boot';
  private runDifficulty: DifficultyId = 'standard';
  private introSeen = false;
  private introSkippable = false;
  private introNext: 'game' | 'title' = 'title';
  private savedRun: RunSnapshot | null = null;
  private pauseOpen = false;
  private rebuilding = false;

  constructor(uiRoot: HTMLElement) {
    this.store = new SaveStore(detectStorage());
    this.settings = this.store.loadSettings();
    // First visit (no saved settings yet): honour the system reduced-motion preference.
    if (
      !this.store.hasSettings() &&
      !this.settings.reducedMotion &&
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      this.settings = { ...this.settings, reducedMotion: true };
    }
    this.introSeen = this.store.loadIntroSeen();
    this.input = new InputManager(() => this.settings);
    this.audio = new AudioDirector(null);
    this.audio.setSettings(this.settings);
    this.quality = resolveQuality(this.settings.renderQuality);
    const handlers: UIHandlers = {
      newGame: (d) => this.newGame(d),
      continueRun: () => this.continueRun(),
      restart: () => this.restartLevel(),
      title: () => this.showTitle(),
      resume: () => this.resumeGame(),
      quitToTitle: () => this.quitToTitle(),
      settingsChanged: (s) => this.onSettingsChanged(s),
      skipIntro: () => this.skipIntro(),
      pauseRequested: () => this.pauseGame(),
    };
    this.ui = new UIController(uiRoot, this.input, this.settings, handlers);
    this.input.attach();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'game' && !this.pauseOpen) this.pauseGame();
    });
    window.addEventListener('blur', () => this.input.reset());
    window.addEventListener('pagehide', () => {
      if (this.state === 'game' && this.sceneRef) this.persistRun(this.sceneRef.getWorld().makeSnapshot());
    });
  }

  // ---------------------------------------------------------------------------
  // Phaser bootstrap
  // ---------------------------------------------------------------------------

  start(): void {
    if (this.game) return;
    setApp(this);
    const q = this.quality;
    const config: Phaser.Types.Core.GameConfig = {
      type: q.canvas ? Phaser.CANVAS : Phaser.AUTO,
      parent: 'game-container',
      width: VIEW_W,
      height: VIEW_H,
      backgroundColor: '#0b1420',
      pixelArt: true,
      roundPixels: true,
      banner: false,
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
        parent: 'game-container',
        width: VIEW_W,
        height: VIEW_H,
      },
      render: {
        antialias: false,
        pixelArt: true,
        roundPixels: true,
        powerPreference: q.powerPreference,
      },
      audio: { disableWebAudio: false },
      scene: [BootScene, TitleScene, IntroScene, GameScene],
    };
    this.game = new Phaser.Game(config);
    (window as unknown as { __pebble?: GameApp }).__pebble = this;
  }

  /** Called from BootScene once every asset is loaded and animations exist. */
  onBooted(): void {
    if (!this.game) return;
    this.audio = new AudioDirector(this.game.sound);
    this.audio.setSettings(this.settings);
    if (this.rebuilding) {
      this.rebuilding = false;
      this.showTitle();
      this.ui.toast('Display quality updated. Your run was saved — press Continue to resume.', 5200);
      return;
    }
    this.showTitle();
  }

  private checkUnlock(): void {
    // Phaser unlocks audio on the first pointer/key event; nothing else to do.
  }

  // ---------------------------------------------------------------------------
  // Scene management
  // ---------------------------------------------------------------------------

  private switchScene(key: string, data?: object): void {
    if (!this.game) return;
    const mgr = this.game.scene;
    for (const s of mgr.getScenes(true)) {
      if (s.scene.key !== key && s.scene.key !== 'Boot') mgr.stop(s.scene.key);
    }
    if (mgr.isActive(key) || mgr.isPaused(key)) mgr.stop(key);
    mgr.start(key, data);
  }

  // ---------------------------------------------------------------------------
  // Flow: title → intro → game → results / game over
  // ---------------------------------------------------------------------------

  showTitle(): void {
    this.state = 'title';
    this.sceneRef = null;
    this.pauseOpen = false;
    this.ui.setHudVisible(false);
    this.ui.setTouchVisible(false);
    this.audio.resumeMusic();
    this.audio.playMusic('title');
    this.savedRun = this.store.loadRun();
    this.ui.setHasRun(!!this.savedRun);
    this.ui.showScreen('title');
    this.switchScene('Title');
  }

  newGame(difficulty: DifficultyId): void {
    this.store.clearRun();
    this.savedRun = null;
    this.runDifficulty = difficulty;
    this.settings = sanitizeSettings({ ...this.settings, difficulty });
    this.store.saveSettings(this.settings);
    if (!this.introSeen) this.startIntro('game');
    else this.startGame(null);
  }

  continueRun(): void {
    const snap = this.store.loadRun();
    if (!snap) {
      this.ui.toast('No saved run found.', 2200);
      return;
    }
    this.savedRun = snap;
    this.runDifficulty = snap.difficulty;
    this.startGame(snap);
  }

  private startIntro(next: 'game' | 'title'): void {
    this.state = 'intro';
    this.introNext = next;
    this.introSkippable = this.introSeen;
    this.ui.setHudVisible(false);
    this.ui.setTouchVisible(false);
    this.ui.showScreen('intro');
    this.audio.stopMusic();
    this.audio.playMusic('intro');
    this.switchScene('Intro', { canSkip: this.introSkippable });
    this.ui.setIntroCaption(INTRO_CAPTIONS[0], 0, INTRO_PANELS, this.introSkippable);
  }

  onIntroPanel(idx: number): void {
    this.ui.setIntroCaption(
      INTRO_CAPTIONS[Math.max(0, Math.min(INTRO_CAPTIONS.length - 1, idx))],
      idx,
      INTRO_PANELS,
      this.introSkippable,
    );
  }

  onIntroFinished(): void {
    if (!this.introSeen) {
      this.introSeen = true;
      this.store.saveIntroSeen(true);
    }
    this.audio.stopMusic();
    if (this.introNext === 'game') this.startGame(null);
    else this.showTitle();
  }

  skipIntro(): void {
    if (!this.introSkippable || !this.game) return;
    const sc = this.game.scene.getScene('Intro') as IntroScene | null;
    sc?.skip();
  }

  private startGame(snapshot: RunSnapshot | null): void {
    this.state = 'game';
    this.pauseOpen = false;
    this.sceneRef = null;
    this.ui.showScreen('none');
    this.ui.setHudVisible(true);
    this.ui.setTouchVisible(true);
    this.input.reset();
    this.audio.stopMusic();
    this.audio.playMusic('frostfall');
    this.switchScene('Game', { levelId: LEVEL_FROSTFALL, difficulty: this.runDifficulty, snapshot });
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(orientation: portrait)').matches &&
      'ontouchstart' in window
    ) {
      window.setTimeout(() => {
        if (this.state === 'game') this.ui.toast('Turn your phone sideways for a bigger view', 3600);
      }, 700);
    }
  }

  /** Called by GameScene at the end of create(). */
  onGameSceneReady(scene: GameScene): void {
    this.sceneRef = scene;
    const phase = scene.getWorld().phase;
    if (phase === 'chase' || phase === 'boss') this.audio.playMusic('boss');
    else this.audio.playMusic('frostfall');
  }

  /** Dev-only physics lab (?lab=1 in dev builds). */
  startLab(): void {
    this.state = 'game';
    this.pauseOpen = false;
    this.sceneRef = null;
    this.ui.showScreen('none');
    this.ui.setHudVisible(true);
    this.ui.setTouchVisible(true);
    this.input.reset();
    this.audio.stopMusic();
    this.switchScene('Game', { levelId: LEVEL_LAB, difficulty: 'standard', snapshot: null, lab: true });
  }

  persistRun(snap: Omit<RunSnapshot, 'version' | 'savedAt'> | null): void {
    if (!snap) return;
    if (this.state !== 'game') return;
    this.store.saveRun(snap);
    this.savedRun = this.store.loadRun();
  }

  updateHud(s: HUDState): void {
    if (this.state === 'game') this.ui.updateHud(s);
  }

  // ---------------------------------------------------------------------------
  // Pause / resume / restart / quit
  // ---------------------------------------------------------------------------

  pauseGame(): void {
    if (this.state !== 'game' || this.pauseOpen || !this.sceneRef) return;
    const phase = this.sceneRef.getWorld().phase;
    if (phase === 'results' || phase === 'gameover') return;
    this.pauseOpen = true;
    this.sceneRef.setPaused(true);
    this.input.clearTouch();
    this.input.reset();
    this.audio.pauseMusic();
    this.audio.playSfx('pause');
    this.ui.setTouchVisible(false);
    this.ui.showScreen('pause');
  }

  resumeGame(): void {
    if (!this.pauseOpen) return;
    this.pauseOpen = false;
    this.ui.showScreen('none');
    this.ui.setTouchVisible(true);
    this.input.reset();
    this.audio.resumeMusic();
    this.sceneRef?.setPaused(false);
  }

  restartLevel(): void {
    this.pauseOpen = false;
    this.store.clearRun();
    this.savedRun = null;
    this.startGame(null);
  }

  quitToTitle(): void {
    if (this.state === 'game' && this.sceneRef) this.persistRun(this.sceneRef.getWorld().makeSnapshot());
    this.audio.resumeMusic();
    this.showTitle();
  }

  onRunCleared(summary: RunSummary): void {
    this.state = 'results';
    this.pauseOpen = false;
    this.store.clearRun();
    this.savedRun = null;
    this.ui.setTouchVisible(false);
    this.audio.playSfx('results');
    this.audio.playMusic('victory');
    this.ui.showResults(summary);
  }

  onRunGameOver(summary: RunSummary): void {
    this.state = 'gameover';
    this.pauseOpen = false;
    this.store.clearRun();
    this.savedRun = null;
    this.ui.setTouchVisible(false);
    this.audio.playSfx('gameover');
    this.audio.playMusic('gameover');
    this.ui.showGameOver(summary);
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------

  onSettingsChanged(next: Settings): void {
    const prevQuality = this.settings.renderQuality;
    this.settings = next;
    this.store.saveSettings(next);
    this.audio.setSettings(next);
    this.ui.setSettings(next);
    if (next.renderQuality !== prevQuality) {
      const inGame = this.state === 'game' && !!this.sceneRef;
      if (inGame && this.sceneRef) this.persistRun(this.sceneRef.getWorld().makeSnapshot());
      this.rebuildGame();
    }
    this.checkUnlock();
  }

  private rebuildGame(): void {
    if (!this.game) return;
    this.rebuilding = true;
    this.pauseOpen = false;
    this.sceneRef = null;
    this.quality = resolveQuality(this.settings.renderQuality);
    const old = this.game;
    this.game = null;
    old.destroy(true);
    const parent = document.getElementById('game-container');
    if (parent) parent.innerHTML = '';
    this.start();
  }
}
