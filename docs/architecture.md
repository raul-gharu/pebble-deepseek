# Architecture

Pebble the Penguin is a single-page browser game: **Phaser 4.3.0** (pinned) renders the 424×240 pixel-art world and plays audio; everything that decides what happens — the player physics, the level collision, enemies, hazards, the chase and the boss — is plain TypeScript with no Phaser imports, so it runs identically in the browser and in the Node test runner.

```
DOM / CSS  ←  UIController (HUD, menus, settings, touch, toasts)
                    ↑ snapshots & events          ↓ handlers
Phaser scenes (Boot → Title → Intro → Game)  ←→  GameApp (flow, persistence, quality)
                    ↓ per frame                         ↑
              GameScene ── FixedStepper(60 Hz) ─→ World (pure simulation)
                    ↓ reads                              ├─ physics/ (controller, surfaces, collision, spatialIndex, math)
           TerrainRenderer, Backdrop, sprites          ├─ sim/ (enemies, hazards, boss, fixedStep, types)
                                                       └─ levels/ (loader → BuiltLevel from level.json)
InputManager (keyboard, gamepad, touch)                 systems/ (SaveStore, settings) · audio/ (AudioDirector)
```

## Folder map

| Path                                              | Role                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.html`, `src/main.ts`                       | Static shell (`#app`, canvas container, HUD/screen/touch roots) and entry point. `main.ts` starts `GameApp`, and in dev builds with `?lab=1` also starts the physics lab.                                                                                                                                                                            |
| `src/app.ts`                                      | `GameApp`: the flow controller. Owns state (`boot / title / intro / game / results / gameover`), settings, save store, `InputManager`, `AudioDirector`, `UIController`, the Phaser `Game`, the resolved quality profile and the active run's difficulty/intro flags.                                                                                 |
| `src/config/{game,physics,difficulty,scoring}.ts` | Central constants: view size (424×240), tile size, palette, storage keys, version numbers, physics tuning (see [physics.md](physics.md)), the two difficulty profiles, score values.                                                                                                                                                                 |
| `src/scenes/`                                     | Phaser scenes: `BootScene` (preload + animations), `TitleScene` (animated title backdrop), `IntroScene` (five story panels), `GameScene` (one scene for traversal, chase and boss: it owns the `World`, steps it, draws it, drives the camera, HUD and audio cues). `context.ts` is the tiny registry that lets scenes reach the `GameApp` instance. |
| `src/physics/`                                    | The pure solver: `math.ts` (vectors), `surfaces.ts` (chain compilation: line/arc pieces, sampling, closest point), `collision.ts` (convex solids, chain contact, index queries), `spatialIndex.ts` (uniform grid), `controller.ts` (`stepPlayer`).                                                                                                   |
| `src/sim/`                                        | `world.ts` (`World`: run state, phases, pickups, checkpoints, hurt/death/respawn, snapshot/resume, events), `enemies.ts`, `hazards.ts` (icicles, machinery, collapsing bridges, spikes), `boss.ts` (Captain Blubber FSM + escalation), `fixedStep.ts`, `types.ts`.                                                                                   |
| `src/levels/`                                     | `schema.ts` (types + `MATERIAL_IDS`), `loader.ts` (`validateLevel`, `buildLevel`, `linkChains`), `registry.ts` (`getLevel`, `listLevels`, `zoneAt`), `authoring.ts` (`Pen`, `LevelDraft`), `shapes.ts` (`halfpipeSegments`, `loopSegments`), `frostfall-coast/build.ts` → `level.json`, `lab/lab.ts` → `lab.json`.                                   |
| `src/input/InputManager.ts`                       | Normalised input: keyboard (rebindable), gamepad (deadzone, remappable buttons, capture for remap UI), touch state written by the UI's pointer handlers. Produces `InputFrame`s.                                                                                                                                                                     |
| `src/audio/audio.ts`                              | `AudioDirector`: one music channel, bounded SFX voices with cooldowns, master/music/SFX gains, mute, pause/resume.                                                                                                                                                                                                                                   |
| `src/ui/ui.ts`, `styles.css`                      | `UIController`: builds the HUD, all DOM screens (title, how-to, settings, pause, results, game over, intro captions), touch controls and gamepad menu navigation; applies accessibility settings as CSS variables/classes.                                                                                                                           |
| `src/rendering/`                                  | `assets.ts` (asset manifest, preload, animation creation), `TerrainRenderer.ts` (terrain polygons, materials, water), `Parallax.ts` (zone backdrops), `palette.ts`, `pebbleAnimations.json`.                                                                                                                                                         |
| `src/systems/`                                    | `save.ts` (`SaveStore`, `sanitizeRun`, memory fallback), `settings.ts` (`DEFAULT_SETTINGS`, `sanitizeSettings`).                                                                                                                                                                                                                                     |
| `src/utilities/rng.ts`                            | Small seeded PRNG and string hash for deterministic decoration.                                                                                                                                                                                                                                                                                      |
| `public/assets/`                                  | Generated art, font, music and SFX (see [asset-pipeline.md](asset-pipeline.md), [audio.md](audio.md)).                                                                                                                                                                                                                                               |
| `scripts/`                                        | `build-levels.ts`, `validate-levels.ts`, `generate-assets.py`, `generate-audio.py`.                                                                                                                                                                                                                                                                  |

