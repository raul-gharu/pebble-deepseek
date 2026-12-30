/** TitleScene — animated backdrop behind the DOM title menu (sky, drifting snow, foreground ice). */
import Phaser from 'phaser';
import { VIEW_H, VIEW_W } from '../config/game';
import { getApp } from './context';

interface Flake {
  img: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  phase: number;
}

export class TitleScene extends Phaser.Scene {
  private flakes: Flake[] = [];

  constructor() {
    super('Title');
  }

  create(): void {
    this.cameras.main.setBackgroundColor('#162b4a');
    this.add.image(0, 0, 'sky_title').setOrigin(0, 0).setDepth(-10);
    const reduced = getApp().settings.reducedMotion;
    if (!reduced) {
      for (let i = 0; i < 34; i++) {
        const img = this.add
          .image(Math.random() * VIEW_W, Math.random() * VIEW_H, 'fx', 3)
          .setDepth(5)
          .setAlpha(0.35 + Math.random() * 0.45)
          .setScale(0.4 + Math.random() * 0.55);
        this.flakes.push({
          img,
          vx: -8 - Math.random() * 16,
          vy: 10 + Math.random() * 22,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }
    this.add.image(0, 0, 'fg_title').setOrigin(0, 0).setDepth(20);
  }

  override update(_time: number, delta: number): void {
    const dt = Math.min(delta, 100) / 1000;
    for (const f of this.flakes) {
      f.phase += dt * 1.3;
      f.img.x += (f.vx + Math.sin(f.phase) * 12) * dt;
      f.img.y += f.vy * dt;
      if (f.img.y > VIEW_H + 8) {
        f.img.y = -8;
        f.img.x = Math.random() * (VIEW_W + 40);
      }
      if (f.img.x < -8) f.img.x = VIEW_W + 8;
    }
  }
}
