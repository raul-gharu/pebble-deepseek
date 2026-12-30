# Physics and Player Controller

Pebble's movement is a purpose-built, deterministic solver in `src/physics/` (no Phaser, no DOM, no rigid-body library). It models terrain as **chains** (curved 1-D surfaces with materials) and **solids** (convex blocks), and the player as a small circle that either rides a chain, flies, or swims. All numbers below live in `src/config/physics.ts` unless stated otherwise.

## Conventions

- Screen coordinates: `x` points right, `y` points down. Gravity is `(0, +GRAVITY)`.
- Every chain has an arc-length parameter `s` in pixels that wraps on closed chains (loops). A sample at `s` gives a point, unit tangent `T = (tx, ty)` (in the direction of increasing `s`), outward normal `N = (ty, -tx)` and signed normal curvature `kappaN`.
- The outward normal is 90° counter-clockwise from the tangent on screen. On ordinary right-hand ground (travelling in +`s` to the right) `N` points up (negative `y`). Inside a loop, `N` points toward the loop centre, so at the top of the loop `N.y = +1` and gravity points along `-N`.
- `kappaN` is signed so that `v² · kappaN` is the acceleration needed along `+N` to follow the path: positive where the surface curves toward the playable side (bowls, valleys, the inside of a loop), negative on convex features (hill crests, ramps, the outside of the half-pipe lip).
- `sweep` in an arc segment is the signed angle in radians; a positive sweep turns clockwise on screen (toward `+y` first). Loops are authored as `{"arc": {"r": 40, "sweep": -2π}}`.
- `v` is the signed tangential speed along a chain (px/s); on ground the world velocity is `v · T`.
- The player is a circle of radius `PLAYER_RADIUS = 10` px in every state; the sprite is drawn around the collider centre so the art sits on the surface.

## Constants

