# Testing

Pebble the Penguin is verified at three layers: a fast Vitest suite that runs the pure TypeScript
simulation headlessly in Node, a small set of Playwright browser tests against the production build,
and a manual checklist for things no automated test here can judge (audio by ear, real devices,
long-session feel).

No test needs a backend, network access or secrets. Everything runs from a clean `npm ci`.

## Commands

| Command                                         | What it does                                                                                                                                                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                                 | `typecheck` + `lint` + `test` + `validate:levels`. The gate to run before any hand-off.                                                                                                             |
| `npm run test`                                  | `vitest run` once. Unit and integration suites, Node environment, no browser or DOM.                                                                                                                |
| `npm run test:e2e`                              | `playwright test`. By default builds `dist/` and serves it with `vite preview` on `http://127.0.0.1:4173` (an existing server on that port is reused).                                              |
| `PW_BASE_URL=http://host:port npm run test:e2e` | Skips the build and `webServer`, and targets an already-running server. Use this to test a deployment.                                                                                              |
| `npm run validate:levels`                       | Validates every `level.json` under `src/levels/` with the same validator the game uses at load time.                                                                                                |
| `npm run dev`, then open `/?lab=1`              | Physics lab level with a live debug overlay (Vite dev server only, see [physics.md](physics.md)). `?lab=1&labAuto=0` keeps the title and waits for `window.dispatchEvent(new Event('pebble:lab'))`. |

Node 20 is what was used for every result below (Node 20.20.2, npm 10.8.2, Linux x86_64).

### Vitest configuration

`vitest.config.ts` holds the test settings: `include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts']`,
`environment: 'node'` and `testTimeout: 30000` (Vitest prefers this file over the matching block in
`vite.config.ts`). The simulation modules (`src/physics`, `src/sim`, `src/levels`, `src/config`)
import no Phaser and no DOM, so they run directly.

### Playwright configuration

`playwright.config.ts`: `testDir: 'tests/e2e'`, Chromium only, `workers: 1`, `fullyParallel: false`,
per-test `timeout: 120000`, `expect.timeout: 15000`, viewport 1280×800, `screenshot: 'only-on-failure'`,
and Chromium launched with `--autoplay-policy=no-user-gesture-required` so the Web Audio graph can
start without a click. Screenshots are written to `evidence/` by the `shot()` helper rather than
Playwright's default output folder.

## Unit and integration suite (Vitest)

Last run: **10 files, 111 tests, 111 passed**, 3.69 s wall clock (tests themselves 1.15 s).
`validate:levels` in the same `npm run check` reports 0 errors / 0 warnings for `frostfall-coast`
(83 chains, 21 solids, 367 pebbles, 11 enemies, 21 hazards, 2 checkpoints) and the lab (11 chains,
2 solids, 39 pebbles, 3 enemies).

