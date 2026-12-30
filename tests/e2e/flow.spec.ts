import { expect, test } from '@playwright/test';
import {
  gotoTitle,
  readStored,
  seedStorage,
  shot,
  startNewGame,
  waitForState,
  waitForWorld,
  watchConsole,
} from './helpers';

/**
 * Desktop flow through the real production build: title → first-run intro
 * (unskippable, persisted) → gameplay HUD, then keyboard control, pause /
 * resume, visibility auto-pause, settings persistence, key remapping, chase →
 * boss music hand-over, boss defeat → results, continue-run, and game over.
 */

test('boots to the title screen, plays the unskippable first-run intro, then starts gameplay', async ({
  page,
}) => {
  const errors = watchConsole(page);
  await seedStorage(page, {}); // fresh profile: no intro flag, no settings
  await gotoTitle(page);

  // Title screen content and title music.
  await expect(page.locator('#screen-title img.title-logo')).toBeVisible();
  await expect(page.locator('[data-action="new-standard"]')).toHaveText('New Game · Standard');
  await expect(page.locator('[data-action="new-easy"]')).toHaveText('New Game · Easy');
  await expect(page.locator('[data-action="howto"]')).toBeVisible();
  await expect(page.locator('[data-action="settings"]')).toBeVisible();
  await expect(page.locator('[data-action="continue"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__pebble!.audio.currentMusic)).toBe('title');
  expect(await page.evaluate(() => window.__pebble!.input)).toBeTruthy();
  await shot(page, 'e2e-01-title');

  // How to Play opens and closes without leaving the title.
  await page.locator('[data-action="howto"]').click();
  await expect(page.locator('[role="dialog"][aria-label="How to play"]')).toBeVisible();
  await page.locator('[role="dialog"][aria-label="How to play"] [data-action="back"]').last().click();
  await expect(page.locator('#screen-title')).toBeVisible();

  // New Game starts the intro on a fresh profile.
  const t0 = Date.now();
  await page.locator('[data-action="new-standard"]').click();
  await waitForState(page, 'intro');
  await expect(page.locator('#screen-intro')).toBeVisible();
  expect(await page.evaluate(() => window.__pebble!.audio.currentMusic)).toBe('intro');
  // No skip button is offered on the first viewing.
  await expect(page.locator('[data-action="skipIntro"]')).toHaveClass(/hidden/);
  for (let i = 0; i < 5; i++) {
    await expect(page.locator('[data-ref="introDots"] .intro-dot')).toHaveCount(5);
  }
  await shot(page, 'e2e-02-intro');
  await page.waitForTimeout(1500);
  // Escape and Space must not cut the first-run intro short.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await expect(page.locator('#screen-intro')).toBeVisible();
  expect(await page.evaluate(() => window.__pebble!.state)).toBe('intro');
  await expect(page.locator('[data-ref="introCaption"]')).not.toBeEmpty();

  // The intro plays through on its own (about 19 s on a fresh profile) into gameplay.
  await waitForWorld(page, 40000);
  const introSeconds = (Date.now() - t0) / 1000;
  expect(introSeconds).toBeGreaterThan(15);
  expect(introSeconds).toBeLessThan(30);

  // The first viewing is remembered for next time.
  expect(await readStored(page, 'pebble.introSeen')).toEqual({ version: 1, seen: true });
  expect(await page.evaluate(() => window.__pebble!.audio.currentMusic)).toBe('frostfall');

  // Gameplay HUD for Standard: 3 hearts, 5 lives, 0 of 367 pebbles, timer running.
  const hud = page.locator('#hud');
  await expect(hud).toBeVisible();
  await expect(hud.locator('[data-ref="hearts"] .heart.full')).toHaveCount(3);
  await expect(hud.locator('[data-ref="lives"]')).toHaveText('5');
  await expect(hud.locator('[data-ref="diff"]')).toHaveText('Standard');
  await expect(hud.locator('[data-ref="pebbles"]')).toHaveText('0');
  await expect(hud.locator('[data-ref="pebblesTotal"]')).toHaveText('367');
  await expect(hud.locator('[data-ref="score"]')).toHaveText('0');
  await expect(hud.locator('[data-ref="bossbar"]')).toHaveClass(/hidden/);
  await page.waitForTimeout(1200);
  await expect(hud.locator('[data-ref="time"]')).not.toHaveText('0:00.0');
  await shot(page, 'e2e-03-game-start');

  expect(errors).toEqual([]);
});

test('keyboard control, pause, visibility auto-pause, settings persistence and key remapping', async ({
  page,
}) => {
  const errors = watchConsole(page);
  await seedStorage(page, { introSeen: true });
  await gotoTitle(page);

  // With the intro already seen, New Game drops straight into the run.
  await startNewGame(page, 'easy');
  await waitForState(page, 'game', 3000);
  const hud = page.locator('#hud');
  await expect(hud.locator('[data-ref="hearts"] .heart.full')).toHaveCount(5);
  await expect(hud.locator('[data-ref="lives"]')).toHaveText('∞');
  await expect(hud.locator('[data-ref="diff"]')).toHaveText('Easy');

  // Holding right accelerates Pebble along the snow.
  const x0 = await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().player.x);
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(700);
  const moving = await page.evaluate(() => {
    const w = window.__pebble!.sceneRef!.getWorld();
    return { x: w.player.x, vx: w.player.vx, move: w.player.move };
  });
  await page.keyboard.up('ArrowRight');
  expect(moving.x).toBeGreaterThan(x0 + 80);
  expect(moving.vx).toBeGreaterThan(100);

  // Space jumps (leaves the ground with upward velocity).
  await page.waitForTimeout(250);
  await page.keyboard.down('Space');
  await page.waitForTimeout(140);
  const jumping = await page.evaluate(() => {
    const w = window.__pebble!.sceneRef!.getWorld();
    return { move: w.player.move, vy: w.player.vy, y: w.player.y };
  });
  await page.keyboard.up('Space');
  expect(jumping.move).toBe('air');
  expect(jumping.vy).toBeLessThan(0);

  // Escape opens the pause menu and freezes the simulation and the music.
  await page.keyboard.press('Escape');
  const resume = page.locator('[data-action="resume"]');
  await expect(resume).toBeVisible();
  const pausedA = await page.evaluate(() => {
    const p = window.__pebble!;
    return {
      ticks: p.sceneRef!.getWorld().ticks,
      musicPaused: p.audio.paused,
      touchHidden: document.getElementById('touch')!.classList.contains('hidden'),
    };
  });
  await page.waitForTimeout(500);
  const pausedB = await page.evaluate(() => {
    const p = window.__pebble!;
    return {
      ticks: p.sceneRef!.getWorld().ticks,
      musicPaused: p.audio.paused,
      paused: p.sceneRef!.getWorld().ticks,
    };
  });
  expect(pausedB.ticks).toBe(pausedA.ticks);
  expect(pausedA.musicPaused).toBe(true);
  expect(pausedA.touchHidden).toBe(true);
  await shot(page, 'e2e-04-pause');

  // Resume: the simulation runs again.
  await resume.click();
  await expect(page.locator('#screen-root')).toBeEmpty();
  await page.waitForTimeout(400);
  const resumed = await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().ticks);
  expect(resumed).toBeGreaterThan(pausedB.ticks);

  // Losing tab visibility auto-pauses the run.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(resume).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });

  // Settings from the pause menu: high contrast + larger text persist immediately.
  await page.locator('#screen-root [data-action="settings"]').click();
  const panel = page.locator('[role="dialog"][aria-label="Settings"]');
  await expect(panel).toBeVisible();
  await panel.locator('#set-highContrast').check();
  await panel.locator('#set-textScale').fill('1.3');
  await panel.locator('#set-reducedMotion').check();
  const stored = await readStored(page, 'pebble.settings');
  expect(stored).toMatchObject({ version: 1, highContrast: true, textScale: 1.3, reducedMotion: true });
  const applied = await page.evaluate(() => ({
    hc: document.getElementById('app')!.classList.contains('hc'),
    rm: document.getElementById('app')!.classList.contains('reduced-motion'),
    scale: document.documentElement.style.getPropertyValue('--text-scale'),
  }));
  expect(applied).toEqual({ hc: true, rm: true, scale: '1.3' });
  await shot(page, 'e2e-05-settings');
  await panel.locator('.btn-row [data-action="back"]').click();
  await expect(resume).toBeVisible();
  await resume.click();

  // Settings survive a full page reload.
  await page.reload();
  await waitForState(page, 'title');
  const afterReload = await page.evaluate(() => {
    const p = window.__pebble!;
    return {
      hc: document.getElementById('app')!.classList.contains('hc'),
      rm: document.getElementById('app')!.classList.contains('reduced-motion'),
      scale: document.documentElement.style.getPropertyValue('--text-scale'),
      settings: {
        highContrast: p.settings.highContrast,
        textScale: p.settings.textScale,
        reducedMotion: p.settings.reducedMotion,
      },
    };
  });
  expect(afterReload.hc).toBe(true);
  expect(afterReload.rm).toBe(true);
  expect(afterReload.scale).toBe('1.3');
  expect(afterReload.settings).toEqual({ highContrast: true, textScale: 1.3, reducedMotion: true });
  // The intro was already seen before the reload, so it is not replayed.
  expect(await readStored(page, 'pebble.introSeen')).toEqual({ version: 1, seen: true });

  // Key remapping: bind Jump to K and verify it persists and works in play.
  await page.locator('[data-action="settings"]').click();
  const jumpBind = page.locator('[data-action="rebind"][data-key="jump"]');
  await expect(jumpBind).toHaveText('Space');
  await jumpBind.click();
  await expect(jumpBind).toHaveText('Press…');
  await page.keyboard.press('KeyK');
  await expect(jumpBind).toHaveText('K');
  expect((await readStored(page, 'pebble.settings')).keyBindings.jump).toBe('KeyK');
  await page.locator('[role="dialog"][aria-label="Settings"] .btn-row [data-action="back"]').click();
  await expect(page.locator('#screen-title')).toBeVisible();

  await startNewGame(page, 'easy');
  await page.waitForTimeout(300);
  await page.keyboard.down('KeyK');
  await page.waitForTimeout(150);
  const remapped = await page.evaluate(() => {
    const w = window.__pebble!.sceneRef!.getWorld();
    return { move: w.player.move, vy: w.player.vy };
  });
  await page.keyboard.up('KeyK');
  expect(remapped.move).toBe('air');
  expect(remapped.vy).toBeLessThan(0);
  // Space is no longer Jump.
  await page.waitForFunction(
    () => window.__pebble!.sceneRef!.getWorld().player.move === 'ground',
    undefined,
    { timeout: 5000 },
  );
  await page.keyboard.down('Space');
  await page.waitForTimeout(140);
  const stillGrounded = await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().player.move);
  await page.keyboard.up('Space');
  expect(stillGrounded).toBe('ground');

  expect(errors).toEqual([]);
});