| Group     | Constant                              | Value          | Meaning                                                                                              |
| --------- | ------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------- |
| Time      | `FIXED_DT`                            | 1/60 s         | Simulation step                                                                                      |
|           | `MAX_STEPS_PER_FRAME`                 | 5              | Cap per rendered frame                                                                               |
|           | `MAX_BACKLOG`                         | 0.25 s         | Accumulator clamp                                                                                    |
| Player    | `PLAYER_RADIUS`                       | 10 px          | Collision circle against solids and chains                                                           |
| Gravity   | `GRAVITY`                             | 1100 px/s²     | World gravity in air; projected along the tangent on ground (`SLOPE_GRAVITY_SCALE = 1.0`)            |
| Speeds    | `RUN_MAX_SPEED`                       | 360 px/s       | Input-driven run cap (ground input never pushes past this)                                           |
|           | `SLIDE_MAX_SPEED`                     | 640 px/s       | Speed cap while sliding                                                                              |
|           | `ROLL_MAX_SPEED`                      | 420 px/s       | Speed cap when not sliding                                                                           |
|           | `DIVE_RESULTANT_CAP`                  | 600 px/s       | Floor for the post-dive speed cap                                                                    |
|           | `SAFETY_MAX_SPEED`                    | 900 px/s       | Hard safety clamp on total speed                                                                     |
|           | `MAX_FALL_SPEED`                      | 900 px/s       | Terminal fall speed                                                                                  |
| Ground    | `GROUND_ACCEL`                        | 480 px/s²      | Input acceleration                                                                                   |
|           | `GROUND_BRAKING`                      | 850 px/s²      | Braking when input opposes motion                                                                    |
|           | `SLIDE_MIN_SPEED`                     | 80 px/s        | Below this, holding slide does not (re)start a slide                                                 |
| Air       | `AIR_ACCEL`                           | 260 px/s²      | Air control                                                                                          |
|           | `JUMP_IMPULSE`                        | 390 px/s       | Jump velocity along `N`                                                                              |
|           | `JUMP_CUT_SPEED`                      | 150 px/s       | Upward speed ceiling when jump is released early                                                     |
|           | `JUMP_BUFFER_TIME`                    | 0.12 s         | Jump pressed shortly before landing still jumps                                                      |
|           | `COYOTE_TIME`                         | 0.10 s         | Jump shortly after leaving ground still jumps                                                        |
| Dive      | `DIVE_IMPULSE_X` / `DIVE_IMPULSE_Y`   | 150 / 300 px/s | Dive impulse (forward along facing, downward)                                                        |
| Curves    | `ADHESION_TOLERANCE`                  | 60 px/s²       | How far the required “pull” may go negative before detaching                                         |
|           | `JUNCTION_MIN_DOT`                    | 0.5            | Minimum tangent alignment to switch chains at a junction                                             |
|           | `LAND_MIN_UP_NORMAL`                  | 0.25           | Landing needs a surface whose normal has at least this upward component                              |
|           | `MIN_LAND_IMPACT`                     | 24 px/s        | Impact speed below which a landing on a crest that is curving away is not accepted                   |
| Water     | `SWIM_SPEED`                          | 300 px/s       | Soft swim cap                                                                                        |
|           | `SWIM_ACCEL`                          | 600 px/s²      | 8-directional swim acceleration                                                                      |
|           | `SWIM_ENTRY_RETENTION`                | 0.55           | Fraction of entry speed kept on entering water                                                       |
|           | `SWIM_EXIT_RETENTION`                 | 0.9            | Fraction of swim velocity kept on a surface launch                                                   |
|           | `SWIM_DRAG_MOVING` / `SWIM_DRAG_IDLE` | 1.1 / 3.0 1/s  | Exponential drag while pushing / idle                                                                |
|           | `SWIM_LAUNCH_SPEED`                   | 400 px/s       | Breach launch speed when jumping at the surface                                                      |
|           | `SWIM_LAUNCH_DEPTH`                   | 44 px          | Depth below the surface from which a breach still works                                              |
|           | `WATER_HYSTERESIS`                    | 6 px           | Margin around a water volume's surface                                                               |
|           | `WATER_REENTRY_COOLDOWN`              | 0.28 s         | Time after leaving water before it can be re-entered                                                 |
| Collision | `MAX_SUBSTEP_DISTANCE`                | 3 px           | Air movement is substepped so no substep moves more than this                                        |
|           | `MAX_COLLISION_ITERATIONS`            | 6              | Reserved (declared in config; the current controller runs four chain-contact iterations per substep) |
|           | `CONTACT_SKIN`                        | 0.75 px        | Narrow-phase skin/epsilon for chain contact                                                          |
| Damage    | `HIT_INVULNERABILITY`                 | 2.0 s          | Invulnerability after a hit (simulation time)                                                        |

Materials give different rolling/sliding traction (`MATERIAL_TRACTION`, px/s² of deceleration): snow 170 / 95, ice 55 / 20, rock 300 / 160, crystal 120 / 60, metal 40 / 15 (unknown materials fall back to snow). Ice preserves speed, snow scrubs it, rock stops a slide quickly.

## Surfaces: chains

A chain (`ChainDef` in `src/levels/schema.ts`, compiled by `compileChain` in `src/physics/surfaces.ts`) is an ordered list of segments — straight lines `{line:[x,y]}` and arcs `{arc:{r,sweep}}` — with a start point, material, optional `closed` flag, optional links to `next`/`prev` chain ids and optional `art` overrides (fill thickness, style, edge decoration). Compilation produces `LinePiece`/`ArcPiece` entries with cumulative arc lengths; `sampleChain(chain, s)` interpolates position, tangent, normal and normal curvature `kappaN`, and `closestOnChain` finds the nearest point for contact tests.

There is no separate "pipe" shape: thick terrain edges, ramps and loop tracks are all chains, and the same chain is both the surface you ride (from the `+N` side) and the obstacle you bump into from the other side. Convex blocks are the separate `solids` list.