| File                                   | Tests | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/fixed-step.test.ts`        | 6     | Always steps at 60 Hz regardless of render frame rate; huge frame times clamp to at most 5 steps; negative/NaN frame times are ignored; `reset()` clears partial time; identical state at 30, 60, 144 and 240 Hz for one timed script; replaying a script twice is bit-identical.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `tests/unit/physics-ground.test.ts`    | 21    | Gradual acceleration and run cap; slide rules (no boost from rest, minimum speed, ice cap, dive-to-slide on landing); material friction; braking when opposing travel; gravity projection uphill/downhill; momentum across chain seams; convex ramp launch; half-pipe in and out; variable jump height, coyote time and jump buffer; jump along the surface normal; dive once per airtime and resultant cap; no tunnelling at the safety speed cap; low-ceiling slide gaps; finite values under stress input.                                                                                                                                                                                                                                     |
| `tests/unit/physics-loop.test.ts`      | 5     | Rolling alone cannot complete the loop but sliding can and exits onto the continuation; a coasting player detaches at the top and falls back inside; too slow rolls back to the approach; reverse traversal enters from the right and exits on the approach.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `tests/unit/physics-water.test.ts`     | 9     | Splash entry loses speed and switches to swim mode; no oxygen limit (60 s submerged never harms); 8-direction thrust capped at `SWIM_SPEED`; surface is a hard ceiling; idle buoyancy; breach launch at ≥ `SWIM_LAUNCH_SPEED` near the surface, nothing from depth; sideways exit returns to air physics; overspeed decays smoothly.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `tests/unit/boss.test.ts`              | 9     | Captain Blubber FSM: dormant → entrance → idle inside the arena; sweep → volley → drill cycle exposing the boss once per attack; sweep charges and ends dazed at the far wall; volley lobs five snowballs; drill locks on, lands with two shockwaves and exposes; five hits to defeat; hover clearance while tracking the player; `hitBoss` never damages outside a recover window; rage escalation after 2 and 4 hits taken (shorter tells, tighter recovery, same cycle).                                                                                                                                                                                                                                                                       |
| `tests/unit/enemies.test.ts`           | 10    | Snowhopper/Frostbot patrol, reset to authored state, crouch telegraph and hop arc (scaled by difficulty); Aquabot bounces within range, patrols underwater and ignores a player on dry land, telegraphs and charges the swimmer, is vulnerable while dazed, uses water ids for sight; overlap uses the circle radius and can be stomped from above; land enemies stand on feet, Aquabot is centred.                                                                                                                                                                                                                                                                                                                                               |
| `tests/unit/systems.test.ts`           | 14    | Settings defaults match the design and define both difficulty rule sets; garbage input falls back to defaults; volumes, text scale, touch size and opacity clamp; enums, booleans and bindings coerce to safe values; run saves accept well-formed data and reject wrong versions/anchors/types; pebble id lists are filtered and capped; settings/introSeen/run round-trip; corrupted storage is ignored; older schema versions migrate; storage failures degrade to memory; invalid runs are never persisted; gamepad capture reports the first fresh press, ignores held buttons and stops on cancel.                                                                                                                                          |
| `tests/integration/levels.test.ts`     | 18    | Frostfall Coast validates with zero errors/warnings and is the single shipped level; compiled levels are cached and unknown ids rejected; content gates (≥100 pebbles, exactly 2 checkpoints, 3 enemy types, all hazard families); three named routes plus shared/harbour/chase/arena links; every route reconnects at least twice; three upper-route branch ramps within jump reach; long swim section with unlimited oxygen and hidden pockets; chase corridor feeding the arena; world x to parallax zone palette; validator rejection cases (bad headers, <100 pebbles, checkpoint orders, unknown enemy/hazard types, duplicate ids, bad chain refs, trigger ordering and arena bounds, bad water/icicles, deferred `LevelValidationError`). |
| `tests/integration/world.test.ts`      | 17    | Standard and Easy setup rules; run timer starts on first playable tick and counts 60 Hz sim time; `RouteBot` reaches checkpoint 1 without dying and collects pebbles; checkpoint heals one heart once; damage, 2 s invulnerability, life loss resetting to checkpoint, game over; extra life every 100 pebbles; Easy rollback and unlimited lives; snapshots reflect progress and restore each anchor, ignore unknown pebble ids, cap hearts, return nothing after the run ends; chase avalanche starts behind the anchor at 160 px/s; holding right outruns it and reaches the arena with the boss active; being caught costs a heart and the chase continues.                                                                                   |
| `tests/integration/boss-fight.test.ts` | 2     | `BossBot` beats Captain Blubber in a real `World` loop: Standard ends in `results` with exactly five hits, at most 3 hurts, no deaths and all 5 lives; attack tells follow sweep → volley → drill; Easy wins with unlimited lives and zero deaths.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

### Bots

Two scripted players keep the level and boss honest without rendering anything:

- `RouteBot` (`tests/integration/world.test.ts`) holds right and jumps on a simple heuristic. The
  committed tests assert it reaches checkpoint 1 in 15–30 s of simulated time (x between 7000 and
  7300), collects at least 20 pebbles and never dies on the way, and that a hit taken near x = 6000
  is healed once at the checkpoint. An earlier instrumented run of the same bot (throwaway script,
  not committed) reached checkpoint 1 at ≈21 s (x 7078), checkpoint 2 at ≈32 s (x 10177) and the
  arena trigger at ≈90 s (x 20601) on Standard with 81 pebbles, score 8100, deaths 2; on Easy it
  reached the arena at ≈62 s with no deaths.
- `BossBot` (`tests/integration/boss-fight.test.ts`) reacts to the boss's telegraphs and lands
  hits during recovery. It wins on Standard taking at most 3 hits, and on Easy with no deaths.

The bots prove the level and boss are completable by the simulation; they are not a substitute
for human balance testing (see the limits below).

## Browser tests (Playwright, Chromium)

Last full run against the rebuilt `dist/`: **8 tests, 8 passed (1.2 m)** as reported by Playwright.

| Spec              | Test                                                                                                                   | Time   | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flow.spec.ts`    | boots to the title screen, plays the unskippable first-run intro, then starts gameplay                                 | 22.5 s | Title logo, New Game Standard/Easy buttons and How to Play dialog (opens and closes); title music requested. New Game plays the intro: intro screen and `intro` music, Skip hidden on first view, five dots, caption non-empty; intro lasts 15–30 s (19.2 s measured), `pebble.introSeen` saved, gameplay starts with `frostfall` music, HUD shows 3 hearts, 5 lives, Standard, 0 of 367 pebbles, timer running, boss bar hidden. No console errors.                                                                                                                                                                                               |
| `flow.spec.ts`    | keyboard control, pause, visibility auto-pause, settings persistence and key remapping                                 | 6.5 s  | Arrow keys move Pebble (>80 px, vx > 100) and jump leaves the ground; pause freezes simulation ticks, pauses music and hides touch; hidden tab auto-pauses; Resume continues ticks. Settings toggles high contrast, text scale 1.3 and reduced motion, applied on `#app` and persisted in `pebble.settings` across reload, while `pebble.introSeen` is kept. Remapping Jump shows “Press…”, captures K, stores `KeyK` and K then jumps in game while Space no longer does.                                                                                                                                                                         |
| `flow.spec.ts`    | first visit honours the system reduced-motion preference; a saved choice overrides it                                  | 2.3 s  | With `prefers-reduced-motion: reduce` emulated on a clean profile the app starts with reduced motion and `#set-reducedMotion` checked; a stored `reducedMotion: false` on reload wins and removes the `reduced-motion` class. No console errors.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `flow.spec.ts`    | chase hands over to the boss with shared boss music; defeating it reaches the results screen and a saved run continues | 15.0 s | On Easy, teleporting to the chase corridor starts the chase and switches music to `boss`; holding right outruns the avalanche into the arena where the boss bar shows 5 pips and the same boss track keeps playing (playback position advances rather than restarting). Driving the five hits through the real world hooks reaches results (“Frostfall Coast Cleared!”, boss health 0 / 5, Easy), plays `victory`, clears the saved run. A new Easy run saves a snapshot to `pebble.run`; the title then offers Continue, which restores traversal at the start, 5 hearts, unlimited lives (`-1`) and Easy.                                        |
| `flow.spec.ts`    | game over ends a Standard run and Try Easy Mode restarts with five hearts                                              | 2.4 s  | Draining a Standard run shows the Game Over dialog (with Standard, Try Again, Try Easy Mode, Title), plays `gameover`, sets phase `gameover`, clears `pebble.run`; Try Easy Mode starts a fresh Easy run with 5 hearts, ∞ lives, no deaths, timer under 3 s, and a clean HUD.                                                                                                                                                                                                                                                                                                                                                                      |
| `gamepad.spec.ts` | gamepad drives menus, pauses and resumes, edits settings and remaps its buttons                                        | 10.1 s | A fake standard-mapping pad (injected by overriding `navigator.getGamepads`) moves focus with the D-pad and confirms with A to start Easy (5 hearts). Start opens Pause with ticks frozen and A on Resume continues. Pause → Settings opens settings; D-pad right raises text size by 0.05 and persists it; A toggles Reduced motion; D-pad switches the touch layout select between joystick and d-pad. Gamepad remap: Jump (A) captures Y and stores it, a button held while capture starts is ignored until released, remapping Pause onto Y swaps Jump to Start and stores the swap, Reset restores defaults; B leaves settings and A resumes. |
| `mobile.spec.ts`  | joystick + multi-touch jump, pause tap and D-pad layout                                                                | 7.4 s  | On an emulated landscape touch phone the touch layer is visible with stick, jump and slide; dragging the joystick moves Pebble (>70 px, vx > 80) and moves the knob; a second finger on Jump while steering jumps (`air`, vy < 0, vx > 40, jump active); tapping Pause opens pause and hides the touch layer, Resume hides the dialog and restores touch; switching to the D-pad layout removes the stick, shows right-hand D-pad buttons, and holding right runs; run timer advances; no console errors.                                                                                                                                          |
| `mobile.spec.ts`  | shows the rotate hint in portrait and keeps the layout on screen                                                       | 2.8 s  | On a 390×844 portrait viewport the toast reads “Turn your phone sideways” and every checked UI element stays inside the viewport. No console errors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### Helpers (`tests/e2e/helpers.ts`)