test('first visit honours the system reduced-motion preference; a saved choice overrides it', async ({
  page,
}) => {
  const errors = watchConsole(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedStorage(page, { introSeen: true }); // no saved settings: a first visit
  await gotoTitle(page);
  await expect(page.locator('#app')).toHaveClass(/reduced-motion/);
  expect(await page.evaluate(() => window.__pebble!.settings.reducedMotion)).toBe(true);
  await page.locator('[data-action="settings"]').click();
  await expect(page.locator('#set-reducedMotion')).toBeChecked();
  await page.locator('#set-reducedMotion').uncheck();
  expect((await readStored(page, 'pebble.settings')).reducedMotion).toBe(false);
  await page.reload();
  await waitForState(page, 'title');
  expect(await page.evaluate(() => window.__pebble!.settings.reducedMotion)).toBe(false);
  await expect(page.locator('#app')).not.toHaveClass(/reduced-motion/);
  expect(errors).toEqual([]);
});

test('chase hands over to the boss with shared boss music; defeating it reaches the results screen and a saved run continues', async ({
  page,
}) => {
  const errors = watchConsole(page);
  await seedStorage(page, { introSeen: true });
  await gotoTitle(page);
  await startNewGame(page, 'easy');

  // Entering the harbour chase switches to the boss track.
  await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().debugPlaceAt('chase'));
  await page.waitForFunction(() => window.__pebble!.sceneRef!.getWorld().phase === 'chase', undefined, {
    timeout: 5000,
  });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__pebble!.audio.currentMusic)).toBe('boss');
  const bossSoundBefore = await page.evaluate(() => {
    const a = window.__pebble!.audio;
    const s = a.sounds.get('boss');
    (window as any).__bossSound = s;
    (window as any).__bossSeek = s ? s.seek : null;
    return { has: !!s, paused: a.paused, seek: s ? s.seek : null, playing: s ? s.isPlaying : false };
  });
  // Run right to outrun the avalanche and reach the arena.
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().phase)).toBe('chase');
  await shot(page, 'e2e-06-chase');
  await page.waitForFunction(() => window.__pebble!.sceneRef!.getWorld().phase === 'boss', undefined, {
    timeout: 20000,
  });
  await page.keyboard.up('ArrowRight');
  await expect(page.locator('[data-ref="bossbar"]')).not.toHaveClass(/hidden/);
  await expect(page.locator('[data-ref="bossbar"] .pip.on')).toHaveCount(5);
  await page.waitForTimeout(600);
  // Same track, not restarted: the same Phaser sound is still playing and its playhead moved on.
  const bossSoundAfter = await page.evaluate(() => {
    const a = window.__pebble!.audio;
    const s = a.sounds.get('boss');
    return {
      same: s === (window as any).__bossSound,
      seek: s ? s.seek : null,
      playing: s ? s.isPlaying : false,
      current: a.currentMusic,
    };
  });
  expect(bossSoundAfter.current).toBe('boss');
  expect(bossSoundAfter.same).toBe(true);
  expect(bossSoundAfter.playing).toBe(true);
  if (typeof bossSoundBefore.seek === 'number' && bossSoundBefore.seek > 0.3) {
    expect(bossSoundAfter.seek).toBeGreaterThan(bossSoundBefore.seek);
  }
  await shot(page, 'e2e-07-arena');

  // Topple the boss: lower it to its last hit point and expose it under the player.
  await page.evaluate(() => {
    const w = window.__pebble!.sceneRef!.getWorld();
    const b = w.boss;
    b.hp = 1;
    b.mode = 'recover';
    b.attack = 'sweep';
    b.t = 0;
    b.glow = 0;
    b.hitsThisWindow = 0;
    b.vx = 0;
    b.vy = 0;
    b.y = w.arena.floorY - 22;
    b.x = w.player.x;
    w.player.invuln = 5;
  });
  await page.waitForFunction(() => window.__pebble!.sceneRef!.getWorld().boss.hp === 0, undefined, {
    timeout: 5000,
  });
  const results = page.locator('[role="dialog"][aria-label="Results"]');
  await expect(results).toBeVisible({ timeout: 15000 });
  await expect(results.locator('h2')).toHaveText('Frostfall Coast Cleared!');
  await expect(results).toContainText('Boss health left0 / 5');
  await expect(results).toContainText('Easy');
  expect(await page.evaluate(() => window.__pebble!.audio.currentMusic)).toBe('victory');
  expect(await page.evaluate(() => window.__pebble!.state)).toBe('results');
  expect(await readStored(page, 'pebble.run')).toBeNull();
  await shot(page, 'e2e-08-results');

  // Play Again restarts on the same difficulty; quitting to the title saves the run.
  await page.locator('[data-action="new-again"]').click();
  await waitForWorld(page);
  await expect(page.locator('#hud [data-ref="hearts"] .heart.full')).toHaveCount(5);
  await page.waitForTimeout(2300); // let the periodic autosave write the run
  expect(await readStored(page, 'pebble.run')).toMatchObject({
    version: 1,
    difficulty: 'easy',
    anchor: 'spawn',
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-action="resume"]')).toBeVisible();
  await page.locator('[data-action="quit"]').click();
  await waitForState(page, 'title');
  await expect(page.locator('[data-action="continue"]')).toBeVisible();
  const saved = await readStored(page, 'pebble.run');
  expect(saved).toMatchObject({ version: 1, levelId: 'frostfall-coast', difficulty: 'easy' });

  // The saved run survives a reload and resumes from the title's Continue button.
  await page.reload();
  await waitForState(page, 'title');
  const cont = page.locator('[data-action="continue"]');
  await expect(cont).toBeVisible();
  await cont.click();
  await waitForWorld(page);
  const resumed = await page.evaluate(() => {
    const w = window.__pebble!.sceneRef!.getWorld();
    return {
      phase: w.phase,
      x: w.player.x,
      hearts: w.hearts,
      lives: w.lives,
      difficulty: w.difficultyId,
      move: w.player.move,
    };
  });
  expect(resumed.phase).toBe('traversal');
  expect(resumed.x).toBeLessThan(120);
  expect(resumed.hearts).toBe(5);
  expect(resumed.lives).toBe(-1);
  expect(resumed.difficulty).toBe('easy');
  expect(resumed.move).toBe('ground');

  expect(errors).toEqual([]);
});

