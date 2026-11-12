# Canggu M1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the game on real foundations without changing how it looks: the single villa model becomes regions that load as you move, the hand-typed rectangles become a walkable grid baked from the model, everything saved goes through one module, and you can swim off the beach.

**Architecture:** Blender assigns every object to a region, exports one model per region and bakes a walkable grid per region (kind + ground height per cell). The browser loads all grids up front (they are a few KB) and streams the models: `regions.ts` decides what to load, `world.ts` loads it spread over frames. `play.ts` keeps its function signatures but reads the grid instead of rectangles. A performance guard measured on today's build is the floor for everything after.

**Tech Stack:** three.js 0.170, React + Vite, Blender (bpy, `mathutils.bvhtree`), gltf-transform 4 CLI, `node --test` for rules, `python3` for the Blender-free rules, puppeteer-core for the guard.

**Spec:** `docs/superpowers/specs/2026-11-12-canggu-game-design.md` (sections 6.2, 6.4, 9, 10, 11 row M1, 12)

## Global Constraints

- Work on a new branch `game/m1-foundation` cut from `revamp/3d-life`, in this checkout (no worktree: `blender/assets/` is untracked and the build needs it).
- Commit locally at each task's commit step. Never push, never merge to `main`, never open a PR: Atharv does those by asking.
- Commit messages end with `Co-Authored-By: Claude <noreply@anthropic.com>`. Run `~/.claude/skills/gstack/bin/gstack-checks run` before each commit; typecheck, lint and build must be PASS.
- Nothing looks different in story mode or Live it, except: you can swim, the scooter no longer rides on the villa's lawn (spec 10.3: roads, lanes and sand), the jet ski waits 3 m further out (so it floats in water the grid calls water), and medal 1 has moved.
- Story mode's download before the title screen must not exceed the baseline recorded in Task 1. Worst loader long task must stay within 10% of baseline or 150 ms, whichever is larger.
- Frame cost at every measured spot, on both the laptop profile and the phone proxy (Chrome 390×844, 2× density, CPU throttled 4×), must stay within 10% of baseline.
- While a region streams in, no main-thread task longer than 60 ms on the laptop profile.
- Region budget: 4 MB compressed and 150,000 triangles for `lane` and `beach`. `villa` and `horizon` are measured and reported, not gated (the villa's finish is the standard and is not to be degraded).
- No new UI. No AI-generated images, no licensed audio. Don't restyle glass cards or the loader.
- Station ids stay stable. Old saved progress (`life.medals`, `life.trial.best`, `life.hyrox.best`) must carry over.
- Rect convention everywhere: `[x0, x1, z0, z1]` in metres; the sea is +x.
- Tests: `node --test src/life/*.test.mjs` and `python3 blender/rules_test.py`. Never weaken an existing test to get green; tests change only where this plan changes an interface.

## Review Focus

1. **Old or broken saved data** (garbage JSON, a store that throws, a medal id that no longer exists): the game starts and plays; valid old progress is kept. Tests in Task 2.
2. **A position no grid covers** (NaN, kilometres away, exactly on a grid edge): `kind` is blocked (or deep inside the open-sea rect), `y` is finite, nothing throws. Tests in Task 3.
3. **A region that fails to download or is asked for twice while in flight**: one request at a time per region, a failure is retried later, play continues, no unhandled rejection. Tests in Task 6.
4. **Starting somewhere whose model has not arrived** (`/play?at=beach`, the story's run chapter): the start waits for that region; the player never stands in an empty world. Test in Task 6 (`regionAt`), check in Task 7.
5. **The water's edges**: a swimmer at the grid's east edge stops instead of leaving the map; the scooter cannot enter water; going ashore from the jet ski lands on walkable ground; a swimmer can reach and mount the jet ski. Tests in Task 5.

---

### Task 1: Performance guard and today's baseline

**Files:**
- Create: `scripts/perf/guard.mjs`, `docs/perf/baseline.json`
- Modify: `package.json` (devDependency `puppeteer-core`, script `"perf": "node scripts/perf/guard.mjs"`), `src/pages/Life.tsx:185,352` (hooks)

**Interfaces:**
- Produces: `node scripts/perf/guard.mjs [--record] [--url http://localhost:5196]`. Exit 0 = within the constraints above, 1 = a named metric failed. `--record` writes `docs/perf/baseline.json`.
- Produces: `window.__play` and `window.__world` exposed when `import.meta.env.DEV` **or** the URL has `?bench`.

- [ ] **Step 1:** Change the two hook lines in `Life.tsx` to the condition `import.meta.env.DEV || new URLSearchParams(location.search).has("bench")`.
- [ ] **Step 2:** Write `guard.mjs`. Launch flags and the frame-cost reading follow `.superpowers/sdd/2026-11-10-life-best-pass/tools/bench2.mjs` (local, git-excluded; read it first). Two profiles: `laptop` (1440×900, 2×) and `phone` (390×844, 2×, `Emulation.setCPUThrottlingRate 4`). Per profile it records:
  - `preTitleBytes`: sum of `encodedDataLength` (CDP Network) from navigation to `/?bench` until `.life__play` is visible.
  - `loadLongTaskMs`: the longest `longtask` entry in that window.
  - `frameMs[spot]` for `studio, gym, pool, lane, beach`: open `/?bench&at=<spot>`, wait 2 s, median of `__world.debug.frameMs` sampled each frame for 4 s; the median of 3 runs.
  - `streamLongTaskMs`: at `/?bench&at=lane`, set `__play.state` x to 120 and record the longest long task until `__world.loaded?.("beach")` is true; `null` when `__world.loaded` does not exist yet.
  - `regions`: bytes and triangle count per region from `public/life/regions.json` when it exists.
  Compare with the baseline using the Global Constraints; print one line per metric, `PASS`/`FAIL`.
- [ ] **Step 3:** Build and serve: `npm run build && npx vite preview --port 5196`. Make sure no other tab has the site open. Run `node scripts/perf/guard.mjs --record`.
  Expected: `docs/perf/baseline.json` written; `preTitleBytes` between 14 and 17 MB on both profiles; every `frameMs` a positive number; `streamLongTaskMs: null`.
- [ ] **Step 4:** Run `node scripts/perf/guard.mjs`. Expected: every line `PASS`, exit 0. If a metric fails against its own baseline, the measurement is too noisy: raise the sample to 5 runs before going on.
- [ ] **Step 5:** Commit (`perf: guard and baseline for the game rebuild`).

### Task 2: One save module

**Files:**
- Create: `src/life/save.ts`, `src/life/save.test.mjs`
- Modify: `src/life/medals.ts`, `src/life/trial.ts`, `src/life/hyrox.ts`, their three `.test.mjs` files, `src/pages/Life.tsx:349,407,454,886`

**Interfaces:**
- Produces:
  ```ts
  export interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }
  export interface SaveData { v: 1; updated: number; medals: string[]; best: { trial?: number; hyrox?: number } }
  export interface Save { read(): SaveData; write(change: (d: SaveData) => void): void }
  export function createSave(store: Store | null, now?: () => number): Save
  ```
  One key, `life.save`. `write` applies the change to a copy, stamps `updated`, stores it; a store that throws is ignored and the in-memory copy still updates.
- Produces: `createMedals(save: Save)`, `createTrial(save: Save, gates)`, `createRace(save: Save)`; everything else about those modules is unchanged.

- [ ] **Step 1: Failing tests** in `save.test.mjs` (use the `memory()` store helper from `medals.test.mjs`):
  - `a fresh save is empty`: `read()` deep-equals `{ v: 1, updated: 0, medals: [], best: {} }`.
  - `old keys carry over`: store has `life.medals = '["garden","deck"]'`, `life.trial.best = "13.4"`, `life.hyrox.best = "92.5"` → `read()` has those medals, `best.trial === 13.4`, `best.hyrox === 92.5`; the old keys are still in the store.
  - `the shrine medal becomes the lounge medal`: old `life.medals = '["shrine"]'` → `medals` is `["lounge"]`.
  - `writes persist and stamp the time`: `createSave(store, () => 42).write(d => d.medals.push("deck"))`; a second `createSave(store).read()` has `medals: ["deck"]`, `updated: 42`.
  - `garbage is ignored`: `life.save = "{not json"`, and separately `'{"v":99}'`, and `'{"v":1,"medals":"x"}'` → each reads as a fresh save.
  - `a store that throws still works in memory`: both methods throw → `write` then `read` returns the change.
- [ ] **Step 2:** Run `node --test src/life/save.test.mjs`. Expected: FAIL, cannot find `./save.ts`.
- [ ] **Step 3:** Implement `save.ts`.
- [ ] **Step 4:** Move `medals.ts`, `trial.ts`, `hyrox.ts` onto `Save` (delete their `KEY` constants and direct store access). In their tests replace `createX(store)` with `createX(createSave(store))` and `createX(null)` with `createX(createSave(null))`; the "broken store value" tests now write the bad value under `life.save`. In `Life.tsx` create one `save` per page (`c.save ??= createSave(storage())`) and pass it at the four call sites.
- [ ] **Step 5:** Run `node --test src/life/*.test.mjs`. Expected: all pass (40 existing + 6 new).
- [ ] **Step 6:** Commit (`save: one versioned save module`).

### Task 3: The walkable grid, in the browser

**Files:**
- Create: `src/life/grid.ts`, `src/life/grid.test.mjs`

**Interfaces:**
- Produces:
  ```ts
  export const KIND = { blocked: 0, walk: 1, road: 2, sand: 3, shallow: 4, deep: 5 } as const;
  export type Kind = (typeof KIND)[keyof typeof KIND];
  export type Rect = [number, number, number, number];
  export interface Grid { x0: number; z0: number; cell: number; nx: number; nz: number; kind: Uint8Array; cm: Int16Array }
  export function decodeGrid(buf: ArrayBuffer): Grid
  export function encodeGrid(g: Grid): ArrayBuffer
  export interface WorldMap { kind(x: number, z: number): Kind; y(x: number, z: number): number }
  export function createMap(grids: Grid[], sea: Rect): WorldMap
  ```
- **File format (shared with Blender, Task 4):** bytes `LGR1`; `u32` LE header length; header as UTF-8 JSON `{"x0","z0","cell","nx","nz"}`; then runs until `nx*nz` cells are covered: `u16` LE count, `u8` kind, `i16` LE height in centimetres. Cell index is `ix * nz + iz`, so runs go along z. Cell `(ix, iz)` covers `x0 + ix*cell … +cell`.
- `createMap`: the first grid containing the point answers. Outside every grid: `deep` at height 0 inside `sea`, otherwise `blocked` at height 0. Non-finite input is `blocked`.

- [ ] **Step 1: Failing tests** in `grid.test.mjs`:
  - `round trip`: a 3×4 grid with mixed kinds and heights from −160 to 45 cm survives `decodeGrid(encodeGrid(g))` exactly.
  - `the golden bytes`: the 2×2 grid `{x0:0,z0:0,cell:0.5,nx:2,nz:2, kind:[1,1,3,5], cm:[0,0,-65,-154]}` encodes to header `{"x0":0,"z0":0,"cell":0.5,"nx":2,"nz":2}` followed by runs `02 00 01 00 00 | 01 00 03 bf ff | 01 00 05 66 ff`. (Task 4's Python test asserts the same bytes.)
  - `lookup`: with that grid, `kind(0.6, 0.1) === KIND.sand`, `y(0.6, 0.1) === -0.65`, `kind(0.6, 0.6) === KIND.deep`.
  - `edges`: `kind(1.0, 0.2)` (exactly on the far edge) is outside the grid; with `sea = [0.9, 9, -5, 5]` it is `deep`, and `kind(-0.01, 0.2)` is `blocked`.
  - `nonsense in, blocked out`: `kind(NaN, 0)`, `kind(Infinity, 0)`, `kind(1e9, 1e9)` are `blocked`; `y` of each is `0`; none throws.
  - `a truncated file throws a clear error`: `decodeGrid` of the golden bytes minus the last run throws `/grid: short/`.
- [ ] **Step 2:** Run `node --test src/life/grid.test.mjs`. Expected: FAIL, cannot find `./grid.ts`.
- [ ] **Step 3:** Implement `grid.ts`.
- [ ] **Step 4:** Run it again. Expected: 6 pass.
- [ ] **Step 5:** Commit (`grid: walkable grid format and lookup`).

### Task 4: Blender exports regions and bakes their grids

**Files:**
- Create: `blender/rules.py` (no `bpy`), `blender/rules_test.py`, `blender/regions.py` (`bpy`), `blender/manifest.mjs`
- Modify: `blender/build_villa.py:446-468` (the bake/export tail), `blender/build.sh`, `blender/ar_extract.mjs:1-2` (usage comment), `.gitignore`
- Output: `public/life/regions/{villa,lane,beach,horizon}.glb`, `public/life/regions/{villa,lane,beach}.grid`, `public/life/regions.json`, `blender/out/*.grid.png` (debug, git-ignored)

**Interfaces:**
- Produces `rules.py`:
  ```python
  REGIONS = {  # id: (model bounds, grid bounds, cell, floor range)
    "villa": ((-14, 19, -13, 14.4),  (-11.7, 16.7, -10.7, 14.8), 0.25, (-1.4, 0.6)),
    "lane":  (None,                  (-60, 150, 14.5, 18.2),     0.5,  (-0.8, 0.2)),
    "beach": ((138, 400, -300, 300), (140, 230, -200, 200),      0.5,  (-2.2, 0.2)),
  }
  SEA = (196, 900, -500, 500)          # open water beyond the grids
  def region_for(name, bbox) -> str    # bbox = (x0, x1, z0, z1) in game axes
  def classify(floor, sea_y, mat) -> int   # one cell: KIND value
  def encode(x0, z0, cell, nx, nz, kinds, cms) -> bytes
  ```
  - `region_for`: `horizon` if the name is `sea`, `bali_far` or `bali_mid`, or either extent is over 600 m; `villa` if the box is wholly inside the villa's model bounds; `beach` if its `x0 >= 138`; otherwise `lane` (the lane and the neighbourhood round it).
  - `classify`: `floor is None` → `deep` if `sea_y is not None` else `blocked`; with water above the floor, depth `< 0.1` → `sand`, `<= 1.3` → `shallow`, else `deep` (the pool, about 1.05 m, is shallow); dry: material `pavers` → `road`, `sand` → `sand`, anything else → `walk`.
- Produces `public/life/regions.json`:
  ```json
  { "sea": [196, 900, -500, 500],
    "regions": [ { "id": "villa", "model": "/life/regions/villa.glb", "bytes": 0, "tris": 0,
                   "bounds": [-14, 19, -13, 14.4], "grid": "/life/regions/villa.grid", "pre": true, "keep": false } ] }
  ```
  `pre` (loaded before the title): villa, lane, horizon. `keep` (never unloaded): horizon. `bounds` for `lane` is the union box of its objects; `horizon` has no `grid` and no `bounds`.
- Produces: `blender/villa.full.glb` (git-ignored), the unsplit model `ar_extract.mjs` reads.

- [ ] **Step 1: Failing tests** in `rules_test.py` (plain asserts, run as a script):
  - `region_for("sea", (150, 4150, -2000, 2000)) == "horizon"`; `("sofa", (1.3, 5.3, -2.5, -1.3)) → "villa"`; `("lane", (-60, 148, 14.3, 18.4)) → "lane"`; `("beach", (140, 196, -260, 260)) → "beach"`; `("villa_luxe_3", (30, 44, -34, -20)) → "lane"`; a wall box straddling the plot edge `(-14.5, -13.5, 0, 5)` → `"lane"`.
  - `classify(None, None, None) == 0`; `classify(None, -1.54, None) == 5`; `classify(-1.15, -0.09, "pooltile") == 4`; `classify(-1.6, -1.54, "sand") == 3`; `classify(-1.75, -1.54, "sand") == 4`; `classify(-3.2, -1.54, "sand") == 5`; `classify(-0.36, None, "pavers") == 2`; `classify(-0.3, None, "lawn") == 1`.
  - `encode(0, 0, 0.5, 2, 2, [1,1,3,5], [0,0,-65,-154])` equals the golden bytes from Task 3.
- [ ] **Step 2:** Run `python3 blender/rules_test.py`. Expected: FAIL, no module `rules`.
- [ ] **Step 3:** Implement `rules.py`. Run again. Expected: prints `ok`, exit 0.
- [ ] **Step 4:** Implement `regions.py` with `export_all(out_dir)` and `bake_grids(out_dir)`.
  - `export_all`: for each mesh object, `region_for(name, world-space bbox of its evaluated vertices)` (extent, never origin); select each region's objects and export with the same glTF options as today plus `use_selection=True` to `<out_dir>/<id>.glb`; also one unsplit export to `villa.full.glb`.
  - `bake_grids`, per region with a grid. Build one `BVHTree` from every evaluated mesh in the scene except water (materials `water`, `sea`) and soft things (materials matching `leaf|frond|vine|grass|rice|flower|foam`; trunks stay). Build a second tree from water surfaces only. For each cell centre:
    1. Shoot down from 30 m and collect every hit. A *floor candidate* is an up-facing hit (normal y > 0.6) inside the region's floor range with at least 1.7 m free above it.
    2. Flood-fill from the seed (villa `(0.5, 11.9)`, lane `(6.6, 15.9)`, beach `(165, 16)`): a neighbouring cell joins if it has a candidate within 0.4 m of the current cell's floor. Cells never reached have no floor.
    3. A reached cell is *obstructed* if, at its centre or at any of 8 points on a 0.25 m circle round it, there is no candidate within 0.4 m of the cell's floor, or a hit between floor + 0.4 and floor + 1.7.
    4. `sea_y` is the water tree's height above the cell if any. Kind = `0` if obstructed, else `classify(floor, sea_y, floor material name)`; unreached cells get `classify(None, sea_y, None)`. Height = floor in cm (0 when none).
    Write `<id>.grid` with `encode`, and `blender/out/<id>.grid.png`, one pixel per cell: blocked black, walk green, road grey, sand tan, shallow light blue, deep dark blue.
- [ ] **Step 5:** In `build_villa.py`, replace the single `export_scene.gltf` call with `regions.bake_grids(...)` then `regions.export_all(...)` (the preview path with extra argv stays). In `build.sh`, run the existing optimize + meshopt pair once per region into `public/life/regions/`, copy the `.grid` files there, keep `villa.full.glb` in `blender/`, and finish with `node blender/manifest.mjs`, which writes `public/life/regions.json` (bytes from the files, triangles from `gltf-transform inspect --format json`). Leave `public/life/villa.glb` in place for now; Task 6 removes it.
- [ ] **Step 6:** Run `sh blender/build.sh`. Expected: four `.glb`, three `.grid`, `regions.json`; no Python traceback.
- [ ] **Step 7:** Read the three `blender/out/*.grid.png` images and check by eye: the villa shows rooms with furniture-shaped holes, the pool light blue, a 1.5 m gap at the gate (x 2.25–3.75); the lane is a grey strip; the beach is tan, a light-blue band from about x = 187, dark blue from about x = 196. A wrong picture is a bug in the bake: fix it before going on.
- [ ] **Step 8:** Print `regions.json`. Expected: `lane` and `beach` each ≤ 4,194,304 bytes and ≤ 150,000 tris. If `lane` is over, move the neighbouring villas beyond 60 m from the plot to `horizon` in `region_for` (with a test) and rebuild.
- [ ] **Step 9:** Commit (`blender: region models and baked walkable grids`).

### Task 5: The rules read the grid; swimming

**Files:**
- Create: `src/life/play.test.mjs`, `src/life/testmap.mjs`, `scripts/grid_agree.mjs` (temporary)
- Modify: `src/life/play.ts`, `src/life/medals.ts:19`, `src/life/medals.test.mjs`, `src/life/links.test.mjs`, `src/life/tour.test.mjs`

**Interfaces:**
- Consumes: `createMap`, `decodeGrid`, `KIND`, `WorldMap` (Task 3); the files from Task 4.
- Produces in `play.ts`: `useMap(map: WorldMap): void`; `walkable`, `rideable`, `groundY`, `step`, `options`, `swap`, `SEA_LEVEL`, `swell` keep their signatures; `PlayState` gains `swimming: boolean`.
  - `walkable` = kind is not blocked. `rideable` = road or sand. `groundY` = `map.y`.
  - On foot: `wading` = shallow, `swimming` = deep. Top speed swimming 1.3 m/s, 2.2 with run. While swimming `s.y` eases to `SEA_LEVEL + swell(x, z, t) * 0.5` (so `walk` now takes `t`). Otherwise as today.
  - Jet ski: allowed where kind is shallow or deep; `startState` parks it at `(192.5, 3.0)`. Going ashore puts you on the nearest non-blocked, non-deep cell west of the ski at the same z.
- Produces `testmap.mjs`: `export function loadMap()` reads `public/life/regions.json` and its grids from disk and calls `useMap`.
- Medal 1: `{ id: "lounge", where: "Medal 1, down in the sunken lounge", x: -8.8, z: 8.2 }`. (The spec says "the daybed bale"; the plot has no ground-level one, so the sunken lounge stands in.)

- [ ] **Step 1: Migration check, before any rule changes.** Write `scripts/grid_agree.mjs`: import today's `walkable` and `rideable` from `play.ts`, load the grids, and for every grid cell centre compare old `walkable` with `kind !== blocked` and old `rideable` with road|sand. Print agreement per region and the bounding boxes of disagreeing clusters. Run it.
  Expected: walkable agreement ≥ 93% in every region. Look at each cluster of more than 12 cells against the debug PNGs: a difference where the model has furniture, a wall or a step the rectangles missed is the grid being right; a difference that blocks a doorway, the gate, a station or a medal is a bake bug to fix in Task 4's code. Rideable differences on the lawn are expected (see Global Constraints). Record the numbers in the ledger.
- [ ] **Step 2: Failing tests** in `play.test.mjs` (each starts with `loadMap()`):
  - `every station can be reached`: for each of `STATIONS`, some cell within its `reach` is walkable.
  - `the start, and where the scooter and jet ski wait`: `walkable(0.5, 11.9)`; `rideable(6.6, 15.9)`; kind at `startState().jetski` (`192.5, 3.0`) is shallow or deep.
  - `you can't walk through the sofa or the villa wall`: `!walkable(3.3, -1.9)`, `!walkable(-6.15, 0)`.
  - `the pool is for wading`: after one `step` on foot at `(1, 8)`, `wading && !swimming`.
  - `the sea`: kind at `(170, 0)` is sand, `(193, 0)` shallow, `(205, 0)` deep.
  - `walking into the sea becomes swimming`: start at `(185, 0)` facing +x, run for 20 s of 1/30 s steps → `swimming === true`, `x > 197`, `|y - SEA_LEVEL| < 0.3`.
  - `a swimmer stops at the edge of the map`: keep swimming +x for 120 s → `x < 230` and `swimming` still true.
  - `swimming is slower than running`: speed after 3 s of swim-running ≤ 2.2.
  - `the scooter keeps out of the water and off the lawn`: ride +x from `(180, 0)` for 10 s → kind under it is sand; `!rideable(0, 12)`.
  - `going ashore lands on the sand`: jet ski at `(192, 3)`, `swap` with the `ashore` option → `walkable(s.x, s.z)` and kind there is not deep.
  - `a swimmer can take the jet ski`: on foot, swimming at `(197.5, 3)` with the ski parked at `(199, 3)` → `options(s).mount === "jetski"`.
  - `the jet ski stays on the water`: ride −x from `(210, 0)` for 10 s → `x > 189` and kind under it is shallow or deep.
- [ ] **Step 3:** Run `node --test src/life/play.test.mjs`. Expected: FAIL, `useMap` is not exported.
- [ ] **Step 4:** Rewrite the "where you can be" part of `play.ts` on the map as specified; delete every `Rect` constant, `inside`, `SOLID`, `RIDE_BLOCKS`, `DECKS`. Move medal 1. Add `loadMap()` at the top of `medals.test.mjs`, `links.test.mjs` and `tour.test.mjs`.
- [ ] **Step 5:** Run `node --test src/life/*.test.mjs`. Expected: all pass. If a medal, spawn or tour stop is no longer walkable or rideable, the bake is wrong there or the point sat on a rectangle's edge: fix the bake, or move the point by under 1 m onto the nearest good cell and ledger it.
- [ ] **Step 6:** Delete `scripts/grid_agree.mjs`. Commit (`play: walkable grid replaces the rectangles; swimming`).

### Task 6: Regions stream in

**Files:**
- Create: `src/life/regions.ts`, `src/life/regions.test.mjs`
- Modify: `src/life/world.ts` (loading at 228-272, the material pass at 273-358, solids at 1016-1040, warm-up at 1590-1635, `groundOf` at 1499, the returned API), `src/pages/Life.tsx`
- Delete: `public/life/villa.glb`

**Interfaces:**
- Consumes: `regions.json` (Task 4), `useMap` (Task 5).
- Produces in `regions.ts` (pure, no three.js):
  ```ts
  export interface Region { id: string; model: string; bytes: number; tris: number; bounds?: Rect; grid?: string; pre: boolean; keep: boolean }
  export const LOAD_AT = 120, UNLOAD_AT = 250, RETRY_S = 5;
  export function distance(r: Region, x: number, z: number): number   // 0 inside; 0 for a region without bounds
  export function regionAt(regions: Region[], x: number, z: number): string | null   // nearest bounded region within LOAD_AT
  export function createStreamer(regions: Region[], io: { load(id: string): Promise<void>; unload(id: string): void }, now?: () => number): Streamer
  export interface Streamer { near(x: number, z: number): void; want(id: string): Promise<void>; loaded(id: string): boolean }
  ```
  `near` asks for every region within `LOAD_AT` and unloads loaded, non-`keep` regions beyond `UNLOAD_AT`. `want` returns the in-flight promise when one exists. A failed load rejects that `want`, leaves the region unloaded and is not asked for again by `near` until `RETRY_S` seconds later.
- Produces on the world: `near(x, z)`, `want(id): Promise<void>`, `loaded(id): boolean`.

- [ ] **Step 1: Failing tests** in `regions.test.mjs`, with three fake regions (villa `[-14,19,-13,14.4]`, lane `[-62,152,12,26]`, beach `[138,400,-300,300]`) plus a `keep` horizon, and a fake `io` that records calls and resolves or rejects on demand:
  - `at the villa, the beach stays away`: `near(0, 0)` loads villa, lane, horizon; not beach.
  - `riding down the lane brings the beach`: `near(20, 16)` loads beach.
  - `nothing unloads until it is far`: all loaded, `near(185, 0)` unloads nothing; `near(280, 0)` unloads villa only; horizon is never unloaded.
  - `no flapping`: villa unloaded, `near(150, 0)` (131 m away) does not load it; `near(138, 0)` (119 m) does.
  - `one request per region`: `near` twice and `want("beach")` while the load is pending → `io.load` called once for beach, and both promises are the same one.
  - `a failed load is retried later, not at once`: the load rejects → `loaded("beach")` false, the `want` promise rejects, `near` again at the same time does not call `load`; after the clock moves 5 s it does.
  - `regionAt`: `(0, 0)` → `"villa"`, `(170, 0)` → `"beach"`, `(5000, 5000)` → `null`.
- [ ] **Step 2:** Run `node --test src/life/regions.test.mjs`. Expected: FAIL, cannot find `./regions.ts`.
- [ ] **Step 3:** Implement `regions.ts`. Run again. Expected: 7 pass.
- [ ] **Step 4:** In `world.ts`:
  - Fetch `regions.json` and every grid alongside the cast and lightmaps; call `useMap(createMap(grids, sea))`. The loader's `share` uses the manifest's bytes for the `pre` regions.
  - Turn the body of `villa.traverse` (lines 282-358) into `dress(root)`. It keeps one material per material name across all regions: a mesh whose material name was already dressed takes the first copy, so a texture two files share is uploaded once.
  - `loadRegion(id)`: load the model (turn on `MeshoptDecoder.useWorkers(2)`), `dress`, add to `world` hidden, compile it in groups of 8 objects against `ao.beautyRenderTarget`, upload its textures and build its BVHs (the existing `solidMesh` rule) yielding whenever 10 ms have passed, then show it. `unloadRegion(id)`: remove it, drop its meshes from `solids`, dispose its geometries only (materials and textures are shared).
  - Before the title: `await` the `pre` regions through the streamer, then run the existing whole-scene warm-up unchanged.
  - Replace `groundOf` and the direct `villa` references with `groundY` and the region roots.
- [ ] **Step 5:** In `Life.tsx`: each frame of play call `world.near(r.x, r.z)`; `startPlay(at)` awaits `world.want(regionAt(...))` for the spawn before it places the player; once the world is ready in story mode, call `world.want("beach")` from `requestIdleCallback` (fallback `setTimeout 1500`); the chapter move into the `run` zone waits on `world.want("beach")`, holding the previous shot meanwhile.
- [ ] **Step 6:** Delete `public/life/villa.glb`. Run `grep -rn "villa\.glb" src scripts blender public --include="*"`. Expected: only `villa.full.glb` in `blender/build.sh` and `blender/ar_extract.mjs`.
- [ ] **Step 7: Looks the same.** With `.superpowers/sdd/2026-11-10-life-best-pass/tools/shots.mjs` as the pattern, capture every chapter in story mode and the five spawns in play at 1440×900, on `git stash`ed code (before) and on this code (after, beach loaded). Expected: no visible difference in any pair; compare each pair by eye and with ImageMagick `compare -metric RMSE` (below 0.02).
- [ ] **Step 8:** `npm run build && npx vite preview --port 5196`, then `node scripts/perf/guard.mjs`. Expected: every line `PASS`, including `preTitleBytes`, `streamLongTaskMs ≤ 60` on the laptop profile, and the region budgets. If `preTitleBytes` fails because textures are duplicated between the villa and lane files, give `lane` the same `model` file as `villa` (one export holding both; the manifest allows a shared model, loaded once) and rebuild; ledger it.
- [ ] **Step 9:** Run `node --test src/life/*.test.mjs`. Expected: all pass. Commit (`world: regions load as you move`).

### Task 7: Swimming on screen, `/play`, and the starting-point check

**Files:**
- Modify: `src/life/world.ts` (the on-foot pose at 1376-1398, the wading splash at 773-786), `src/pages/Life.tsx` (splash sound at 531, a `play` prop), `src/App.tsx`, `scripts/prerender.mjs:24`

**Interfaces:**
- Consumes: `PlayState.swimming` (Task 5), `world.want`, `regionAt` (Task 6).
- Produces: route `/play` renders `<Life play />`, which starts Live it as soon as the world is ready, at `spawnFrom(location.search)` or the default start, silent (as `?at=` links already do).

- [ ] **Step 1:** Swim pose in the on-foot branch when `s.swimming`: moving (speed > 0.2), the torso lies forward about 80° with the head up, arms turn alternating full circles on the stride phase `s.wheel`, legs flutter ±0.25 rad at three times that phase; still, he treads water upright, sunk to the shoulders, arms sculling. The splash and foam that wading already triggers also fire on entering deep water and trail a swimmer. In `Life.tsx`, `audio.splash()` also plays when `swimming` turns true.
- [ ] **Step 2:** Add the `/play` route and the `play` prop; add `"/play"` to the shell routes in `prerender.mjs`.
- [ ] **Step 3: Check in Chrome** (dev server on 5195, puppeteer-core, screenshots read back):
  - `/play?at=beach`: the player stands on sand with the beach club and boats around him on the first playable frame (never an empty world).
  - Walk into the sea: wading, then the swim stroke; stop: treading water; swim back: he walks out. Screenshots of each at 1440×900 and 390×844.
  - Swim to the jet ski: the "Take the jet ski out" prompt appears and works.
  - `/play` with no query starts at the villa gate; `/` still shows the title screen.
  - Story mode scrolled straight to the run chapter on a throttled network (Fast 3G): the shot holds, then moves on when the beach arrives; no console errors.
  Expected: all five behave as described. Fix what doesn't.
- [ ] **Step 4:** Run `~/.claude/skills/gstack/bin/gstack-checks run` and `node --test src/life/*.test.mjs`. Expected: typecheck, lint, build PASS; all tests pass. Commit (`play: swimming on screen and a /play address`).

### Task 8: Guard, phone, hand over

**Files:**
- Modify: `docs/perf/baseline.json` only if Atharv approves new numbers; the memory file `~/.claude/projects/-Users-atharvism/memory/atharv-portfolio-3d-life.md`

- [ ] **Step 1:** Production build on 5196, `node scripts/perf/guard.mjs`. Expected: every line `PASS`. Paste the table into the ledger.
- [ ] **Step 2:** Confirm the rectangles are gone: `grep -nE "PLOT|SOLID|RIDE_BLOCKS|type Rect = " src/life/play.ts`. Expected: no output.
- [ ] **Step 3:** Update the memory file: regions, grid, save module, `/play`, the guard command, and that M2 (people and traffic) is next.
- [ ] **Step 4:** Tell Atharv it is ready to try on his own phone (spec 10.9), with the numbers from Step 1 and the list of rulings. Pushing and merging wait for his word.

---

## Changes made while building (see the ledger's rulings)

- **Task 4:** the villa and the lane share one model file, `home.glb` (region id `home`, grids `villa` and `lane`). Split apart, their shared textures were downloaded twice and the title screen waited for 1.7 MB more. So the manifest's regions are `home`, `beach`, `horizon`, each with `grids: string[]`; wherever Tasks 5–7 say "villa" or "lane" as a *model* region, read `home`.
- **Task 4:** the bake also feels sideways for walls, treats only the bottom as ground under water, and lets a wet cell ignore the pool's own walls. Step height is 0.55 m, the obstruction band 0.6–1.7 m.
- **Task 1:** the guard gates on draw calls and triangles per frame (exact); frame rate only catches a collapse (below 0.7×).
