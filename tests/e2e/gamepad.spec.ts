import { expect, test, type Page } from '@playwright/test';
import { gotoTitle, readStored, seedStorage, shot, waitForWorld, watchConsole } from './helpers';

/**
 * Gamepad support without physical hardware: a fake standard-mapping pad is
 * installed as `navigator.getGamepads` and its buttons are pressed from the
 * test. The app polls that same API, so this exercises the real read path:
 * menu focus navigation (D-pad + A), pause/resume with Start, slider and
 * checkbox adjustment (D-pad left/right, A), gamepad button remapping in
 * Settings (capture + persistence + swap rule), and the remapped button
 * actually jumping in play.
 */

interface FakePadState {
  buttons: { pressed: boolean; value: number }[];
  axes: number[];
}

declare global {
  interface Window {
    __pad: FakePadState;
  }
}

/** Buttons (W3C standard mapping). */
const A = 0;
const B = 1;
const Y = 3;
const START = 9;
const DPAD_UP = 12;
const DPAD_DOWN = 13;
const DPAD_LEFT = 14;
const DPAD_RIGHT = 15;

async function installFakePad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state: FakePadState = {
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
      axes: [0, 0, 0, 0],
    };
    window.__pad = state;
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [
        {
          id: 'Fake Pad (STANDARD GAMEPAD)',
          index: 0,
          connected: true,
          mapping: 'standard',
          timestamp: performance.now(),
          buttons: state.buttons,
          axes: state.axes,
          vibrationActuator: null,
        },
      ],
    });
  });
}

/** Hold a button for `hold` ms, then release it and let the pollers see the release. */
async function tap(page: Page, index: number, hold = 130): Promise<void> {
  await page.evaluate((i) => {
    window.__pad.buttons[i].pressed = true;
    window.__pad.buttons[i].value = 1;
  }, index);
  await page.waitForTimeout(hold);
  await page.evaluate((i) => {
    window.__pad.buttons[i].pressed = false;
    window.__pad.buttons[i].value = 0;
  }, index);
  await page.waitForTimeout(110);
}

/** data-action of the focused element, else its id, else its tag name. */
async function focused(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    return el.dataset.action ?? el.id ?? el.tagName;
  });
}

const world = (page: Page) =>
  page.evaluate(() => {
    const w = window.__pebble!.sceneRef!.getWorld();
    return {
      x: w.player.x,
      y: w.player.y,
      vx: w.player.vx,
      vy: w.player.vy,
      move: w.player.move,
      ticks: w.ticks,
    };
  });