Junctions (`linkChains` in `src/levels/loader.ts`, called from `buildLevel`) connect a chain's end to its `next` chains and its start to its `prev` chains. When the player's `s` runs past the end of an open chain the controller calls `transitionForward`, which picks the linked chain whose tangent is best aligned (`dot ≥ JUNCTION_MIN_DOT = 0.5`); a linked chain with no aligned candidate means detach. Backward motion uses `transitionBackward`. Closed chains (`closed: true`, e.g. the loops `m_loop` and `m_loop2`) wrap `s` with `posMod`.

A loop is a closed circle chain (radius 40 px, sweep −2π) whose start and end coincide, so `s` wraps seamlessly. Where a loop passes over the approach line, the two surfaces share coordinates but are different chains; contact is resolved by chain index and arc-length continuity, not by "nearest point wins".

## Ground solver (as implemented in `stepGround`)

On ground the state is `(chain, s, v)` plus action flags. Each fixed step, in order:

1. **Collapsed chain** — if the chain is a collapsing bridge that has given way (`geo.disabled`), the player drops into `air` with the tangential velocity and a `detach` event.
2. **Slide state** — `clearance = hasStandingClearance(...)` probes for headroom (`p.lowCeiling = !clearance`). Holding slide starts a slide when `|v| ≥ SLIDE_MIN_SPEED` (80) or keeps an existing one; releasing slide with clearance stands up; under a low ceiling the player is forced low and stays sliding even without input; speeds under 2 px/s with clearance stand up. Starting a slide emits `slideStart`. With the optional Toggle slide assist the input layer latches the slide press until it is tapped again, so the solver itself only ever sees held state. The collider radius is identical in all states — clearance is a property of the level, not a second hitbox.
3. **Jump** — a buffered jump (`jumpBufferTimer > 0`, set by a fresh press and lasting `JUMP_BUFFER_TIME`) is consumed here: the player leaves the surface along `N` with `JUMP_IMPULSE` plus the tangential velocity (`doGroundJump`, `jump` event) and the rest of the ground step is skipped. Coyote time is refreshed here (`COYOTE_TIME`) so a press just after running off an edge still jumps; the variable-height cut and the coyote jump itself live in `stepAir`.
4. **Input forces in the tangent frame** — with input (`|ix| > 0.01`; analog input scales acceleration by `|ix|`), `facing` updates. If `v` points against the input the player brakes at `GROUND_BRAKING` (850) and, when braking from more than 200 px/s, emits `skid`; braking stops cleanly at zero and acceleration resumes from rest. Otherwise, while `|v| < RUN_MAX_SPEED` (360) the player accelerates at `GROUND_ACCEL` (480) and, when a step would cross the run cap from below, `v` is clamped exactly to `dir · RUN_MAX_SPEED`. At or above the run cap in the travel direction, input no longer accelerates; instead traction (`frictionToward`) decays earned overspeed gradually, never below the run cap. With no input, traction decays speed toward zero.
5. **Slope gravity** — `v += GRAVITY · T.y · SLOPE_GRAVITY_SCALE · dt` (downhill accelerates, uphill decelerates).
6. **State speed cap** — `|v|` is capped at `SLIDE_MAX_SPEED` (640) while sliding or `ROLL_MAX_SPEED` (420) otherwise, so gravity-earned overspeed is bounded by state rather than by input.
7. **Drift stop** — with no input, `|v| < 3` stops to exactly zero instead of creeping.
8. **Adhesion** — the track can push, not pull. The normal force balance along `+N` is `nf = v² · kappaN − GRAVITY · N.y`: `nf` is the push the track must supply (stored on the player as `adhesion` for the lab display). If `nf < −ADHESION_TOLERANCE` (−60 px/s²), maintaining contact would need a pull beyond the tolerance, so the player detaches: `move = 'air'`, velocity `v · T`, `detach` event. On ordinary ground `kappaN = 0` and `N.y ≈ −1`, so `nf ≈ g` is always positive. Inside a valley or loop (`kappaN > 0`) the track must also supply the centripetal term `v²·kappaN`: at the top of a loop `N.y = +1`, so staying on needs `v²/R ≥ g − tolerance` (for radius 40 about `sqrt(1100 × 40) ≈ 210 px/s`), which is why a slow attempt falls off and a fast one goes round. On a convex crest (`kappaN < 0`, `N.y < 0`) `nf = g − v²·|kappaN|` can drop below the tolerance at speed, and the player launches into the air.
9. **Integrate** `s += v · dt`, then resolve chain ends: past the end, `transitionForward` moves to the linked chain with `s` carried over and speed scaled by the alignment `tr.dot`, a closed chain wraps, and an open end without a usable link detaches (`leaveGroundAt`); the negative end mirrors this with `transitionBackward`. Finally `s` is clamped (open) or wrapped (closed) to the new chain's length.
10. **Solid blocking** — the new position is tested against nearby solids (`penetratesSolid`, radius `PLAYER_RADIUS − 1.2`). If it would overlap one, the move is cancelled: the player returns to the old chain and `s` with `v = vx = vy = 0` and a `bump` event fires. Solids therefore act as hard walls on the ground (no sliding along them while grounded); a block sitting on a chain is simply a chain obstacle you land on from above.
11. **Write back** — `x, y` are placed at `sample + N · PLAYER_RADIUS`; `vx, vy = T · v` (after the junction factor); `angle = atan2(T.y, T.x)` (used for rendering and by the debug overlay).