- `watchConsole(page)` returns an array that collects `console.error` and uncaught page errors; every
  test asserts it is empty at the end.
- `seedStorage(page, { introSeen, settings })` writes `localStorage` once before first load (a
  `sessionStorage` flag ensures a later reload sees what the game itself wrote).
- `gotoTitle(page)` navigates to `/` and waits for state `title` plus the visible `#screen-title`.
- `waitForState(page, state)` and `waitForWorld(page)` poll `window.__pebble` (the runtime handle the
  app exposes in `start()`, shape typed as `Pebble`).
- `startNewGame(page, difficulty)` clicks New Game on the title and waits for gameplay.
- `readStored<T>(page, key)` reads and parses a `localStorage` key.
- `shot(page, name)` saves a screenshot to `evidence/<name>.png`.

The tests reach into the world through `window.__pebble.sceneRef.getWorld()` only for setup and
inspection (teleporting to the chase, forcing hits, reading ticks and boss state); input is always
sent through real keyboard, pointer or fake gamepad events so the input layer is exercised too.

### Evidence screenshots

`evidence/` holds 50 PNGs:

- `e2e-01-title` … `e2e-09-gameover` — produced by `flow.spec.ts` on the latest run (title, intro,
  game start, pause, settings, chase, arena, results, game over).
