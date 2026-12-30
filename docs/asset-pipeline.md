# Asset Pipeline

Every visual and audible asset in Pebble the Penguin is generated from code in this repository. There are no downloaded images, fonts, recordings or third-party loops, and no binary asset was edited by hand. `ASSET_LICENSES.md` lists every file with the generator function that produces it.

Two scripts own the whole pipeline:

| Script                       | Command                   | Needs                   | Writes                                                        |
| ---------------------------- | ------------------------- | ----------------------- | ------------------------------------------------------------- |
| `scripts/generate-assets.py` | `npm run assets:generate` | Python 3, Pillow, numpy | `public/assets/**` art, `src/rendering/pebbleAnimations.json` |
| `scripts/generate-audio.py`  | `npm run audio:generate`  | Python 3, numpy         | `public/assets/music/*.wav`, `public/assets/sounds/*.wav`     |

Tested with Python 3.14.8, Pillow 13.0.0 and numpy 2.5.5. Both scripts are deterministic: they use fixed `random.Random(...)` / `np.random.default_rng(...)` seeds, so re-running them reproduces the committed files. Running them rewrites the output in place; review the diff before committing.

## Art (`scripts/generate-assets.py`)

The script draws each image with Pillow primitives and numpy pixel operations on an RGBA canvas using the shared palette at the top of the file (kept in sync with `src/config/game.ts` and `src/rendering/palette.ts`). It has no other inputs. Seeds: `random.Random(20261229)` for the main sprite and prop sheets, `random.Random(77)` and `random.Random(5)` for two secondary sheets.

### Output layout (`public/assets/`)

| Folder          | Files                                                                                | Format / frames                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `characters/`   | `pebble.png`, `pebble.json`                                                          | 384×768 sheet: 8 columns × 16 rows of 48×48 frames (one row per animation). `pebble.json` is the frame/row metadata.                      |
| `enemies/`      | `frostbot.png` (128×32), `snowhopper.png` (128×32), `aquabot.png` (160×32)           | Horizontal strips: 4 frames of 32×32 for frostbot and snowhopper, 4 frames of 40×32 for aquabot (patrol ×2, tell, dazed).                 |
| `bosses/`       | `captain-blubber.png`                                                                | 480×72 strip: five 96×72 frames (idle, tell, recover, hurt, defeat).                                                                      |
| `items/`        | `gems.png` (64×32), `health.png` (32×16), `fx.png` (64×16)                           | `gems`: 16×16 frames in 4 columns × 2 rows (four tints × two shine frames); `health`: two 16×16 frames; `fx`: four 16×16 particle frames. |
| `environments/` | `props.png`                                                                          | 256×96 sheet: 8 columns × 2 rows of 32×48 cells, 16 props in the order of `PROP_NAMES` in `src/rendering/assets.ts`.                      |
| `backgrounds/`  | `coast_sky/far/mid`, `cavern_sky/far/mid`, `sunset_sky/mid`, `title_sky`, `title_fg` | 424×240 layer images (one screen each; parallax layers scroll at different factors).                                                      |
| `ui/`           | `hearts.png` (36×12), `icons.png` (160×16), `logo.png` (320×96)                      | Three 12×12 heart frames (full, empty, half), ten 16×16 HUD icons, title logo.                                                            |
| `fonts/`        | `pixel5x7.png`                                                                       | 96×48 sheet of 6×8 glyph cells (16 columns), covering ASCII 32–126, drawn by the in-game pixel font renderer.                             |
| `intro/`        | `intro_1.png` … `intro_5.png`                                                        | 424×240 story panels shown one per caption during the intro.                                                                              |

Pebble's animation rows, in order: `idle`, `idle_impatient`, `walk`, `run`, `sprint`, `slide`, `skid`, `jump`, `fall`, `land`, `dive`, `swim`, `swim_fast`, `hurt`, `victory`, `defeat`. The generator writes both `public/assets/characters/pebble.json` and `src/rendering/pebbleAnimations.json` with the shape `{frameW: 48, frameH: 48, animations: {name: {row, frames}}}` (frame counts per row; the first rows are `idle` 4, `idle_impatient` 6, `walk` 8, `run` 8). `PEBBLE_ANIMS` in `src/rendering/assets.ts` reads the TypeScript copy, and `PEBBLE_ANIM_DEFS` adds frame rates and repeat flags used by `createAnims()`.