Reversing on slopes, skids, stopping and riding back down a failed loop all come out of this single tangent-frame path; there is no loop-specific code.

## Air and dive

In `air` the player has plain `(x, y, vx, vy)`:

- **Coyote jump** — at the top of `stepAir`, a buffered press while `coyoteTimer > 0` and not already jumped fires from the last ground tangent and normal (`lastGroundTx/Ty/Nx/Ny`), exactly as if the player had jumped a tick earlier.
- **Variable jump height** — after a jump (`jumpCutArmed`), releasing jump while still rising clamps `vy` to `−JUMP_CUT_SPEED`; the arm clears once falling.
- **Air control** — horizontal input accelerates `vx` toward `±RUN_MAX_SPEED` at `AIR_ACCEL`, but only while moving slower than the run cap in that direction: overspeed is never eroded in the air. Facing follows the input unless diving.
- **Gravity** — `vy += GRAVITY · dt`, clamped at `MAX_FALL_SPEED`; the total speed is hard-clamped at `SAFETY_MAX_SPEED`.
- **Dive**: on a fresh slide press while airborne (`airTime > 0.001`), with `diveAvailable` and not already diving, the controller adds `DIVE_IMPULSE_X` in the facing direction and `DIVE_IMPULSE_Y` downward; the resulting speed is capped at `max(DIVE_RESULTANT_CAP, speed before the dive)` so a slow dive is not slowed down and a fast one is not reduced. It emits `dive`, sets `diveAvailable = false` (one dive per airborne period) and `diving = true`. Holding slide through the landing slides on the next ground step if there is clearance. `diveAvailable` is set by jumps, detaches, water entry/exit and landing; a fresh press is required (holding the button from before take-off does nothing).
- **Substepped collision** (`moveAirborne`): the step is split into at most 32 sub-steps of at most `MAX_SUBSTEP_DISTANCE` (3 px) each. In every sub-step:
  - up to four iterations of `findChainContact` against nearby chains using `CONTACT_SKIN` (0.75 px). A contact is a **landing** only when the player is moving into the surface (`vn < 0`), the surface normal points up enough (`−N.y ≥ LAND_MIN_UP_NORMAL = 0.25`) and the contact is genuine (`isGenuineLanding`): with `D'' = GRAVITY·N.y − kappaN·vt²`, a positive value means the surface is curving away from the flight path, so landing is accepted only for real impacts (`−vn ≥ MIN_LAND_IMPACT = 24`); this prevents land/detach chatter on convex crests. A landing snaps to the surface (`landOnChain`), keeps only the tangential velocity `vt` with `s` clamped/wrapped to the chain, emits `land`, and clears `diving`/`diveAvailable`.
  - any other chain contact (wall, ceiling, underside) pushes the circle out along the normal and cancels the inward velocity component; inward speeds above 260 px/s emit `bump`.
  - solids are resolved with `circleVsSolid` push-outs (depth along the normal) and the same inward-velocity cancellation.
  - movement is therefore tunnel-free up to the safety speed cap against the stated thicknesses; `physics-ground.test.ts` includes a thin-wall tunnelling test.