## Deviations from the suggested layout, and why

- **One `GameScene` instead of `LevelScene` + `BossScene`.** Traversal, the chase and the arena are phases of a single continuous `World` on one map, so the boss music hand-over relies on the same audio director instance without a scene restart; splitting scenes would have meant serialising the world across a scene boundary for no benefit. Pause, results and game over are DOM overlays/screens rather than Phaser scenes because they are ordinary accessible HTML controls (focus order, screen-reader dialog roles, text scaling).
- **Entities live in `src/sim/`** (`EnemyState`, `BossState`, sprites created in `GameScene`) rather than in `src/entities/` classes: simulation state is plain data stepped by pure functions and rendered from snapshots, which keeps it testable in Node.
- **Animation definitions** are split between `public/assets/characters/pebble.json` (frame layout written by the generator) and `src/rendering/pebbleAnimations.json` (playback order and frame rates, read by `assets.ts`).
- **Physics lab** is `src/levels/lab/lab.ts` + `?lab=1` (dev builds only), rendered by the same `GameScene` with a debug overlay, not a separate tool.

## Flow and state (`GameApp`)

`state` moves `boot → title → intro → game → results | gameover`, with `title` reachable from pause/quit and `game` from `newGame` (after the intro on first viewing) or `continueRun`.

| Handler                                                      | Effect                                                                                                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `newGame(difficulty)`                                        | Clears any saved run, stores the chosen difficulty in settings, shows the intro on first viewing (`pebble.introSeen` absent) or starts the run directly. |
| `onIntroFinished`                                            | Sets and persists `introSeen` (first viewing only), stops the intro music and starts the run.                                                            |
| `continueRun`                                                | Loads the validated run snapshot, rebuilds the world and calls `World.resumeFrom(snapshot)`.                                                             |
| `pauseGame` / `resume` / `restart` / `quitToTitle` / `title` | Pause overlay on/off, restart the current difficulty from spawn, clear/persist the run and return to the title.                                          |
| `skipIntro`                                                  | Ignored unless the intro has been seen before (`introSkippable`).                                                                                        |
| `onRunCleared(summary)` / `onRunGameOver(summary)`           | Results / game-over screens; the run is cleared from storage on both.                                                                                    |
| `onSettingsChanged(s)`                                       | Sanitises, saves, applies; a change to `renderQuality` rebuilds the Phaser game (the saved run is kept).                                                 |

Other lifecycle rules: `visibilitychange` pauses the game when the tab is hidden; `window.blur` clears held inputs; `pagehide` persists the current run. `GameScene` saves a snapshot every 2 s during traversal and on checkpoint, chase and arena events; pausing and quitting save immediately.

`window.__pebble` exposes the `GameApp` instance (always, not only in dev) so the Playwright tests can read state and set up scenarios; nothing in the game reads it.

## One simulation tick