### Runtime manifest (`src/rendering/assets.ts`)

This module is the single link between files on disk and Phaser cache keys:

- `BASE` resolves `./assets/` against `document.baseURI`, so the build works from any host path or sub-path without rebuilding.
- `SHEETS` maps cache key → `{file, frameWidth, frameHeight}` for the eleven spritesheets; `IMAGES` maps cache key → file for the logo, background layers and intro panels.
- `PROP_NAMES`/`PROP_INDEX` define the prop atlas order (`snow_tuft`, `spire`, `colony`, `crystal_cluster`, `crystal_flower`, `crate`, `lamp`, `banner`, `ruin_pillar`, `frozen_fall`, `arch`, `ruin_arch`, `crane`, `beacon`, `signpost`, `penguin_flag`); level `decor` entries refer to these names.
- `MUSIC_TRACKS` and `SFX_KEYS` list audio ids and files (see [docs/audio.md](audio.md)).
- `preloadAll(scene)` queues every sheet, image and sound; `BootScene` calls it in `preload()` and `createAnims(scene)` in `create()`.

Rendering code lives in `src/rendering/`: `TerrainRenderer.ts` draws chains (fill band thickness from `ChainArt.thickness`, material palette, snow caps, ice highlights, decor stamps), water and solids; `Parallax.ts` draws the sky/far/mid layers for the coast, cavern and sunset palettes with the factors configured per level zone; `palette.ts` holds the colours shared with the generator.

### Adding or changing art

1. Edit the drawing function in `scripts/generate-assets.py` (or add one following the existing pattern) and register it in the script's `main()`.
2. Run `npm run assets:generate`. Check the affected PNGs (and `git diff --stat`) — the rest of the output should be byte-identical if the seeds were not disturbed.
3. If you added a sheet, image, prop or animation row, update `SHEETS` / `IMAGES` / `PROP_NAMES` / `PEBBLE_ANIM_DEFS` in `src/rendering/assets.ts`, and the animation creation in `createAnims()` where applicable. Frame sizes in the manifest must match the generator: the generator lays out frames left to right in fixed cells, and Phaser's `spritesheet` loader slices by `frameWidth`/`frameHeight`.
4. Update `ASSET_LICENSES.md` with the new file and function name.
5. Run `npm run check` and `npm run test:e2e`; the E2E specs capture fresh screenshots into `evidence/`.

### Replacing art with hand-made files

You can substitute files produced elsewhere as long as the manifest contract holds: same cache key list, same frame dimensions and order, RGBA PNG with transparent background, and sprite art kept inside its frame cell. Update `ASSET_LICENSES.md` (and your own licence records) for anything you replace — the generator is the provenance record for the current files, not a licence for replacements.

## Screenshots and evidence

`evidence/` holds PNG captures taken from the real build by Playwright during development and E2E runs (title, intro panels, gameplay zones, checkpoints, chase, arena, pause, settings, boss phases, results, game over, mobile layouts, gamepad pause and pad remapping). The E2E `shot()` helper in `tests/e2e/helpers.ts` writes to `evidence/`, so running the suite refreshes the `e2e-*.png` files. Screenshots are documentation evidence, not runtime assets: nothing in `public/` or `src/` references `evidence/`.

## Fonts, audio and licensing

- The pixel font is a bitmap sheet drawn by the generator and rendered by the game's own text routine; the DOM menus use a CSS system font stack (`'Trebuchet MS', 'Segoe UI', Verdana, system-ui, sans-serif`), so no webfont is bundled.
- Audio has its own pipeline document: [docs/audio.md](audio.md).
- Licensing status: see `ASSET_LICENSES.md`. The repository contains no third-party art or audio, and no licence file has been chosen for the generated assets themselves; this is an open decision for the project owner, not something the generator can grant.