- **Entering water**: if the circle's centre is inside a water volume and `waterCooldown` has elapsed, the player enters `swim` with velocity scaled by `SWIM_ENTRY_RETENTION` and a `splash` event.

## Swimming

`stepSwim` treats water as a forgiving 8-directional space:

- Input `(ix, iy)`, normalised to length 1 when diagonal, accelerates the velocity directly at `SWIM_ACCEL` (600 px/s²). There is **no oxygen limit** and no drowning state.
- Velocity decays exponentially every step (`exp(−k·dt)` with `SWIM_DRAG_MOVING = 1.1` while pushing, `SWIM_DRAG_IDLE = 3.0` otherwise), and with no input a gentle buoyancy of 24 px/s² nudges the player upward.
- Speed above `SWIM_SPEED` (300) — e.g. from a fast entry — decays at 520 px/s² but never below `SWIM_SPEED`; input-driven speed is thus capped softly.
- **Breach launch**: pressing jump while the centre is within `SWIM_LAUNCH_DEPTH` (44 px) of the volume's top sets `vy = min(vy · SWIM_EXIT_RETENTION, −SWIM_LAUNCH_SPEED)` (straight up at 400 px/s, or faster if already rising), scales `vx` by `SWIM_EXIT_RETENTION`, leaves to `air` with `WATER_REENTRY_COOLDOWN` and emits `exitWater` and `jump`. A press deeper than that does nothing. This is how the bays on Sapphire Depths throw Pebble back up onto the main line.
- Underwater collisions use the same `moveAirborne` sub-stepping in swimming mode: every chain and solid (ruins, lake bed, walls) pushes the circle out and cancels inward velocity, but nothing lands while swimming; the surface itself is a ceiling at `vol.y + 2` that only a breach launch can cross.
- Leaving the volume: when the centre exits the box (with `WATER_HYSTERESIS` of tolerance at the surface), `exitWater` keeps 100% of velocity if above the surface line, otherwise 70%, and sets `waterCooldown`; the next air step lands on the lake bed or lets the player fall. `WATER_REENTRY_COOLDOWN` (0.28 s) stops immediate re-entry so the player can clear the surface.
- Entering water (from ground or air, centre inside a volume, cooldown elapsed) keeps `SWIM_ENTRY_RETENTION` (0.55) of the velocity and emits `splash`.

## Fixed timestep

`FixedStepper` (`src/sim/fixedStep.ts`) accumulates rendered frame time and converts it into whole `FIXED_DT` steps. Frame time is clamped to `MAX_BACKLOG` (0.25 s) before stepping, at most `MAX_STEPS_PER_FRAME` (5) steps run per frame, and if the cap was hit with more than one step of time still queued the accumulator is zeroed so a stalled tab can never spiral. `alpha` exposes the remaining fraction for interpolation. `tests/unit/fixed-step.test.ts` checks that 30, 60, 144 and 240 Hz frame patterns produce bit-identical state to a straight 60 Hz script, that huge frames are clamped to 5 steps, that negative/NaN frame times are ignored and that `reset()` clears partial time.