test('gamepad drives menus, pauses and resumes, edits settings and remaps its buttons', async ({ page }) => {
  const errors = watchConsole(page);
  await installFakePad(page);
  await seedStorage(page, { introSeen: true });
  await gotoTitle(page);

  // Title: focus starts on the first button; D-pad moves it, A activates it.
  await expect.poll(() => focused(page)).toBe('new-standard');
  await tap(page, DPAD_DOWN);
  await expect.poll(() => focused(page)).toBe('new-easy');
  await tap(page, DPAD_DOWN);
  await expect.poll(() => focused(page)).toBe('howto');
  await tap(page, DPAD_UP);
  await expect.poll(() => focused(page)).toBe('new-easy');
  await tap(page, A); // confirm "New Game · Easy"
  await waitForWorld(page);
  await expect(page.locator('[data-ref="diff"]')).toHaveText('Easy');
  await expect(page.locator('.heart.full')).toHaveCount(5);

  // Start opens the pause dialog (timer frozen); A activates the focused Resume button.
  await tap(page, START, 160);
  await expect(page.locator('[role="dialog"][aria-label="Paused"]')).toBeVisible();
  const frozen = await world(page);
  await page.waitForTimeout(260);
  expect((await world(page)).ticks).toBe(frozen.ticks);
  await shot(page, 'e2e-14-gamepad-pause');
  await tap(page, A);
  await expect(page.locator('[role="dialog"][aria-label="Paused"]')).toHaveCount(0);
  await page.waitForTimeout(220);
  expect((await world(page)).ticks).toBeGreaterThan(frozen.ticks);

  // Pause → D-pad down to Settings → A opens it.
  await tap(page, START, 160);
  await expect(page.locator('[role="dialog"][aria-label="Paused"]')).toBeVisible();
  await tap(page, DPAD_DOWN);
  await expect.poll(() => focused(page)).toBe('settings');
  await tap(page, A);
  await expect(page.locator('[role="dialog"][aria-label="Settings"]')).toBeVisible();

  // Slider: D-pad right raises the text size by one step and persists it.
  await page.locator('#set-textScale').focus();
  const before = Number(await page.locator('#set-textScale').inputValue());
  await tap(page, DPAD_RIGHT);
  const after = Number(await page.locator('#set-textScale').inputValue());
  expect(after).toBeCloseTo(before + 0.05, 2);
  expect((await readStored(page, 'pebble.settings')).textScale).toBeCloseTo(after, 2);
  await tap(page, DPAD_LEFT);
  expect(Number(await page.locator('#set-textScale').inputValue())).toBeCloseTo(before, 2);

  // Checkbox: A toggles "Reduced motion", which also lands on #app.
  await page.locator('#set-reducedMotion').focus();
  await tap(page, A);
  await expect(page.locator('#set-reducedMotion')).toBeChecked();
  await expect(page.locator('#app')).toHaveClass(/reduced-motion/);
  expect((await readStored(page, 'pebble.settings')).reducedMotion).toBe(true);

  // Select: D-pad right switches the touch layout from joystick to d-pad.
  await page.locator('#set-touchLayout').focus();
  await tap(page, DPAD_RIGHT);
  await expect(page.locator('#set-touchLayout')).toHaveValue('dpad');
  expect((await readStored(page, 'pebble.settings')).touchLayout).toBe('dpad');
  await tap(page, DPAD_LEFT);
  await expect(page.locator('#set-touchLayout')).toHaveValue('joystick');

  // Gamepad remap: click the Jump pad button, press Y on the pad, see it stored.
  const padJump = page.locator('[data-action="rebindPad"][data-pad="jump"]');
  await expect(padJump).toHaveText('A');
  await padJump.click();
  await page.waitForTimeout(90); // let the capture prime with nothing held
  await expect(padJump).toHaveText('Press…');
  await tap(page, Y);
  await expect(padJump).toHaveText('Y');
  expect((await readStored(page, 'pebble.settings')).padBindings.jump).toBe(Y);
  await shot(page, 'e2e-15-settings-pad');

  // A button held while the capture starts is ignored until it is released.
  const padPause = page.locator('[data-action="rebindPad"][data-pad="pause"]');
  await expect(padPause).toHaveText('Start');
  await page.evaluate((i) => {
    window.__pad.buttons[i].pressed = true;
  }, A);
  await padPause.click();
  await page.waitForTimeout(160);
  await expect(padPause).toHaveText('Press…');
  await page.evaluate((i) => {
    window.__pad.buttons[i].pressed = false;
  }, A);
  await page.waitForTimeout(110);
  await expect(padPause).toHaveText('Press…');
  await tap(page, Y); // Y was Jump, so Pause takes Y and Jump inherits the old Pause button (Start)
  await expect(padPause).toHaveText('Y');
  await expect(padJump).toHaveText('Start');
  const swapped = (await readStored(page, 'pebble.settings')).padBindings;
  expect(swapped).toMatchObject({ jump: START, slide: 2, pause: Y });

  // Reset defaults puts every binding back.
  await page.locator('[data-action="reset-settings"]').click();
  await expect(page.locator('[data-action="rebindPad"][data-pad="jump"]')).toHaveText('A');
  await expect(page.locator('[data-action="rebindPad"][data-pad="pause"]')).toHaveText('Start');

  // Leave settings with the gamepad's B (east) button, which activates "Back" → Pause.
  await tap(page, B);
  await expect(page.locator('[role="dialog"][aria-label="Paused"]')).toBeVisible();
  await expect(page.locator('[role="dialog"][aria-label="Settings"]')).toHaveCount(0);

  // Re-remap Jump to Y (and keep it this time), then resume with A.
  await tap(page, DPAD_DOWN);
  await expect.poll(() => focused(page)).toBe('settings');
  await tap(page, A);
  await expect(page.locator('[role="dialog"][aria-label="Settings"]')).toBeVisible();
  await page.locator('[data-action="rebindPad"][data-pad="jump"]').click();
  await page.waitForTimeout(90);
  await tap(page, Y);
  await expect(page.locator('[data-action="rebindPad"][data-pad="jump"]')).toHaveText('Y');
  await tap(page, B);
  await expect(page.locator('[role="dialog"][aria-label="Paused"]')).toBeVisible();
  await tap(page, A);
  await expect(page.locator('[role="dialog"][aria-label="Paused"]')).toHaveCount(0);

  // In play: Y jumps; A no longer does. (Resuming with A may itself have
  // triggered a jump while the default binding was still active, so wait to land.)
  await expect.poll(async () => (await world(page)).move, { timeout: 4000 }).toBe('ground');
  await page.evaluate((i) => {
    window.__pad.buttons[i].pressed = true;
  }, Y);
  await page.waitForTimeout(120);
  const air = await world(page);
  await page.evaluate((i) => {
    window.__pad.buttons[i].pressed = false;
  }, Y);
  expect(air.move === 'air' || air.vy < -100).toBe(true);
  await expect.poll(async () => (await world(page)).move, { timeout: 4000 }).toBe('ground');
  await tap(page, A, 120);
  const still = await world(page);
  expect(still.move).toBe('ground');
  expect(Math.abs(still.vy)).toBeLessThan(40);

  // Start still pauses.
  await tap(page, START, 160);
  await expect(page.locator('[role="dialog"][aria-label="Paused"]')).toBeVisible();
  expect(errors).toEqual([]);
});
