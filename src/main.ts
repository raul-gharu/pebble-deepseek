/** Entry point: boots the GameApp, keeps the UI scale in sync with the stage size. */
import './ui/styles.css';
import { GameApp } from './app';

function syncUiScale(): void {
  const stage = document.getElementById('stage');
  if (!stage) return;
  const w = stage.clientWidth || window.innerWidth;
  // 1em of UI = 8 logical pixels of the 424×240 stage, scaled to the real stage width.
  const unit = Math.max(4, (w / 424) * 8);
  document.documentElement.style.setProperty('--u', `${unit.toFixed(2)}px`);
}

function boot(): void {
  const uiRoot = document.getElementById('ui');
  if (!uiRoot) throw new Error('#ui root missing');
  syncUiScale();
  new ResizeObserver(syncUiScale).observe(document.getElementById('stage') ?? document.body);
  window.addEventListener('resize', syncUiScale);
  window.addEventListener('orientationchange', () => window.setTimeout(syncUiScale, 120));

  const app = new GameApp(uiRoot);
  app.start();

  const params = new URLSearchParams(window.location.search);
  if (import.meta.env.DEV && params.get('lab') === '1') {
    const startLab = (): void => app.startLab();
    window.addEventListener('pebble:lab', startLab);
    // Wait until the title scene is actually running before swapping in the lab.
    // Starting the lab straight after boot races with Phaser's queued Title start,
    // which would then come up on top of the Game scene.
    const timer = window.setInterval(() => {
      const g = (window as unknown as { __pebble?: GameApp }).__pebble;
      if (g && g.game?.isBooted && g.game.scene.isActive('Title')) {
        window.clearInterval(timer);
        if (params.get('labAuto') !== '0') startLab();
      }
    }, 100);
  }
  void app;
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