`GameScene` polls input once per rendered frame and feeds the same `InputFrame` to every fixed step in that frame; `InputManager` edge flags (jump/slide pressed) are consumed by the first step.

## Determinism and testing

The controller is a pure function `stepPlayer(p, input, world, dt, events)` that mutates only `p` and appends to `events`; it allocates nothing per step. Unit tests build small chain/solid/water fixtures (`tests/fixtures/geo.ts`) and check:

- `physics-ground.test.ts` (21 tests): gradual acceleration and run cap, no stationary slide boost, slide minimum speed, slide raising the gravity-driven cap on ice, material friction (snow vs ice), high-speed skid and reversal, slope gravity both ways, momentum across chain seams, a convex ramp launch without a speed reset, the half-pipe (rolls in, sweeps the bowl, climbs out sliding), variable jump height, jump along the normal preserving tangential speed, coyote time inside and outside its window, jump buffering, dive once per airborne period, dive cap floor, dive-to-slide landing, no tunnelling at the safety speed cap, low ceilings forcing the slide pose, and finiteness under long-frame stress input.
- `physics-water.test.ts` (9 tests): splashing in from a fall, no oxygen limit (60 s submerged), 8-direction swim cap, hard surface ceiling without flicker, idle buoyancy, breach launch, no launch from depth, sideways exit, overspeed decaying smoothly.
- `physics-loop.test.ts` (5 tests): rolling cap alone cannot complete the loop but sliding can; a fast sliding player completes a genuine 360° loop and exits onto the continuation; a coasting player detaches at the top and falls back inside; a too-slow player rolls back and exits backwards onto the approach; reverse traversal arrives from the right and exits on the approach.
- `enemies.test.ts`, `boss.test.ts`, `world.test.ts` and `boss-fight.test.ts` exercise the higher-level rules on top (enemy behaviour, boss phases and escalation, damage, checkpoints, extra lives, route-bot traversal and the full boss fight).

## Physics lab and debug display

Run `npm run dev` and open `http://localhost:5173/?lab=1` (development builds only; `src/main.ts` gates it on `import.meta.env.DEV`; `?lab=1&labAuto=0` keeps the title first and waits for the `pebble:lab` event). The lab level (`src/levels/lab/lab.ts`) contains a half-pipe at x = 900, a 40 px-radius loop at x = 2360, slopes, ice, water and a few enemies. It is played with the ordinary `GameScene`, input and physics; only the level differs.

In the lab an always-on overlay (top-left) shows: frame rate, position `x y`, `vx vy`, total speed and tangential `v`; movement mode, the supporting chain id (surface id), arc-length `s` and material; the tangent `T` and outward normal `N` derived from the surface angle; the required normal force `adhesion` with the detach limit (and `DETACH` when it is below it); slide/dive/water state. `R` respawns at the spawn point. The lab is not in the production level list (`listLevels()` without `includeDev`).

## Tuning guide

Change values in `src/config/physics.ts` and run `npm run test`. The tests that encode the feel contract are: run cap and overspeed retention, loop completion at speed and detachment when slow, water launch height, and the world tests that walk the full level with the route bot. Typical adjustments:

- Loop failures at the top: raise entry speed (longer run-up or `SLIDE_MAX_SPEED`), lower `ADHESION_TOLERANCE`, or increase the loop radius in `loopSegments` / the level builder.
- Slides too slippery/too grippy: change `MATERIAL_TRACTION` per material, `SLIDE_MAX_SPEED`, `SLIDE_MIN_SPEED`.
- Jumps feel floaty: `JUMP_IMPULSE`, `GRAVITY`, `JUMP_CUT_SPEED`.
- Swim feels sticky: `SWIM_ACCEL`, `SWIM_DRAG_*`, `SWIM_SPEED`.
- A bay cannot be exited: `SWIM_LAUNCH_SPEED`, `SWIM_LAUNCH_DEPTH`, or the bay's water height in the level.
