/**
 * Parallax backdrop: a sky image plus horizontally scrolling, mirrored-tile strips
 * pinned to the camera viewport. The objects live in the scene with scrollFactor 0;
 * `update(camX, zoom)` counter-scales them so they always fill the view even when the
 * gameplay camera zooms (e.g. the boss arena) — no second camera needed.
 */
import Phaser from 'phaser';
import { VIEW_H, VIEW_W } from '../config/game';

export interface LayerSpec {
  key: string;
  factor: number;
}

export class Backdrop {
  private sky: Phaser.GameObjects.Image;
  private layers: { ts: Phaser.GameObjects.TileSprite; factor: number }[] = [];
  private objects: (Phaser.GameObjects.Image | Phaser.GameObjects.TileSprite)[] = [];

  constructor(scene: Phaser.Scene, sky: string, layers: LayerSpec[], baseDepth = -40) {
    this.sky = scene.add.image(0, 0, sky).setOrigin(0, 0).setScrollFactor(0).setDepth(baseDepth);
    this.objects.push(this.sky);
    layers.forEach((l, i) => {
      const ts = scene.add
        .tileSprite(0, 0, VIEW_W, VIEW_H, l.key)
        .setOrigin(0, 0)
        .setScrollFactor(0)
        .setDepth(baseDepth + 2 + i);
      this.layers.push({ ts, factor: l.factor });
      this.objects.push(ts);
    });
  }

  /** Pin to the viewport and scroll the layers for a camera centred at camX with zoom z. */
  update(camX: number, zoom = 1): void {
    const inv = 1 / zoom;
    const ox = -(1 - zoom) * (VIEW_W / 2) * inv;
    const oy = -(1 - zoom) * (VIEW_H / 2) * inv;
    for (const o of this.objects) {
      o.setScale(inv);
      o.setPosition(ox, oy);
    }
    for (const l of this.layers) l.ts.tilePositionX = camX * l.factor;
  }

  setVisible(v: boolean): void {
    for (const o of this.objects) o.setVisible(v);
  }

  setAlpha(a: number): void {
    for (const o of this.objects) o.setAlpha(a);
  }

  destroy(): void {
    for (const o of this.objects) o.destroy();
    this.objects = [];
    this.layers = [];
  }
}
