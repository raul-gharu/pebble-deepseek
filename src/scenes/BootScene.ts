/** BootScene — loads every generated asset, creates global animations, then hands control to GameApp. */
import Phaser from 'phaser';
import { createAnims, preloadAll } from '../rendering/assets';
import { getApp } from './context';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  preload(): void {
    const { width, height } = this.scale;
    const bar = this.add.graphics();
    const label = this.add
      .text(width / 2, height / 2 - 26, 'Pebble the Penguin', {
        fontFamily: 'monospace',
        fontSize: '12px',
        color: '#f1f0df',
      })
      .setOrigin(0.5);
    const tip = this.add
      .text(width / 2, height / 2 + 26, 'Warming up the ice…', {
        fontFamily: 'monospace',
        fontSize: '8px',
        color: '#b8c7d9',
      })
      .setOrigin(0.5);
    this.load.on('progress', (p: number) => {
      bar.clear();
      bar.fillStyle(0x121e30, 1).fillRoundedRect(width / 2 - 90, height / 2 - 8, 180, 16, 4);
      bar.fillStyle(0xffd447, 1).fillRoundedRect(width / 2 - 86, height / 2 - 4, Math.max(2, 172 * p), 8, 3);
    });
    this.load.on('complete', () => {
      bar.destroy();
      label.destroy();
      tip.destroy();
    });
    preloadAll(this);
  }

  create(): void {
    createAnims(this);
    getApp().onBooted();
  }
}