- `e2e-10-mobile-touch`, `e2e-11-mobile-dpad`, `e2e-12-portrait-title`, `e2e-13-portrait-play` — from
  `mobile.spec.ts`.
- `e2e-14-gamepad-pause`, `e2e-15-settings-pad` — from `gamepad.spec.ts`.
- `01-title` … `38-portrait-settings` — earlier manual and scripted browser checks covering intro
  panels, checkpoints, chase, arena, boss hits and defeat, how-to-play, settings at default and
  large text, Easy mode, and mobile landscape/portrait layouts.

## Performance measurement

A temporary headless Chromium script (Playwright, Linux x86_64 cloud container, no GPU) measured
the built game at 1280×800:

| `renderQuality`/auto choice | Renderer  | Idle avg               | Running (holding right) avg |
| --------------------------- | --------- | ---------------------- | --------------------------- |
| auto → low                  | Canvas 2D | 60 fps, 16.67 ms/frame | 60 fps, 16.67 ms/frame      |
| medium                      | WebGL     | 47.1 fps               | 39.9 fps                    |
| high                        | WebGL     | 48.1 fps               | 37.6 fps                    |

JS heap settled around 14 MB and there were 0 console errors. The harness was a throwaway script
and is not committed; the numbers describe software-rendered headless Chromium in a container, not
a real desktop or phone GPU. On real hardware WebGL should be much faster than the Canvas fallback
that the auto setting picks in this environment (low core count / little device memory).

## What is not covered by automated tests

- Browsers other than Chromium: Firefox, WebKit/Safari, and real iOS/Android browsers were not run.
- Physical devices: phones/tablets were emulated with touch emulation and viewports only; no real
  touchscreen, notch, safe-area or orientation-change behaviour was observed.
- Physical gamepads: the gamepad test injects a fake standard-mapping pad; Bluetooth/USB pads,
  non-standard mappings and hot-plug were not tested on hardware.
- Audio: tests assert which track is requested and that sounds exist in the audio manager, but no
  test listens to the output. Mixing levels and musical quality were not auditioned by ear.
- Visual regression: screenshots are evidence, not compared pixel-by-pixel, so rendering drift would
  not fail a test.
- Balance and feel: only scripted bots play through the level. Human playtesting for difficulty,
  camera comfort and control feel is still outstanding.
- Long sessions and memory growth: no soak test beyond the few-minute bot runs.
- Accessibility beyond the tested settings: reduced motion, text scale, high contrast and screen
  shake have settings and class/visual hooks, but the game is canvas-rendered and has no
  screen-reader narration of gameplay.
