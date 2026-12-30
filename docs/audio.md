# Audio

All music and sound effects are synthesised from scratch by `scripts/generate-audio.py` using numpy (additive and FM-style oscillators, noise, envelopes). No samples, recordings or third-party loops are used. Regenerate with `npm run audio:generate` (`python3 scripts/generate-audio.py`); requirements are Python 3 and numpy (tested with Python 3.14.8 and numpy 2.5.5).

## Synthesis pipeline

- Sample rate 32 kHz, 16-bit PCM WAV. Music is stereo; sound effects are mono.
- One fixed RNG seed (`np.random.default_rng(20261229)`) makes every run bit-identical.
- `Track(bpm, bars, beats_per_bar=4)` renders an exact number of bars (`bars × beats × 60/bpm` seconds). Notes are mixed by beat position with optional swing and stereo pan; with `wrap=True` (the default) any tail that runs past the end wraps back to the start of the buffer, so the file loops seamlessly without a click or gap. Non-looping tracks (intro, victory, game over) simply let their tails ring out inside the bar length.
- Instruments are small functions returning normalised float arrays: `additive`, `epiano`, `bass`, `brass`, `strings`, `lead`, `guitar`, `organ`, `pad`; drums are `kick`, `snare`, `hat`, `clap`, `tom`, `crash`.
- Output: `public/assets/music/<id>.wav` and `public/assets/sounds/<key>.wav`. `save_wav` normalises and writes the files; running the script rewrites all of them in place.

## Music tracks

| Id          | Title               | Tempo / metre    | Length           | Character                                                                               | Loop |
| ----------- | ------------------- | ---------------- | ---------------- | --------------------------------------------------------------------------------------- | ---- |
| `title`     | Pebble's Adventure  | 120 BPM, 16 bars | 32.0 s (4.0 MB)  | Warm keys, funky bass, playful hook (F major).                                          | yes  |
| `frostfall` | Frostfall Funk      | 150 BPM, 40 bars | 64.0 s (8.0 MB)  | Acid-jazz/fusion main gameplay theme (E dorian).                                        | yes  |
| `boss`      | Seal the Deal       | 160 BPM, 32 bars | 48.0 s (6.0 MB)  | Dramatic strings/brass with funk bass, D minor. Shared by the chase and the boss arena. | yes  |
| `intro`     | The Missing Pebbles | 100 BPM, 8 bars  | 19.2 s (2.4 MB)  | Playful mystery, pizzicato feel (D minor); matches the 5 intro panels (5 × 3.84 s).     | no   |
| `victory`   | Cool as Ice         | 132 BPM, 4 bars  | 7.27 s (0.91 MB) | Short triumphant fanfare (F major).                                                     | no   |
| `gameover`  | Slippery Situation  | 112 BPM, 2 bars  | 4.29 s (0.54 MB) | Comedic descending jazz sting.                                                          | no   |

`MUSIC_TRACKS` in `src/rendering/assets.ts` is the runtime registry (`file`, `loop`, `bpm`); the level's `music` field must name an id in this table.

## Sound effects (46)

All in `public/assets/sounds/<key>.wav`, listed in `SFX_KEYS` in `src/rendering/assets.ts` and produced by `make_sfx()` in the generator:

`jump`, `land`, `dive`, `splash`, `exit_water`, `slide_start`, `skid`, `bump`, `detach`, `gem`, `health`, `extra_life`, `checkpoint`, `hurt`, `death`, `respawn`, `telegraph`, `enemy_defeat`, `enemy_hurt`, `icicle_telegraph`, `icicle_fall`, `icicle_shatter`, `machine_slam`, `collapse_crack`, `collapse_break`, `collapse_respawn`, `chase_warn`, `snow_burst`, `snowball_warn`, `boss_tell`, `boss_attack`, `boss_land`, `boss_hit`, `boss_block`, `boss_defeat`, `boss_charge`, `boss_volley`, `finish`, `arena`, `hint`, `results`, `gameover`, `ui_move`, `ui_select`, `ui_back`, `pause`.

`ui_move`, `ui_select`, `ui_back` and `snowball_warn` are generated and preloaded but no current code path triggers them (they are ready for UI feedback and snowball warnings if wanted).

