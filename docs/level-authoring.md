# Level Authoring

A level is a single JSON document (`src/levels/*/level.json`) in the schema defined by `src/levels/schema.ts` and checked by `validateLevel()` in `src/levels/loader.ts`. The game never reads TypeScript geometry at runtime: it loads the JSON, validates it, compiles chains and solids once and caches the result (`src/levels/registry.ts`).

Frostfall Coast and the physics lab are both produced by TypeScript builders so the geometry is readable and repeatable:

```
src/levels/frostfall-coast/build.ts  --(npm run levels:build)-->  src/levels/frostfall-coast/level.json
src/levels/lab/lab.ts                --(npm run levels:build)-->  src/levels/lab/lab.json
```

The emitted JSON can also be hand-edited; re-run `npm run validate:levels` (and `npm run test`) afterwards. If you hand-edit a JSON file, do not re-run `levels:build` unless you want the builder to overwrite it.

## Coordinates and drawing model

- World units are pixels; `x` grows right, `y` grows **down**. The camera view is 424×240 and the tile grid is 16 px.
- A **chain** is drawn with a turtle cursor: a start point, an optional starting heading (radians, 0 = +x), then a list of segments:
  - `{"line": [x, y]}` — straight line to an absolute world point;
  - `{"arc": {"r": radius, "sweep": radians}}` — circular arc of radius `r` turning by `sweep` (positive turns clockwise on screen, toward +y first); the arc starts tangent to the current heading;
  - There are only these two segment shapes in the JSON; the builders' `flatTo(x)` and `lineLen(n)` are shorthands that emit ordinary `line` segments.
- The surface's outward normal `N` is 90° anticlockwise from the direction of travel (`(T.y, -T.x)`). The player rides the `+N` side; a chain drawn left to right is ground with its playable side above. Inside a loop (`sweep` −2π) `N` points to the centre.
- Chains do not need to be flat at their ends. The solver only rides them; if a chain ends without a linked successor the player simply detaches, and it is the next chain's geometry that catches them.

## The JSON document

| Field            | Required | Notes                                                                                                |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `schemaVersion`  | yes      | Must be `1`.                                                                                         |
| `id`             | yes      | Lowercase kebab-case, unique per level (`frostfall-coast`, `lab`).                                   |
| `title`          | yes      | Display title (title screen, results).                                                               |
| `music`          | yes      | One of the ids in `MUSIC_TRACKS` (`title`, `frostfall`, `boss`, `intro`, `victory`, `gameover`).     |
| `contentVersion` | yes      | Free string recorded in run snapshots (informational; saves are not invalidated automatically).      |
| `bounds`         | yes      | `minX, minY, maxX, maxY` and `deathY` (must be below `maxY`; falling past it is a death).            |
| `spawn`          | yes      | `{x, y, facing?, v?}`. A ground anchor is resolved near the point (`findSpawnAnchor`).               |
| `chains`         | yes      | Non-empty array of surfaces (see below).                                                             |
| `solids`         | yes      | Convex polygons `{id, points:[[x,y],…], material?, tags?}` (at least 3 points).                      |
| `water`          | yes      | Rectangles `{id, x, y, w, h}`; `x,y` is the top-left, the top edge is the surface.                   |
| `gems`           | yes      | Pebbles `{id, x, y, tint?}`. **At least 100** are required.                                          |
| `health`         | yes      | Heart pickups `{id, x, y}`.                                                                          |
| `checkpoints`    | yes      | Exactly two, `{id, x, y, order}` with orders 1 and 2, in route order.                                |
| `hazards`        | yes      | `spikes`, `icicle` or `machinery` entries (see below).                                               |
| `enemies`        | yes      | `{id, type: 'snowhopper'                                                                             | 'aquabot' | 'frostbot', x, y, …}`. |
| `collapsibles`   | no       | `{id, chain, delay, respawn}` — a chain that cracks and drops `delay` s after being stepped on.      |
| `platforms`      | no       | `{id, chain, solid?, axis, range, period, phase}` moving platforms (not used in the shipped level).  |
| `triggers`       | yes      | Exactly one `finish` and one `arena` trigger, finish first; any number of `hint` triggers with text. |
| `signs`          | no       | `{id, x, y, text}` in-world signposts.                                                               |
| `decor`          | no       | `{id, kind, x, y, scale?, flip?, layer?}` background/foreground props from the prop atlas.           |
| `routes`         | no       | `{id, label, colour}` route legend used by the validator, the debug map and the README.              |
| `zones`          | no       | `{x, label}` zone boundaries along `x` for the HUD and parallax switching.                           |
| `arena`          | yes      | `{x0, x1, floorY, chaseStartX, arenaTriggerX, chaseTopY}` for the chase hand-off and boss arena.     |
| `parallax`       | no       | `{palette: 'coast'                                                                                   | 'cavern'  | 'harbour'              | 'lab', …}` background layers and palette blending. |
| `notes`          | no       | Free text for authors.                                                                               |

