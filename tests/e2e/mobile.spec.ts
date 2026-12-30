import { expect, test, type Page } from '@playwright/test';
import { gotoTitle, seedStorage, shot, startNewGame, watchConsole } from './helpers';

/**
 * Mobile touch play: a landscape phone (844×390) with touch enabled. The on-screen
 * joystick is dragged with one finger while a second finger presses JUMP
 * (multi-touch), the pause button is tapped, and the D-pad layout is checked
 * alongside the portrait "rotate" hint.
 */

async function touch(
  cdp: any,
  type: 'touchStart' | 'touchMove' | 'touchEnd',
  points: Array<{ x: number; y: number; id: number }>,
): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map((p) => ({
      x: Math.round(p.x),
      y: Math.round(p.y),
      id: p.id,
      radiusX: 4,
      radiusY: 4,
      force: 1,
    })),
  });
}

async function centre(page: Page, selector: string): Promise<{ x: number; y: number; r: number }> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`no bounding box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, r: Math.min(box.width, box.height) / 2 };
}

test.describe('mobile landscape touch controls', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test('joystick + multi-touch jump, pause tap and D-pad layout', async ({ page, context }) => {
    const errors = watchConsole(page);
    await seedStorage(page, { introSeen: true });
    await gotoTitle(page);
    await startNewGame(page, 'easy');

    // Touch controls are shown on a touch device: joystick, SLIDE and JUMP.
    const touchRoot = page.locator('#touch');
    await expect(touchRoot).not.toHaveClass(/hidden/);
    await expect(touchRoot.locator('[data-touch="stick"]')).toBeVisible();
    await expect(touchRoot.locator('[data-touch="jump"]')).toBeVisible();
    await expect(touchRoot.locator('[data-touch="slide"]')).toBeVisible();
    await expect(page.locator('#hud [data-ref="hearts"] .heart.full')).toHaveCount(5);

    const cdp = await context.newCDPSession(page);
    const stick = await centre(page, '[data-touch="stick"]');
    const jump = await centre(page, '[data-touch="jump"]');
    const startX = await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().player.x);

    // One finger pushes the joystick right.
    const p1 = { x: stick.x, y: stick.y, id: 1 };
    await touch(cdp, 'touchStart', [p1]);
    await touch(cdp, 'touchMove', [{ x: stick.x + stick.r * 0.85, y: stick.y, id: 1 }]);
    await page.waitForTimeout(650);
    const running = await page.evaluate(() => {
      const w = window.__pebble!.sceneRef!.getWorld();
      return {
        x: w.player.x,
        vx: w.player.vx,
        move: w.player.move,
        knob: (document.querySelector('[data-touch="stick"] .knob') as HTMLElement).style.transform,
      };
    });
    expect(running.x).toBeGreaterThan(startX + 70);
    expect(running.vx).toBeGreaterThan(80);
    expect(running.knob).toContain('translate');

    // A second finger taps JUMP while the joystick is still held: Pebble leaves the ground.
    const p2 = { x: jump.x, y: jump.y, id: 2 };
    await touch(cdp, 'touchMove', [{ x: stick.x + stick.r * 0.85, y: stick.y, id: 1 }]);
    await touch(cdp, 'touchStart', [{ x: stick.x + stick.r * 0.85, y: stick.y, id: 1 }, p2]);
    await page.waitForTimeout(160);
    const jumped = await page.evaluate(() => {
      const w = window.__pebble!.sceneRef!.getWorld();
      return {
        move: w.player.move,
        vy: w.player.vy,
        vx: w.player.vx,
        slideActive: (document.querySelector('[data-touch="slide"]') as HTMLElement).classList.contains(
          'active',
        ),
        jumpActive: (document.querySelector('[data-touch="jump"]') as HTMLElement).classList.contains(
          'active',
        ),
      };
    });
    await shot(page, 'e2e-10-mobile-touch');
    expect(jumped.move).toBe('air');
    expect(jumped.vy).toBeLessThan(0);
    expect(jumped.vx).toBeGreaterThan(40); // still steering with the joystick finger
    expect(jumped.jumpActive).toBe(true);
    await touch(cdp, 'touchEnd', []);
    await page.waitForTimeout(300);

    // The joystick release stops the input: no stuck run to the right.
    await page.waitForFunction(
      () => Math.abs(window.__pebble!.sceneRef!.getWorld().player.vx) < 30,
      undefined,
      { timeout: 4000 },
    );

    // The HUD pause button works with a tap and the Resume button resumes play.
    await page.locator('#hud [data-action="pause"]').tap();
    await expect(page.locator('[data-action="resume"]')).toBeVisible();
    await expect(touchRoot).toHaveClass(/hidden/);
    await page.locator('[data-action="resume"]').tap();
    await expect(touchRoot).not.toHaveClass(/hidden/);
    await page.waitForTimeout(200);

    // Switch to the D-pad layout from the pause menu; the D-pad replaces the joystick and drives Pebble.
    await page.locator('#hud [data-action="pause"]').tap();
    await page.locator('#screen-root [data-action="settings"]').tap();
    const panel = page.locator('[role="dialog"][aria-label="Settings"]');
    await panel.locator('#set-touchLayout').selectOption('dpad');
    await panel.locator('#set-touchLeftHanded').check();
    await panel.locator('.btn-row [data-action="back"]').tap();
    await page.locator('[data-action="resume"]').tap();
    await expect(touchRoot.locator('[data-touch="stick"]')).toHaveCount(0);
    await expect(touchRoot.locator('[data-touch="right"]')).toBeVisible();
    await expect(touchRoot).toHaveClass(/right-hand/);
    await shot(page, 'e2e-11-mobile-dpad');

    const right = await centre(page, '[data-touch="right"]');
    const xBefore = await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().player.x);
    await touch(cdp, 'touchStart', [{ x: right.x, y: right.y, id: 1 }]);
    await page.waitForTimeout(600);
    const dpadRun = await page.evaluate(() => {
      const w = window.__pebble!.sceneRef!.getWorld();
      return {
        x: w.player.x,
        vx: w.player.vx,
        active: (document.querySelector('[data-touch="right"]') as HTMLElement).classList.contains('active'),
      };
    });
    await touch(cdp, 'touchEnd', []);
    expect(dpadRun.x).toBeGreaterThan(xBefore + 60);
    expect(dpadRun.vx).toBeGreaterThan(60);
    expect(dpadRun.active).toBe(true);
    await page.waitForTimeout(300);

    // Rotating to portrait mid-run keeps the simulation running.
    await page.setViewportSize({ width: 390, height: 844 });
    const tA = await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().ticks);
    await page.waitForTimeout(400);
    const tB = await page.evaluate(() => window.__pebble!.sceneRef!.getWorld().ticks);
    expect(tB).toBeGreaterThan(tA);
    expect(errors).toEqual([]);
  });
});

test.describe('mobile portrait', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test('shows the rotate hint in portrait and keeps the layout on screen', async ({ page }) => {
    const errors = watchConsole(page);
    await seedStorage(page, { introSeen: true });
    await gotoTitle(page);
    await shot(page, 'e2e-12-portrait-title');
    await page.locator('[data-action="new-easy"]').tap();
    await page.waitForFunction(() => {
      try {
        return window.__pebble?.state === 'game' && window.__pebble.sceneRef?.getWorld().ticks >= 0;
      } catch {
        return false;
      }
    });
    // The rotate hint toast is raised a moment after the scene starts.
    await expect(page.locator('[data-ref="toast"]')).toContainText('Turn your phone sideways', {
      timeout: 4000,
    });
    // Essential controls are inside the viewport.
    for (const sel of ['[data-touch="stick"]', '[data-touch="jump"]', '[data-touch="slide"]']) {
      const box = await page.locator(sel).boundingBox();
      expect(box, sel).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390 + 1);
      expect(box!.y + box!.height).toBeLessThanOrEqual(844 + 1);
    }
    await shot(page, 'e2e-13-portrait-play');
    expect(errors).toEqual([]);
  });
});
