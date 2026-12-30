import { expect, type Page } from '@playwright/test';

/** Shape of the runtime debugging handle the app exposes in `start()` as `window.__pebble`. */
export type Pebble = {
  state: 'boot' | 'title' | 'intro' | 'game' | 'results' | 'gameover';
  settings: Record<string, unknown> & { keyBindings: Record<string, string> };
  sceneRef: { getWorld: () => any; setPaused: (v: boolean) => void } | null;
  audio: { currentMusic: string | null; paused: boolean; sounds: Map<string, any> };
  ui: { toast: (text: string, ms?: number) => void };
  input: unknown;
  game: unknown;
};

declare global {
  interface Window {
    __pebble?: Pebble;
  }
}

/** Collect console errors / uncaught exceptions for the lifetime of a page. */
export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

interface SeedOptions {
  introSeen?: boolean;
  settings?: Record<string, unknown>;
}

/**
 * Seed localStorage before the very first load only (sessionStorage remembers that
 * we already seeded, so a later page.reload() sees what the game itself wrote).
 */
export async function seedStorage(page: Page, opts: SeedOptions = {}): Promise<void> {
  await page.addInitScript((o: SeedOptions) => {
    try {
      if (window.sessionStorage.getItem('__e2e_seeded')) return;
      window.sessionStorage.setItem('__e2e_seeded', '1');
      if (o.introSeen)
        window.localStorage.setItem('pebble.introSeen', JSON.stringify({ version: 1, seen: true }));
      if (o.settings)
        window.localStorage.setItem('pebble.settings', JSON.stringify({ version: 1, ...o.settings }));
    } catch {
      /* storage blocked: the game falls back to defaults */
    }
  }, opts);
}

/** Navigate to the game and wait for the title screen. */
export async function gotoTitle(page: Page): Promise<void> {
  await page.goto('/');
  await waitForState(page, 'title');
  await expect(page.locator('#screen-title')).toBeVisible();
}

export async function waitForState(page: Page, state: Pebble['state'], timeout = 30000): Promise<void> {
  await page.waitForFunction((s) => window.__pebble?.state === s, state, { timeout });
}

/** Wait until the Game scene has built its World and the sim is ticking. */
export async function waitForWorld(page: Page, timeout = 20000): Promise<void> {
  await page.waitForFunction(
    () => {
      try {
        const p = window.__pebble;
        if (!p || p.state !== 'game' || !p.sceneRef) return false;
        const w = p.sceneRef.getWorld();
        return !!w && w.ticks >= 0 && !!w.player;
      } catch {
        return false;
      }
    },
    undefined,
    { timeout },
  );
}

/** Start a new run from the title screen (intro must already have been seen). */
export async function startNewGame(page: Page, difficulty: 'standard' | 'easy'): Promise<void> {
  await page.locator(`[data-action="new-${difficulty}"]`).click();
  await waitForWorld(page);
}

/** Read localStorage JSON (or null). */
export async function readStored<T = any>(page: Page, key: string): Promise<T | null> {
  return page.evaluate((k) => {
    const raw = window.localStorage.getItem(k);
    return raw === null ? null : JSON.parse(raw);
  }, key);
}

/** Screenshot into evidence/ (relative to the workspace root). */
export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `evidence/${name}.png` });
}