### Chain fields

| Field           | Notes                                                                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | Unique within the level.                                                                                                                                       |
| `material`      | `snow`, `ice`, `rock`, `crystal` or `metal` (traction, fill colour and particle colour).                                                                       |
| `route`         | Route id; must match an entry in `routes` (Frostfall Coast uses `main`, `upper`, `lower`, `shared`, `harbour`, `chase`, `arena`).                              |
| `start`         | `[x, y]` starting point.                                                                                                                                       |
| `heading`       | Optional initial travel direction as a vector `[dx, dy]` (default `[1, 0]`); needed when the first segment is an arc.                                          |
| `segments`      | Non-empty list of `{line:[x,y]}` or `{arc:{r,sweep}}` segments.                                                                                                |
| `closed`        | `true` for loops: `s` wraps at the ends.                                                                                                                       |
| `next` / `prev` | Explicit junction lists of chain ids. Omit to let `linkChains` auto-link by geometry.                                                                          |
| `art`           | Optional rendering overrides: `fill` (palette key for the band under the surface), `thickness` (px of that band), `decor` (decor key stamped along the chain). |
| `section`       | Optional section number used by the builders to group chains.                                                                                                  |
| `tags`          | Optional free-form tags.                                                                                                                                       |

### Solids

Solids are convex polygons (`points` in order). They block the player from every side in air and on the ground: in the air the circle is pushed out along the nearest edge normal; on a chain a solid blocks motion entirely (`bump`). Use them for walls, blocks and the hanging rock that hides the lake pocket; use thick chains for anything the player should be able to ride. Overlapping or concave polygons fail compilation.

### Hazards

