/**
 * IntroScene — five illustrated story panels with captions in the DOM overlay.
 * First viewing: 5 × 3.84 s = 19.2 s, matching intro.wav, and cannot be skipped.
 * Later viewings: the same panels play but a Skip button / Escape / Enter skips ahead.
 */
import Phaser from 'phaser';
import { getApp } from './context';

export interface IntroData {
  canSkip: boolean;
}

export const INTRO_PANEL_TIME = 3.84;
export const INTRO_PANELS = 5;

export class IntroScene extends Phaser.Scene {
  private panels: Phaser.GameObjects.Image[] = [];
  private elapsed = 0;
  private panelIdx = -1;
  private finished = false;
  private canSkip = false;

  constructor() {
    super('Intro');
  }

  create(data: IntroData): void {
    this.canSkip = data?.canSkip ?? false;
    this.elapsed = 0;
    this.panelIdx = -1;
    this.finished = false;
    this.panels = [];
    this.cameras.main.setBackgroundColor('#0b1420');
    for (let i = 1; i <= INTRO_PANELS; i++) {
      const img = this.add
        .image(0, 0, `intro_${i}`)
        .setOrigin(0, 0)
        .setDepth(i)
        .setAlpha(0)
        .setVisible(false);
      this.panels.push(img);
    }
    const app = getApp();
    app.ui.setIntroCaption('', 0, INTRO_PANELS, this.canSkip);
    if (this.canSkip) {
      const kb = this.input.keyboard;
      kb?.on('keydown-ESC', () => app.skipIntro());
      kb?.on('keydown-ENTER', () => app.skipIntro());
      kb?.on('keydown-SPACE', () => app.skipIntro());
    }
  }

  /** Skip requested from the DOM button or keyboard (ignored on first viewing). */
  skip(): void {
    if (!this.canSkip || this.finished) return;
    this.finish();
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    getApp().onIntroFinished();
  }

  override update(_time: number, delta: number): void {
    if (this.finished) return;
    this.elapsed += Math.min(delta, 100) / 1000;
    const total = INTRO_PANEL_TIME * INTRO_PANELS;
    if (this.elapsed >= total) {
      this.finish();
      return;
    }
    const idx = Math.min(INTRO_PANELS - 1, Math.floor(this.elapsed / INTRO_PANEL_TIME));
    const local = this.elapsed - idx * INTRO_PANEL_TIME;
    const alpha = Math.max(0, Math.min(1, local / 0.32, (INTRO_PANEL_TIME - local) / 0.32));
    for (let i = 0; i < this.panels.length; i++) {
      const p = this.panels[i];
      const on = i === idx && alpha > 0.004;
      p.setVisible(on);
      if (on) p.setAlpha(alpha);
    }
    if (idx !== this.panelIdx) {
      this.panelIdx = idx;
      getApp().onIntroPanel(idx);
    }
    // gentle ken-burns drift on the active panel
    const active = this.panels[idx];
    if (active && !getApp().settings.reducedMotion) {
      const u = local / INTRO_PANEL_TIME;
      const s = 1 + u * 0.035;
      active.setScale(s);
      active.setPosition((-424 * (s - 1)) / 2, (-240 * (s - 1)) / 2);
    } else if (active) {
      active.setScale(1).setPosition(0, 0);
    }
  }
}