1. `GameScene.update(time, delta)` calls `input.poll()` once for the frame's input, then `FixedStepper.advance(delta/1000)`.
2. For each fixed step (0–5): `World.step(input, dt)`:
   - `stepPlayer` moves and collides Pebble (`physics/controller.ts`);
   - pickups (gems, health), checkpoint triggers, hint/finish/arena triggers, water entry/exit;
   - enemies, icicles, machinery, collapsing bridges, spikes;
   - chase phase (camera lock, incoming hazards, arena trigger) or boss update (`updateBoss`), projectiles and shockwaves;
   - damage resolution (`hurt`), death and respawn / game over / results;
   - events are appended to a per-tick list (`SimEvent`).
3. `GameScene` drains events (sounds, particles, banners, screen shake), syncs sprites/camera/HUD from the world, and updates music when the phase changes (`traversal` → level music, `chase`/`boss` → `boss`, `results` → `victory`, `gameover` → `gameover`).

The world is deterministic given the same input sequence and `dt`: `World` uses a seeded RNG for any decoration/random choice, and `FixedStepper` accumulates time so that the same number of 1/60 s steps run at any render rate (unit-tested at 30/60/120 Hz equivalence in `tests/unit/fixed-step.test.ts`).

## Fixed step (`src/sim/fixedStep.ts`)

`FIXED_DT = 1/60`, `MAX_STEPS_PER_FRAME = 5`, `MAX_BACKLOG = 0.25 s`. `advance(frameDt)` clamps the accumulator to the backlog, runs `floor(acc/dt)` steps (at most five) and discards any remaining debt when the cap is hit (so a long stall cannot snowball), and exposes `alpha` for interpolation. `reset()` is called on pause, resume and scene changes so a paused tab does not accumulate time.

## Rendering and camera

- Phaser canvas is 424×240 (`Scale.FIT`, centred, `pixelArt`, `roundPixels`, `antialias: false`), scaled by CSS to the window with nearest-neighbour sampling. Renderer: `Phaser.CANVAS` at Low quality, `Phaser.AUTO` at Medium/High.
- `TerrainRenderer` draws each compiled chain as a coloured polygon (by material) with a snow/ice cap, and solid boxes as blocks; static terrain and decor are drawn once into Graphics layers. Water is drawn into a second Graphics layer each frame (animated surface), under the entities.
- `Backdrop` stacks the three parallax layers for the current zone (`coast`, `cavern`, `sunset`), fading between them with `zoneAt(level, x)`.
- `GameScene.updateCamera` follows Pebble with horizontal look-ahead based on velocity and clamps to the world bounds; during the chase it frames the advancing ice wall and Pebble together, and in the arena it zooms in and centres on the arena floor. Screen shake is a camera effect gated by both the `screenShake` and `reducedMotion` settings.
- Sprites are pooled: enemies/boss/gems/health are created once and repositioned, 26 recycled images carry the snowfall, bursts reuse a small pool. Off-screen gems/enemies are hidden, not destroyed. (See [testing.md](testing.md) for measured frame times.)

## Input (`src/input/InputManager.ts`)

- **Keyboard**: `keydown`/`keyup` on `window` filtered to the seven bindings (`left, right, up, down, jump, slide, pause`); default arrows / Space / Left Shift / Esc. During a remap capture (`captureNextKey`) the next key code is delivered to the settings UI; conflicting bindings swap.
- **Gamepad**: read through `navigator.getGamepads()` each `poll()`. Left stick with deadzone 0.42 or D-pad moves; jump = `padBindings.jump` (default A/0); slide = `padBindings.slide` (default X/2, and B/1 and RT/7 still work while slide keeps its default); pause = `padBindings.pause` (default Start/9). Bindings are authoritative — a remapped action answers only to its button. `captureNextPad` samples the pad on a 16 ms timer while a settings remap is listening, ignoring buttons held when the capture starts. The `gamepadconnected` / `gamepaddisconnected` events update `gamepadConnected` and `gamepadId`; because held state is polled rather than latched, a disconnect simply reads as no buttons pressed (the pause edge is reset).
- **Touch**: the UI owns the DOM buttons (joystick or D-pad, jump, slide) with Pointer Events, pointer IDs, capture and `touch-action: none`; it writes into `InputManager` via `setTouchState` / `clearTouch`. Up/down and diagonals are available in both layouts, and a second finger can hold jump/slide while steering.
- **Menus by gamepad**: `UIController.pollPadNav` (50 ms timer, menus only) maps D-pad/left-stick flicks to focus movement, A to activate buttons and checkboxes, B to the screen's Back button, and left/right to sliders and selects. It is suspended while a remap capture is active.
- Opposing inputs cancel; held keys are cleared on window blur, pause, touch cancel and scene change. `lastDevice` records the most recent device for prompts.

