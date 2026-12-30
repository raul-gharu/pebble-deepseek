# Pebble the Penguin — Frostfall Coast

An original 2D momentum platformer for the browser. **Play it now at [raul-gharu.github.io/pebble-deepseek](https://raul-gharu.github.io/pebble-deepseek/)** (hosted on GitHub Pages; the repository is public). Play Pebble, an athletic penguin in a red scarf, across one complete level — **Frostfall Coast** — with three connected routes (Frostfall Express, Glacier Heights, Sapphire Depths), a harbour chase, and a five-hit boss fight against Captain Blubber. Built with Phaser 4 for rendering, scenes, input and audio integration; the player physics and curved-terrain solver are written independently in TypeScript.

Everything you see and hear is original and generated from code in this repository: pixel art (`scripts/generate-assets.py`), music and sound effects (`scripts/generate-audio.py`), the level (`src/levels/frostfall-coast/build.ts` → `level.json`), dialogue and UI. No third-party art, audio, fonts or level data are used.

- Game design baseline: [GAME_DESIGN.md](GAME_DESIGN.md) (supplied specification)
- Implementation assignment: [MASTER_PROMPT.md](MASTER_PROMPT.md) (supplied)

## Quick start

Requirements: **Node.js 20 LTS or newer** and npm (tested with Node 20.20.2, npm 10.8.2). Python 3 is only needed to regenerate art and audio (tested with Python 3.14.8, Pillow 13.0.0, numpy 2.5.5).

```bash
npm ci                 # install locked dependencies
npm run dev            # dev server at http://localhost:5173 (physics lab: /?lab=1)
npm run build          # typecheck + production build into dist/
npm run preview        # serve dist/ at http://localhost:4173
npm run check          # typecheck + lint + unit/integration tests + level validation
npm run test:e2e       # Playwright browser tests (builds dist/ and serves it on :4173)
```

The production build in `dist/` is a self-contained static site. Serve it over HTTP(S) — do not open `dist/index.html` from the file system. Pushing to `main` runs `.github/workflows/deploy.yml`, which runs `npm ci`, `npm run check` and `npm run build` on Node 20 and publishes `dist/` to GitHub Pages. See [docs/deployment.md](docs/deployment.md) for hosting details.

## How to play

| Action       | Keyboard (default, rebindable)        | Gamepad                                                                                               | Touch                   |
| ------------ | ------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------- |
| Move / steer | Arrow keys                            | Left stick or D-pad                                                                                   | Joystick or D-pad       |
| Jump / leap  | Space                                 | South face button (A / Cross)                                                                         | JUMP button             |
| Slide / dive | Left Shift                            | X / Square (B / Circle and right trigger also work until Slide is remapped)                           | SLIDE button            |
| Pause        | Esc                                   | Start / Options (rebindable)                                                                          | Pause button in the HUD |
| Menus        | Arrows / Tab, Enter / Space, Esc back | D-pad or left-stick flick to move focus, A confirm, B back, left/right adjusts sliders and drop-downs | Tap                     |

- **Slide** is hold-to-slide while moving: it has no charge-up and no stationary boost. On ice you keep speed; on snow you slow down. An optional _Toggle-to-slide assist_ setting is available for players who cannot hold a button.
- **Dive**: press slide while airborne (once per jump, and only on a fresh press — if you were already holding slide when you jumped, release and press again). A dive adds a diagonal impulse and lands straight into a slide when you keep holding slide.
- **Swim**: inside water, push in any of 8 directions. There is no oxygen limit. Jump near the surface to breach and launch out.
- **Enemies** are defeated by landing on them from above, or hitting them while sliding or diving fast enough. Side contact hurts. There is no attack button.
- **Jump-variety**: releasing jump early cuts the jump shorter; a short press just before landing is buffered, and a short press just after running off a ledge (coyote time) still jumps.

Every keyboard action can be rebound in **Settings → Controls** (so WASD is a few clicks away), and the three gamepad buttons (jump, slide/dive, pause) can be reassigned by clicking the pad button and pressing a button on the controller; a conflict swaps the two bindings. **Reset defaults** restores every setting, bindings included. On touch devices the controls appear automatically; desktop players can force them on with _Touch controls → Always show_.

## The level

Frostfall Coast is one continuous map (about 21,800 px wide), not three separate levels:

1. **Snowy Arrival** — safe snow, first pebble-gems, slide tutorial, and a creek you can leap over or dive into for the lower route.
2. **Frozen Hills** — ice descent, a full 360° loop, a gentle half-pipe, then a double pool crossing onto the first convergence deck. Roll into the loop with enough speed and you go all the way round; too slow and you detach, slide back down and try again — nothing teleports or rails you.
3. **Crystal Caverns** — crystals, icicles, enemies and a collapsing-ice bridge, ending at **Checkpoint 1** (x ≈ 7,100) where all three routes meet again.
4. **Glacial Ridge** — a second speed section with another 360° loop, half-pipe, kicker and pool gap, ice runs, crushers, a high pocket ledge and **Checkpoint 2** (x ≈ 10,200), the second convergence.
5. **Harbour Approach** — warm sunset palette, crushers, icicles, a horizontal piston, and the last ramps up to Glacier Heights / exits from Sapphire Depths.
6. **Harbour Chase** — from the finish sign (x ≈ 18,650), run right while Captain Blubber's ice-drilling hovercraft throws crushers and snowballs in your path; the camera keeps Pebble in view and the arena triggers automatically.
7. **Breakwater Arena** — the five-hit boss fight (x 20,630–21,250).

| Routes                   | Character                                                                     | Reconnects                          |
| ------------------------ | ----------------------------------------------------------------------------- | ----------------------------------- |
| Frostfall Express (main) | Fast rolling line: ice, half-pipe, loop, machinery and curved jumps           | Checkpoint 1, Checkpoint 2          |
| Glacier Heights (upper)  | Higher, tighter crystal ledges reached by ramps; drops back down if you miss  | Checkpoint 1, Checkpoint 2          |
| Sapphire Depths (lower)  | Substantive swim sections through submerged ruins and pools with launch exits | Checkpoint 1, Checkpoint 2, harbour |

Route switches: a ramp up to Glacier Heights on the first snow bank and again before the ridge, and a dive/leap down into Sapphire Depths at the creek, from the caverns and from the ridge floor; the lower route surfaces back onto the main line at two bays and a pool exit. Three hidden pockets hold extra pebble-gems: a crystal alcove above the caverns, a chamber reached by swimming under a hanging rock wall in the first lake, and an ice ledge above the ridge floor. Four health pickups sit in the alcove, the lake pocket, the ridge ledge and the harbour.

**Level statistics** (from `npm run validate:levels`): 83 surface chains (including 2 full loops and 2 half-pipes), 21 solid blocks, 367 pebble-gems, 4 health pickups, 11 enemies (3 Frostbots, 4 Snowhoppers, 4 Aqua Bots), 21 fixed hazards (11 vertical crushers and 1 horizontal piston, 6 icicles, 3 spike beds) plus one collapsing-ice bridge, 10 water volumes, 16 signposts, 19 hint/trigger zones, 197 decor anchors and 2 checkpoints.

### Enemies and hazards

- **Frostbot** — squat snow-plough automaton that patrols a ledge and turns at its ends. Stomp, slide or dive into it.
- **Snowhopper** — spring-legged hopping machine: it crouches and flashes its spring for about half a second before a high hop. Safe while grounded between hops.
- **Aqua Bot** — finned underwater patroller that charges when Pebble swims into its lane, then rests. Safe to bump while it is recovering.
- **Icicles** hang from ceilings, shiver and drip as a tell, then drop and shatter; they grow back.
- **Spikes** are distinct red-white crystal beds on the floor.
- **Machinery** — vertical crushers on the ridge, harbour and chase corridor, plus one horizontal piston on the harbour. Each one pauses at the top before slamming down, and its solid body can be stood on (or blocks you).
- **Collapsing ice** on the cavern bridge cracks and drops a moment after you touch it, then re-freezes.

### Chase and boss

- Entering the finish trigger (x ≈ 18,650) starts the **Harbour Chase**: the clock keeps running, the shared boss track takes over from the level music, and a wall of churned snow advances behind Pebble. Running right always outpaces it; there is no timer and no need to catch the hovercraft. Touching machinery or snowballs hurts (one heart, 2 s invulnerability).
- At the arena trigger (x ≈ 20,600) the same music continues without restarting. Captain Blubber hovers over the Breakwater Arena and cycles through three telegraphed attacks:
  - **Sweep** — he winds up and charges across the arena at hover height; jump over him.
  - **Snowball volley** — five arcing snowballs with gaps; sidestep the marked landing zones.
  - **Drill landing** — he marks a spot, slams down and sends ground shockwaves both ways; hop them and punish.
- After every attack he is **exposed** (sweat drops, weak point visible, different pose and sound). One hit per exposure window — slide, dive or bounce into him from below or the side. Five hits defeat him in both modes; hits outside a window bounce off with no damage ("clank"). After two and four hits he escalates modestly: tells, attack speeds and recovery windows tighten by up to 16% (constants in `BOSS_RAGE`, `src/sim/boss.ts`). On the fifth hit the threats vanish immediately and he spins out; results follow after a short breakdown animation.

## Rules: Standard and Easy

| Rule                          | Standard                                                                        | Easy                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Hearts (max and start)        | 3                                                                               | 5                                                                                        |
| Lives                         | 5 (shown as a number)                                                           | Unlimited (shown as ∞)                                                                   |
| One hit costs                 | 1 heart, then 2 s invulnerability                                               | Same                                                                                     |
| Checkpoints                   | First touch refills hearts once per attempt; no respawn                         | Refill and respawn anchor                                                                |
| Death (0 hearts / fatal fall) | Lose a life, full level reset (score, gems, timer, world, 100-pebble counter)   | Roll back to the last checkpoint, including score and collected IDs                      |
| Game over                     | When the last life is lost → Try Again (new 5-life run) / Try Easy Mode / Title | None from lives                                                                          |
| Extra life                    | Each 100 pebble-gems collected in the current attempt (100, 200, 300…)          | Not used                                                                                 |
| Enemies and boss              | Standard speeds and tells                                                       | 1.35× longer tells, 0.8× enemy speed, 0.78× projectile speed, 1.3× boss exposure windows |

Physics is identical in both modes. Scoring: pebble-gem 100, enemy 200, boss 1000 points (`src/config/scoring.ts`). The timer starts on the first playable tick and includes the chase and fight, but not the intro, pause or death lock. Checkpoints never award points.

## Saving

Three versioned `localStorage` keys, validated on every read; corrupt or incompatible data is discarded without crashing:

| Key                | Contents                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `pebble.settings`  | Volumes, mute, text size, contrast, reduced motion, screen shake, quality, touch options, key bindings                    |
| `pebble.introSeen` | `{ version: 1, seen: true }` — set when the opening finishes or is skipped on a later viewing                             |
| `pebble.run`       | One unfinished run: level/content version, difficulty, safe anchor, hearts, lives, score, collected IDs, timer, `savedAt` |

- The opening story plays in full (~19 s) the first time and cannot be skipped with keys or the skip button; after that it is skippable with Esc/Enter or the Skip button on the intro screen. _New Game_ only plays it again if the flag is absent.
- An unfinished run is written every 2 s of active play, and on checkpoint, chase entry, arena entry, pause, quitting to the title and page hide.
- Resume is deliberately conservative: a saved run restores at a safe anchor — `spawn`, `cp1`, `cp2`, the chase entry or the arena entry — never mid-loop, mid-projectile or mid-death. At the arena, boss health is not persisted: the fight restarts from the entrance state while hearts, lives, score and collected IDs are kept. This makes it impossible to farm a boss reward.
- Starting a new game from the title asks before discarding a valid run. Finishing (results) or a game over clears the run; settings and `introSeen` are kept.
- Losing a life immediately replaces the saved run with the reset state, so a reload can never resurrect a pre-death snapshot.
- If storage is unavailable, the game shows a non-blocking warning and plays without saving.
- No accounts, analytics, telemetry or network requests. Saves are local to the browser and origin.

## Accessibility

In Settings: high-contrast UI, text size (0.85×–1.6×), reduced motion (also the initial default when the system asks for reduced motion), screen-shake toggle, independent master / music / SFX volume and mute, render quality (Auto, Low, Medium, High), keyboard and gamepad remapping with a reset, toggle-to-slide assist, and touch options — joystick or D-pad, left-handed swap, button size, opacity, and always-show on desktop.

Other accessibility features: Standard / Easy modes, generous tells, readable visual equivalents for every audio cue, gate-free chase, no rapid button mashing, focus-visible outlines and logical tab order in every menu, screen-reader dialog roles and names, automatic pause on tab hide/blur, and the screen-shake setting stored separately so reduced motion never changes physics. Holding the slide key never needs repeated presses.

## Testing

| Command                   | What it does                                                                                                                                                               | Last result (this workspace)                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `npm run typecheck`       | `tsc --noEmit` over source, scripts, tests (strict, no unused locals)                                                                                                      | passed, 0 errors                                                 |
| `npm run lint`            | ESLint 10 flat config                                                                                                                                                      | passed, 0 problems                                               |
| `npm run test`            | Vitest: 10 files — unit physics, boss FSM and escalation, enemies, systems (settings, saves, gamepad capture); integration levels, world, boss fight                       | 111 / 111 tests passed                                           |
| `npm run validate:levels` | Schema, references, connectivity, spawn safety for both level JSON files                                                                                                   | OK for frostfall-coast and lab, 0 errors / 0 warnings            |
| `npm run build`           | Typecheck + Vite production bundle                                                                                                                                         | passed; JS 1.73 MB (gzip 468 kB), CSS 11.9 kB, assets ≈ 23 MB    |
| `npm run test:e2e`        | Playwright Chromium: 5 desktop flow tests (incl. reduced-motion default), 1 gamepad test (fake standard-mapping pad) and 2 mobile touch tests against the production build | 8 / 8 passed, ≈ 1.2 min (see [docs/testing.md](docs/testing.md)) |
| `npm run format`          | Prettier write                                                                                                                                                             | applied repo-wide; `--check` clean                               |

The physics lab is a dev-server extra (`npm run dev`, then open `/?lab=1`); it is not part of the production build.

See [docs/testing.md](docs/testing.md) for what each test covers, the environment, measured performance and what was **not** verified (Firefox, Safari, real phones, physical gamepads, audio by ear).

Screenshots from earlier browser checks and the current Playwright specs are in [evidence/](evidence/) — title, intro, gameplay, checkpoints, chase, arena, boss hits, defeat, results, pause, settings, game over, mobile landscape/portrait and the `e2e-*` set.

## Project structure

```text
src/
  main.ts, app.ts          bootstrap, GameApp (scene flow, persistence, pause, settings)
  config/                  physics.ts, game.ts, scoring.ts, difficulty.ts (all tuning in one place)
  physics/                 math.ts, surfaces.ts, collision.ts, controller.ts, spatialIndex.ts (no Phaser)
  sim/                     world.ts (run rules, phases, saves), boss.ts, enemies.ts, hazards.ts, fixedStep.ts
  scenes/                  BootScene, TitleScene, IntroScene, GameScene (Phaser rendering + input adapters)
  rendering/               TerrainRenderer, Parallax, palette, assets manifest, pebbleAnimations.json
  audio/                   AudioDirector (one music channel, bounded SFX, volumes)
  input/                   InputManager (keyboard, gamepad, bindings, blur/disconnect handling)
  systems/                 settings.ts (sanitise + apply), save.ts (versioned localStorage)
  ui/                      ui.ts (DOM menus, HUD, touch controls), styles.css
  levels/                  schema.ts, loader.ts, registry.ts, authoring.ts, shapes.ts,
                           frostfall-coast/{build.ts, level.json}, lab/{lab.ts, lab.json}
scripts/                   generate-assets.py, generate-audio.py, build-levels.ts, validate-levels.ts
tests/                     unit/, integration/, e2e/, fixtures/
docs/                      architecture, physics, level-authoring, asset-pipeline, audio, testing, deployment
public/assets/             generated PNG/WAV assets loaded by the game (see docs/asset-pipeline.md)
evidence/                  screenshots from browser checks
```

## Regenerating content

```bash
npm run assets:generate   # python3 scripts/generate-assets.py  (Pillow + numpy → public/assets/**.png)
npm run audio:generate    # python3 scripts/generate-audio.py    (numpy → public/assets/{music,sounds}/*.wav)
npm run levels:build      # tsx scripts/build-levels.ts         (build.ts → level.json)
npm run validate:levels   # tsx scripts/validate-levels.ts
```

Both generators are deterministic: the same sources produce the same pixels and samples. Replacing an asset never requires touching gameplay code — see [docs/asset-pipeline.md](docs/asset-pipeline.md) and [docs/audio.md](docs/audio.md).

## Documentation

- [docs/architecture.md](docs/architecture.md) — modules, data flow, scene/state flow, render quality, dev hooks
- [docs/physics.md](docs/physics.md) — units, conventions, solver, controller, constants and tuning
- [docs/level-authoring.md](docs/level-authoring.md) — JSON schema, authoring DSL, validation, adding a level
- [docs/asset-pipeline.md](docs/asset-pipeline.md) — art generator, sheets and animation metadata, replacement guide
- [docs/audio.md](docs/audio.md) — music composition, SFX, mixing, replacement guide
- [docs/testing.md](docs/testing.md) — test inventory, commands, results, measured performance, gaps
- [docs/deployment.md](docs/deployment.md) — static build, subpath hosting, private-hosting options
- [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md) — milestones, decisions, verification evidence, known issues
- [ASSET_LICENSES.md](ASSET_LICENSES.md) — provenance and terms for every asset family

## Known limitations

- **Browser coverage**: automated browser tests ran on Chromium only (desktop 1280×800 and emulated touch phones). Firefox, desktop Safari, iOS Safari and Android Chrome were not available in this environment and are untested. The game uses only standard APIs (Canvas/WebGL via Phaser 4, Web Audio, Pointer Events, `localStorage`), but real-device behaviour is unverified.
- **Devices**: no physical phone or physical gamepad was available. Touch was verified through Chromium's CDP touch events in a phone-sized viewport (`hasTouch`, `isMobile`); the gamepad path is covered by unit tests of the mapping/deadzone logic, not by hardware.
- **Performance** was measured only in a headless container without a GPU (see [docs/testing.md](docs/testing.md)); it is not a statement about real hardware.
- **Audio**: music and effects are synthesised in Python; they are structured, arranged compositions with real form and harmony, but they are not studio recordings — expect a chiptune/FM-style character rather than live instruments. Audio was reviewed by waveform/level analysis and the in-game logic, not by ear in this environment.
- **Art**: all pixel art is authored procedurally in `scripts/generate-assets.py` at the design palette and sprite dimensions; it is cohesive and original, but simpler than hand-animated studio art (frame counts are lower than the design's nominal targets, in-between poses are reused).
- **Balance**: tuning was validated with scripted bots and browser runs, not with a wide group of human players.
- **Title**: "Pebble the Penguin" is a working title the user selected; a similarly named animated property exists. Check trademark/title conflicts before public distribution (see [ASSET_LICENSES.md](ASSET_LICENSES.md)).

## Licence and provenance

Game code, level data, art, audio and text in this repository were created for this project. Engine: Phaser 4.3.0 (MIT). Full provenance is in [ASSET_LICENSES.md](ASSET_LICENSES.md). Nothing has been published or deployed.
