/** Shared handle to the running GameApp for Phaser scenes. */
import type { GameApp } from '../app';

let current: GameApp | null = null;

export function setApp(app: GameApp): void {
  current = app;
}

export function getApp(): GameApp {
  if (!current) throw new Error('GameApp has not been initialised');
  return current;
}