## UI and accessibility (`src/ui/ui.ts`, `styles.css`)

All menus are DOM overlays inside `#screen-root` with `role="dialog"` and `aria-label`; the HUD lives in `#hud` and is updated by diffing a small snapshot (`hudState()` from `GameScene`), minimising DOM writes. Settings are applied as CSS custom properties (`--text-scale`, `--touch-scale`, `--touch-opacity`) and classes on `#app` (`hc` high contrast, `reduced-motion`). On a first visit (no saved settings) the system `prefers-reduced-motion` preference becomes the initial default for reduced motion; once the player saves a choice, that stored value always wins. The touch layer (`#touch`) switches between a joystick and a D-pad, a right-handed or `right-hand` (left-handed swap) layout, and is shown when the device is touch-capable or "Always show" is on.

## Audio (`src/audio/audio.ts`)

One `AudioDirector` lives for the app's lifetime and is shared by every scene: `playMusic(id)` is a no-op if that track is already playing (this is what keeps the boss theme continuous from the chase into the arena), `stopMusic`, `pauseMusic`, `resumeMusic`, `playSfx(key, opts)` with a per-key cooldown map and a pool of at most `MAX_SFX_VOICES = 5` simultaneous sounds, and `tune()` applying master × music/SFX volumes and mute. Details in [audio.md](audio.md).

## Persistence (`src/systems/`)

Three versioned `localStorage` keys, all prefixed `pebble.`: `pebble.settings` (v1), `pebble.introSeen` (`{version:1, seen:true}`) and `pebble.run` (v1, at most one unfinished run). Every load passes through `sanitizeSettings` / `sanitizeRun`, which drop unknown fields, clamp numbers, reject wrong versions and invalid anchors. When storage throws (private browsing, quota) the store degrades to an in-memory implementation. Runs store the difficulty, level id, content version, anchor (`spawn | cp1 | cp2 | chase | arena`), hearts, lives, score, collected pebble IDs, collected health IDs and elapsed time — never raw positions — so restoring cannot place Pebble inside geometry and re-entering a checkpoint cannot re-award pickups.

## Levels (`src/levels/`)

`level.json` is the editable source of truth; `loader.ts` validates it (`validateLevel` returns errors and warnings, used by both `npm run validate:levels` and the runtime registry) and compiles it into a `BuiltLevel` (chains compiled to line/arc pieces with wrapped arc-length parameter `s`, linked `next`/`prev` junctions, compiled solids, a uniform-grid `GeometryIndex`, spatial copies of enemies/hazards). `registry.ts` caches one `BuiltLevel` per id; the lab level is registered but only listed when `includeDev` is true. Adding or editing a level is described in [level-authoring.md](level-authoring.md).

## Error handling and limits

- No backend, no network calls at runtime, no telemetry, no service worker/PWA, no API keys. Everything is served from the static `dist/` build; asset URLs are resolved relative to `document.baseURI` so the build works under a subpath ([deployment.md](deployment.md)).
- Resource lifecycle: Phaser scenes stop the previous scene on each transition; `AudioDirector` and `UIController` are singletons by design; the only timer (gamepad menu polling) is harmless when idle and disabled without `navigator.getGamepads`.
- Known architectural limits: renderer rebuild on quality change restarts from the title (the run is kept); the settings panel is a single scrollable column on narrow screens; a run snapshot stores an anchor rather than an arbitrary mid-air position, so a mid-air save resumes from the last checkpoint/anchor.
