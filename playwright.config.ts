import { defineConfig } from '@playwright/test';

// E2E runs against the production preview build: unless PW_BASE_URL points at an
// already-running server, Playwright builds `dist/` and serves it with `vite preview`
// on port 4173 (an existing server on that port is reused).
// Only Chromium is installed in this environment, so the suite targets Chromium
// (desktop 1280×800 plus emulated touch phones in tests/e2e/mobile.spec.ts).
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120000,
  expect: { timeout: 15000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.PW_BASE_URL ?? 'http://127.0.0.1:4173',
    viewport: { width: 1280, height: 800 },
    screenshot: 'only-on-failure',
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  webServer: process.env.PW_BASE_URL
    ? undefined
    : {
        command: 'npm run build && npm run preview -- --port 4173 --strictPort',
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: true,
        timeout: 180000,
      },
});