## Runtime playback (`src/audio/audio.ts`)

`AudioDirector` is a thin layer over Phaser's Sound Manager:

- **One music channel.** `playMusic(id)` is a no-op when `id` is already the active, playing track (or resumes it if paused); otherwise it stops the current track and starts the new one. Non-looping tracks restart if asked for again. `stopMusic()` clears it, `pauseMusic()` / `resumeMusic()` freeze and resume the current track for the pause menu and visibility loss.
- **Where the music comes from** (`src/app.ts`): the title screen loops `title`; the intro plays `intro` once; gameplay plays `frostfall`; when the world phase enters `chase` or `boss` it switches to `boss` (which, being the same track, continues unbroken from the harbour chase into the arena fight); results plays `victory`; game over plays `gameover`. Returning to the title resumes the title track.
- **Mixing.** Effective music gain is `masterVolume × musicVolume`, SFX gain is `masterVolume × sfxVolume`, both clamped to 0–1; `muted` forces master to 0. Settings changes are applied live via `setSettings()`.
- **SFX.** `playSfx(key, {rate?, vol?, pan?})` ignores unknown keys, silent gains and missing audio; limits simultaneous `sfx_*` voices to `MAX_SFX_VOICES` (5); and rate-limits each key to one start per 35 ms so repeated events in a frame do not stack. `handleEvents(events: SimEvent[])` maps simulation events (`jump`, `land`, `dive`, `splash`, `exitWater`, `slideStart`, `skid`, `bump`, `detach`, `gem`, `health`, `extraLife`, `checkpoint`, `hurt`, `death`, `respawn`, `enemyTelegraph`, `enemyDefeated`, `icicleTelegraph`, `icicleFall`, `icicleShatter`, `machineSlam`, `collapseCrack`, `collapseBreak`, `collapseRespawn`, `chaseWarn`, `snowBurst`, `bossTell`, `bossCharge`, `bossVolley`, `bossAttack`, `bossLand`, `bossExposed`, `bossHit`, `bossHurt`, `bossDefeated`, `finish`, `arena`, `hint`, `results`, `gameover`) to the matching SFX with a per-event volume. `pause` is played directly by the app when the pause menu opens.
- **Autoplay policy.** Phaser's sound manager unlocks on the first pointer/keyboard/touch gesture; `AudioDirector` wraps every Phaser call in `try/catch` so locked or unavailable audio never breaks gameplay. The E2E tests launch Chromium with `--autoplay-policy=no-user-gesture-required` so test audio is allowed to start without a gesture.

Audio files are decoded by Phaser at boot (`preloadAll` in `BootScene`): six music tracks (22.4 MB of WAV) plus 46 short mono effects (about 1.1 MB). If load size matters, re-encoding the generated WAVs to compressed formats is the obvious lever, but the pipeline deliberately keeps uncompressed PCM so the generator stays dependency-free.

## Changing or adding audio

- **Tweak a track or effect**: edit its `make_*` function or `make_sfx()` entry and run `npm run audio:generate`; check the resulting duration/size (each music file's seconds = bars × beats × 60/bpm, byte size ≈ seconds × 32000 × 4 for stereo 16-bit).
- **Add an effect**: generate it in `make_sfx()`, add its key to `SFX_KEYS` in `src/rendering/assets.ts` (which is also the `SfxKey` type), map a simulation event to it in `AudioDirector.handleEvents()`, and note it in `ASSET_LICENSES.md` and this document.
- **Add a track**: write a `make_<id>()`, save it to `public/assets/music/<id>.wav`, add it to `MUSIC_TRACKS` with `loop` and `bpm`, and use it from `GameApp` or a level's `music` field. `MUSIC_IDS` in `src/levels/schema.ts` mirrors the registry by hand and is what `validateLevel` checks, so update both when you add a track.
- **Replace with recorded or licensed audio**: keep the cache keys and file names (or update `MUSIC_TRACKS`/`SFX_KEYS`), make sure loops are gapless loops, and record the new provenance and licence in `ASSET_LICENSES.md`. The repository currently has no licence file for the generated audio.
- Nothing in the test suite listens to audio. Automated evidence is limited to the files existing, loading without console errors (the E2E tests assert an empty console error list) and the playback state observed through `window.__pebble`.