test('game over ends a Standard run and Try Easy Mode restarts with five hearts', async ({ page }) => {
  const errors = watchConsole(page);
  await seedStorage(page, { introSeen: true });
  await gotoTitle(page);
  await startNewGame(page, 'standard');
  await expect(page.locator('#hud [data-ref="hearts"] .heart.full')).toHaveCount(3);
  await expect(page.locator('#hud [data-ref="lives"]')).toHaveText('5');
  await page.waitForTimeout(300);

  // Spend the last life: one hit on the final heart.
  await page.evaluate(() => {
    const w = window.__pebble!.sceneRef!.getWorld();
    w.lives = 1;
    w.hearts = 1;
    w.player.invuln = 0;
    w.hurt('e2e', [], w.player.x);
  });
  const dialog = page.locator('[role="dialog"][aria-label="Game over"]');
  await expect(dialog).toBeVisible({ timeout: 10000 });
  await expect(dialog.locator('h2')).toContainText('Game Over');
  await expect(dialog).toContainText('Standard');
  await expect(dialog.locator('[data-action="new-again"]')).toHaveText('Try Again');
  await expect(dialog.locator('[data-action="new-easy"]')).toHaveText('Try Easy Mode');
  await expect(dialog.locator('[data-action="title"]')).toBeVisible();
  expect(await page.evaluate(() => window.__pebble!.audio.currentMusic)).toBe('gameover');
  expect(await page.evaluate(() => window.__pebble!.state)).toBe('gameover');
  expect(await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().phase)).toBe('gameover');
  expect(await readStored(page, 'pebble.run')).toBeNull();
  await shot(page, 'e2e-09-gameover');

  // Try Easy Mode: a fresh Easy run with five hearts and unlimited lives.
  await dialog.locator('[data-action="new-easy"]').click();
  await waitForWorld(page);
  await expect(page.locator('#hud [data-ref="hearts"] .heart.full')).toHaveCount(5);
  await expect(page.locator('#hud [data-ref="lives"]')).toHaveText('∞');
  const easy = await page.evaluate(() => {
    const w = window.__pebble!.sceneRef!.getWorld();
    return {
      diff: w.difficultyId,
      lives: w.lives,
      hearts: w.hearts,
      deaths: w.deaths,
      phase: w.phase,
      time: w.time,
    };
  });
  expect(easy).toMatchObject({ diff: 'easy', lives: -1, hearts: 5, deaths: 0, phase: 'traversal' });
  expect(easy.time).toBeLessThan(3);
  await expect(page.locator('#hud [data-ref="diff"]')).toHaveText('Easy');

  // Restart Level from the pause menu resets the run in place.
  await page.keyboard.press('Escape');
  await page.locator('[data-action="restart"]').click();
  await waitForWorld(page);
  await page.waitForTimeout(200);
  const restarted = await page.evaluate(() => {
    const w = window.__pebble!.sceneRef!.getWorld();
    return { x: w.player.x, lives: w.lives, hearts: w.hearts, pebbles: w.pebbles.size, score: w.score };
  });
  expect(restarted.x).toBeLessThan(100);
  expect(restarted.lives).toBe(-1);
  expect(restarted.hearts).toBe(5);
  expect(restarted.pebbles).toBe(0);
  expect(restarted.score).toBe(0);

  expect(errors).toEqual([]);
});