| Type        | Fields                                                                                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spikes`    | `x, y, w, h` — static damaging rectangle (drawn as a spike bed).                                                                                                |
| `icicle`    | `x, y`, `drop` (px fallen), `telegraph` (s), `exposed` (s it stays on the ground), `regrow` (s), `triggerRange` (px) — drops when the player passes underneath. |
| `machinery` | `x, y, w, h`, `axis: 'x'                                                                                                                                        | 'y'`, `range`(px travel),`period`(s),`phase` (0–1) — crushers and pistons moving sinusoidally. |

All hazards respect the difficulty scaling in `src/config/scoring.ts` (telegraph length and hazard exposure on Easy) and share the hit handling (one heart, 2 s invulnerability).

### Enemies, triggers and the arena

- Enemies: `frostbot` patrols along `range` at `speed` on its ledge; `snowhopper` hops along `range` with `hopHeight`/`hopPeriod`; `aquabot` patrols underwater along `range` (`axis: 'x'|'y'`), charges a swimmer in the same water volume and is vulnerable while dazed. All three can be stomped from above or hit while sliding/diving.
- Triggers: `finish` (x where the chase begins; the avalanche appears just behind the player), `arena` (x where the boss entrance triggers), `hint` (`x`, optional `y/w/h`, `text` shown as a HUD hint).
- `arena` block: `x0`/`x1` bound the boss arena, `floorY` is its floor line, `chaseStartX` should equal the finish trigger's `x` (a warning is raised otherwise), `arenaTriggerX` is where the arena locks, `chaseTopY` is the top of the chase corridor the avalanche pushes toward.

### Routes

Routes are the backbone of the design. Frostfall Coast has seven route ids in `routes`: `main` (Frostfall Express), `upper` (Glacier Heights), `lower` (Sapphire Depths), `shared` (Convergence), `harbour` (Harbour Approach), `chase` (Harbour Chase) and `arena` (Breakwater Arena). The three player-facing routes are `main`, `upper` and `lower`; each must reconnect with another route **at least twice** and must link by surface chains into the shared route. `validateLevel` warns if either fails.

## Validation rules (`validateLevel`)

Errors (fatal — `validateLevel` reports them, `buildLevel` throws `LevelValidationError`, `npm run validate:levels` exits 1):

- header and bounds sanity; spawn coordinates; `music` must be a known track id;
- chains: ids present and unique, known material, route present in `routes`, non-empty `segs`, compilable geometry, `next`/`prev` references exist and are not self-references;
- solids: ids, at least three finite points, convex and non-degenerate;
- water: unique ids, finite positive rectangles;
- entities: ids present and unique across gems/health/checkpoints/hazards/enemies/signs/decor; finite coordinates; at least **100 pebbles**; exactly **2 checkpoints** with orders 1 and 2 in route order; hazards have valid type-specific fields; known enemy types;
- collapsibles/platforms must reference existing chains (and solids); positive delays/respawns;
- triggers: one finish and one arena (finish first), hints have text; arena block present, finite, `x0 < x1`.

Warnings (informational, printed by the validator):

- `arena.chaseStartX` differs from the finish trigger's `x`;
- a player route has no surface-chain link into the shared route;
- a player route appears to reconnect with another route fewer than twice.

Runtime loading (`buildLevel` in `src/levels/loader.ts`) validates, compiles chains (`compileChain`), links junctions (`linkChains`; explicit `next`/`prev` first, then geometric auto-link: endpoints within 0.75 px with tangent dot ≥ 0.3, and `prev` derived from `next` for chains that did not declare it), compiles solids, builds the spatial index (`SpatialIndex`) and resolves spawn and checkpoint ground anchors. `getLevel(id)` caches the built level; `listLevels()` returns `frostfall-coast` only, and `listLevels(true)` adds the dev-only `lab`.

## Authoring with TypeScript (`src/levels/authoring.ts`)

The builders use three small helpers:

- **`Pen`** — a turtle. `new Pen(x, y, angle?)`, then chainable drawing methods `lineTo(x, y)`, `lineLen(len)`, `flatTo(x)`, `arc(r, sweep)`, `arcToHeading(r, targetAngle)`, `arcToDeg(r, degrees)`, plus `place(x, y, angle?)` and `clone()`. Drawing methods return the segment they produced, so `draw: (p) => [p.flatTo(400), p.arc(40, -Math.PI * 2), p.flatTo(900)]` reads as the shape it makes. `heading()` returns the current direction as a rounded `[cos, sin]` vector.
- **`LevelDraft`** — accumulates a level. `draft.chain(pen, id, spec, draw)` snapshots the pen, runs `draw`, and stores a `ChainDef`; `draft.poly(id, points, material?, tags?)` adds a solid; the other collections (`gems`, `enemies`, …) are plain properties on the draft. The `ChainSpec` carries `material` and `route` (required), plus optional `section`, `art`, `tags`, `closed`, `next`, `prev`, `heading` and `start` overrides.
- **Sampling helpers** — for placing pickups and hazards on a surface: `draft.compiled()` returns the compiled chains, then `draft.at(chainId, s, lift?)`, `draft.atFrac(chainId, frac, lift?)`, `draft.atX(chainId, x, lift?)` and `draft.near(chainId, x, y, lift?)` return `{x, y, tx, ty, nx, ny}` lifted `lift` px off the surface along the normal. Place pebbles, signs and enemies with these rather than by hand so they sit on the surface you just drew.
- **`replay(pen, segs)`** appends pre-built segments (for example from the shape helpers).
- **`round2(v)` / `round3(v)`** keep emitted JSON tidy.

Shape helpers in `src/levels/shapes.ts`:

- `loopSegments({cx, cy, r})` — a full closed loop entered at its lowest point heading +x: one `arc` of radius `r` with sweep −2π. Put it in a `closed: true` chain whose start point is `(cx, cy + r)`; the approach chain's `next` points at the loop and the loop's `next` at the exit chain (Frostfall Coast: `m_loop` and `m_loop2`).
- `halfpipeSegments(opts?)` — a half-pipe as a list of segments drawn from the left deck: convex lip fillets, straight bank, concave bowl arc, opposite bank, lip, right deck (`HalfpipeOptions`: `lipRadius`, `bowlRadius`, `bankLength`, `bankAngle`, defaults tuned to 20° banks, about 403 px wide and 57 px deep).

`buildFrostfallCoast()` in `src/levels/frostfall-coast/build.ts` is long but linear: constants and helpers at the top, then the main line in zones, the upper ledges, the lower swim lakes, the shared decks and the harbour/chase/arena. Read it alongside the level's `routes` and `zones` arrays.

## Adding a new level

1. Create `src/levels/<id>/build.ts` exporting `buildX(): LevelJson`, starting from `new LevelDraft({id, title, music: 'frostfall', …})`. Set `schemaVersion: LEVEL_SCHEMA_VERSION` (from `../schema`).
2. Require a `routes` array covering every `route` value you use, `zones` markers, a `parallax` palette, and the `arena` block (all levels currently need one; the arena and chase are meaningful even for a short test level).
3. Lay out chains with pens, starting from `spawn`, and place pickups with the sampling helpers so the pebble count is at least 100 and exactly two checkpoints exist in order.
4. Register it: add the import and an `ITEMS` entry in `src/levels/registry.ts` (`devOnly: true` for experiments, `false` to ship it), and add the builder to `scripts/build-levels.ts` so `npm run levels:build` emits the JSON.
5. Add the JSON path to `scripts/validate-levels.ts` and run `npm run levels:build && npm run validate:levels` until there are no errors and no warnings.
6. Add tests. `tests/integration/levels.test.ts` asserts Frostfall Coast-specific facts (counts, routes, gates); new levels need their own structural tests and, ideally, a bot traversal like `RouteBot` in `tests/integration/world.test.ts`. `tests/unit/world.test.ts`-style checks belong in `tests/integration/`.
7. Remember the single-level assumptions elsewhere: `GameApp.startGame()` in `src/app.ts` always switches to the `Game` scene with `{ levelId: LEVEL_FROSTFALL, difficulty, snapshot }`, `README.md` and `GAME_DESIGN.md` describe that level, and the results screen text is written for it.

## Debugging a layout

- `npm run dev` then open `http://localhost:5173/?lab=1` for the physics lab (half-pipe, loop, water, enemies; overlay described in [docs/physics.md](physics.md)). The lab is gated on `import.meta.env.DEV` and is not part of the production build's level list.
- For a new level during development, register it as `devOnly` and start it the way `startLab()` does (`switchScene('Game', { levelId: '<id>', difficulty, snapshot: null })`, see `src/app.ts`), or temporarily change the `levelId` passed in `startGame()`.
- `window.__pebble` exposes the running `GameApp` in all builds (state, world, player position, renderer and quality settings) — the E2E tests read it and it is handy in the console.
- `tests/integration/world.test.ts`'s `RouteBot` holds right and jumps at gaps; exporting a variant of it for a new level is the quickest way to find impossible jumps or missing junctions.
