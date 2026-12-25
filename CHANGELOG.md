# Changelog

All notable changes to this project are documented in this file.

## v3.6.1 (2026-12-25)

### Fixed

- A price that is exactly a multiple of 10 HUF is no longer raised by 10 HUF. Floating point noise pushed such amounts over the limit before rounding up (990 s at 800 HUF/h, 7 pieces and a setup fee of 500 HUF cost 2050 instead of 2040 HUF). All other prices are unchanged.

## v3.6.0 (2026-12-25)

### Changed

- The unit stated in a 3MF file is respected. A model saved in inches was sliced and priced 25.4 times too small in every direction. Size, print time and price change only for 3MF files in another unit than millimeter; such a model can now also be rejected with `MODEL_OUT_OF_PRINTER_BOUNDS`. 3MF files in millimeters or without a unit, and all other formats, give the same results as before. Clients that corrected inch files themselves with `scalePercent` must stop doing so; `targetSizeX/Y/Z` are not affected.

### Fixed

- A 3MF file that places no object on the plate answers `INVALID_SOURCE_GEOMETRY` (400) instead of 500.

## v3.5.0 (2026-12-25)

### Added

- Error code `MODEL_MEMORY_LIMIT_EXCEEDED` (422): processing the model needs more memory than the server has. This used to be a general 500, or `INVALID_SOURCE_GEOMETRY` for some CAD files.

### Fixed

- `MAX_SLICE_QUEUE_WAIT_MS` expires while the request is still waiting. Before, the client got `SLICE_QUEUE_TIMEOUT` only when the slice slot became free.
- `infill=100` works with PrusaSlicer. Every such request answered 500, because the slicer refuses the `grid` pattern of the profiles at full density; it now gets `rectilinear`.
- Models at the edge of the build volume that the slicer refuses answer `MODEL_OUT_OF_PRINTER_BOUNDS` (422) instead of 500.
- A deleted default material no longer comes back at its default price after a restart (`removedMaterials` in `configs/pricing.json`). A stored price wins over the default in any letter case.
- An unreadable `configs/pricing.json` is no longer overwritten with default prices. It stays in place and is kept as `pricing.json.invalid-<ms>` when a price is changed.
- A price change that cannot be saved no longer takes effect until the next restart.
- A preview that failed once is not missing from later answers of the result cache. The cache also distinguishes the file extension.
- `model_geometry` reports closed bodies made of several material groups (for example OBJ) as watertight.
- A full disk during ZIP extraction is reported as a server error, not as a bad archive. Very large time settings no longer fire at once.
- `ops/monitoring/setup-monitoring.sh` starts only the monitoring container, and stops with an error instead of serving the password over plain HTTP when no certificate can be obtained.

### Deployment

- The container user has the fixed ids `999:999`. On a Linux host `input/`, `output/` and `configs/` must belong to it (see README).
- Behind a reverse proxy on the Docker host `TRUST_PROXY_CIDRS` must include the Docker network (see `.env.example`).

### Validation (v3.5.0)

- 44 old/new comparison cases: all outputs, print times, weights and prices equal to v3.3 (SLA `material_used_ml` varies by about 1 % between runs of PrusaSlicer itself, as before).
- `npm test` 98/98, Python 19/19, all 10 integration runners passed.

## v3.4.1 (2026-12-25)

### Fixed

- The material profile is found in any letter case. A request with `material=petg` was accepted and priced as PETG, but sliced with the base profile. It now gives the same result as `PETG`. Print time, material amount and price change for requests that used another letter case; exact names are unaffected.
- A material that was deleted and added again through the admin API (stored in upper case, for example `ABS-LIKE`) keeps its material profile.

### Validation (v3.4.1)

- Every material on every engine and the MK4 profile, exact and lower-case name: 15/15 pairs give the same time, weight and price. `npm test` 86/86, all integration runners passed.

## v3.4.0 (2026-12-25)

Security release. **Update every running instance and set a new `ADMIN_API_KEY` afterwards**: earlier versions could be made to run code from an uploaded file, and that code could read the environment of the service.

### Security

- CAD uploads are parsed only as the format the file claims to be. The converter environment and the slicer processes no longer receive `ADMIN_API_KEY` or any other service secret.
- ZIP uploads and 3MF containers are checked before a parser inflates them. The limits hold for the real content, not only for the declared sizes. File names from an archive never reach the file system.
- Mesh files cannot load external assets.
- One uploaded file can no longer exhaust the memory of the host: the container has a memory limit (`CONTAINER_MEMORY_LIMIT`, default `4g`), the geometry process has its own limit, and the kernel stops a slicer before the API.
- Field names of a multipart body are limited, so a tiny request can no longer block the service.
- IPv6 clients share one rate limit and queue quota per /64 network.
- `/ADMIN/...` in any letter case gets the same CORS rule as `/admin/...`.
- One strict Content-Security-Policy for all routes, Swagger UI included. Client-supplied values are cleaned before they are logged, and malformed uploads answer 400 instead of 500.
- The container runs with a read-only root file system; the application files belong to root. System packages are updated during the build, `pip` and the unused OrcaSlicer web resources are removed. Known critical findings of the image: 2 -> 0.
- `ops/monitoring/setup-monitoring.sh` no longer shows the password in the process list and has no example password.
- `minimatch` override raised to `^11.0.10` (GHSA-3924-r96c-gp9w).

### Performance

- The geometry steps of a request run in one Python process that is started in advance (`PYTHON_WARM_WORKERS`, default 1) instead of up to four processes. On the test machine a small PrusaSlicer request takes about 0.1 s instead of 0.7 s, with a preview 0.4 s instead of 1.2 s.
- The preview is rendered while the slicer runs.
- A request that is in the result cache is answered without waiting in the queue.
- Slicing results, print times, material amounts and prices are unchanged.

### Fixed

- Swagger UI: "Try it out" sent `0` for every optional number and always got `INVALID_SIZE_OPTIONS`.
- A nested `quantity` field answered 500 instead of `INVALID_QUANTITY`.
- Broken ZIP files and empty STEP/IGES files answered 500; they now get `INVALID_SOURCE_ARCHIVE` and `INVALID_SOURCE_GEOMETRY`.
- `docker stop` lets running requests and async jobs finish.
- The slicing test runners exit with an error code when a check fails.

### Changed

- Runtime moved from Node.js 24 to Node.js 26 LTS (Dockerfile NodeSource repository and CI).
- Python pins: `pillow` 12.3.0 -> 13.0.0 (security fixes), `trimesh` 4.11.5 -> 5.2.6, `numpy` 2.4.4 -> 2.5.5, `scipy` 1.17.1 -> 1.18.1, `lxml` 6.1.3 -> 6.2.1, `networkx` 3.4.2 -> 3.7. `numpy-stl` is removed, nothing used it.
- `helmet` 8.3.0 -> 9.0.0. `package.json` denies the `@scarf/scarf` install script (usage telemetry pulled in by Swagger UI).
- A multipart body may have at most 100 text fields of 64 KB each. `X-Request-Id` values with spaces or more than 128 characters are replaced.
- The legacy `app/config/pricing.json` is no longer read; prices live in `configs/pricing.json`.
- Slicer differences live in one strategy object per engine (`app/services/slice/engine.js`). Unused modules, duplicate runtime folders and stale documentation are removed.
- CI also runs the Python unit tests, with a read-only token.

### Validation (v3.4.0)

- `npm test` 85/85, Python unit tests 15/15.
- Against the rebuilt Docker image with a read-only root file system: `full_api_test_runner` 21/21, the Orca, Prusa FDM and SLA runners 7/7 each, `invalid_geometry` 5/5, `unsupported_upload` 2/2, `pricing_cycle` 12/12, `queue_concurrency` 3/3, admin output and rate-limit runners passed.
- 44 slicing scenarios on v3.3.0 and v3.4.0, alternating: all 43 output files have the same content, and all sizes, print times and prices are the same. Only the SLA `material_used_ml` varies by about 1 %, on both versions and between two runs of the same version, because PrusaSlicer itself does not repeat it exactly. Total time 71.4 s -> 48.5 s.

## v3.3.0 (2026-11-27)

### Added

- `model_geometry` in every slice response, describing the final (oriented and transformed) model: `volume_cm3` (`null` for non-watertight meshes), `surface_area_cm2`, `is_watertight`, `triangle_count`. The printed mass remains `stats.material_used_g`.
- PNG preview: the new request option `includePreview` (default `false`, `INVALID_INCLUDE_PREVIEW`) adds `preview: {format, width, height, data_base64}`. It is a 512×512 isometric shaded render of the model exactly as sliced.
  - Rendering lives in the new `app/preview_render.py`: Pillow painter's algorithm with vertex-clustering LOD above 40k faces, no OpenGL needed. It runs through the new `preprocess.py preview` mode.
  - A rendering failure never fails the slice.
  - New dependency: `pillow==12.3.0`.
- New printer profiles, all generated from the official presets of the bundled slicer versions:
  - Original Prusa MK4 (Input Shaper, 0.4 mm, 250×210×220): `configs/prusa/MK4_FDM_0.1mm.ini`, `MK4_FDM_0.2mm.ini` and `MK4_FDM_0.3mm.ini`, from the PrusaSlicer 2.8.1 printer, print and filament presets. `binary_gcode` is off and thumbnails are disabled for headless parsing.
  - MK4 material overlays `configs/prusa/materials/MK4_FDM_<MAT>.ini`, from `Generic PLA|PETG @PGIS` and `Generic ABS|FLEX @MK4`. They are selected automatically through the profile-name prefix.
  - Bambu Lab A1 (256³) and A1 mini (180³): `configs/orca/Bambu_A1_0.4_nozzle.json` and `Bambu_A1_mini_0.4_nozzle.json`, from the OrcaSlicer 2.3.1 BBL machine presets. They are added to `compatible_printers` of the default process profiles.
  - Bambu's `time_lapse_gcode` and `change_filament_gcode` are removed from the A1 profiles. Those blocks reset E (`G92 E0`) every layer, which corrupted Orca's absolute-E output for local presets: about 29× the real filament amount and a doubled print time.

### Changed

- `resolveMaterialOverlayPath` accepts an optional printer prefix (`resolvePrinterProfilePrefix`), so printer-specific overlays win over the generic ones. The result cache key includes the chosen overlay file.
- Option parsing: `autoOrient` and `includePreview` share one boolean-flag parser.

### Validation (v3.3.0)

- Against the rebuilt Docker image:
  - MK4 PLA/PETG/TPU at 0.2 mm, PLA at 0.1 mm and ABS at 0.3 mm.
  - A1 PLA at 0.2 and 0.3 mm, and A1 mini PETG at 0.2 mm. All realistic: about 8.6 g of PLA for the 13.6 cm³ test part.
  - Preview and geometry for FDM (scaled ×1.5) and SLA.
- `full_api_test_runner` 21/21, `invalid_geometry` 5/5, `npm test` 46/46.

## v3.2.1 (2026-11-27)

### Fixed

- Material overlays now use the official slicer presets instead of approximate values:
  - Prusa FDM (`configs/prusa/materials/FDM_*.ini`) takes its values from PrusaSlicer 2.8.1 `[filament:Generic PLA|PETG|ABS|FLEX]` (TPU maps to Generic FLEX). Notable changes: TPU `filament_max_volumetric_speed` 3.2 -> 1.2 and `cooling = 0`, with the earlier non-preset print-speed overrides removed; ABS 12 -> 11 mm³/s, bed 110 °C; PETG first layer 230 °C, bed 90/85 °C; PLA 210/215 °C, `fan_below_layer_time` 100.
  - Prusa SLA (`configs/prusa/materials/SLA_*`) takes its values from the SL1S presets `Prusament Resin Tough Prusa Orange` (ABS-Like) and `Prusament Resin Flex80 Black` (Flexible). Exposure times are 1.8/2.0 s and 2.6/3.0 s, the initial exposure is 25 s, and Flexible gets `material_print_speed = slow`.
  - Orca (`configs/orca/materials/FDM_*.json`) takes its values from OrcaSlicer 2.3.1 BBL `Generic PLA|PETG|ABS|TPU`, all compatible with the P1S 0.4 nozzle. This covers nozzle and plate temperatures, volumetric speeds, fan settings and the cooling layer times.
- Behaviour change: print times and therefore prices change for every non-default material. The largest change is Prusa TPU, which is now considerably slower because of the official 1.2 mm³/s volumetric limit.

### Validation (v3.2.1)

- Material matrix against the rebuilt Docker image: 14/14 combinations succeeded with `print_time_source=slicer`. These were PLA, PETG, ABS and TPU on both Prusa and Orca, and Standard, ABS-Like and Flexible SLA resins at 0.05 and 0.025 mm.
- `full_api_test_runner` 21/21 and `npm test` 39/39.

## v3.2.0 (2026-11-27)

### Added

- Pricing by material and setup fee: optional `materialCost` (HUF per gram for FDM, per ml for SLA) and `setupFee` sections in `pricing.json`. Price = `ceil((setupFee + quantity * (max(hours, 0.25) * hourlyRate + material * materialCostPerUnit)) / 10) * 10`. Old pricing files with no new settings produce exactly the same prices as before. New request field `quantity` (1..1000, `INVALID_QUANTITY`); the response now includes `quantity` and `price_breakdown`. Admin API: optional `materialCostPerUnit` on `POST /pricing/FDM|SLA` and `PATCH /pricing/:technology/:material`, and the new `PUT /pricing/:technology/setup-fee`.
- Async slice jobs: `POST /prusa/slice/jobs`, `POST /orca/slice/jobs` (202 + `jobId`) and `GET /slice/jobs/:jobId` (rate-limited polling; `INVALID_JOB_ID`, `JOB_NOT_FOUND`, `JOB_STORE_FULL`, `JOB_POLL_RATE_LIMIT_EXCEEDED`). The sync endpoints are unchanged.
- Result cache (LRU + TTL) keyed by the file hash, the slicing options and the profile files; `quantity` is not part of the key. Responses include `cache_hit`, and the price is recalculated on every cache hit.
- Admin `GET /metrics` in Prometheus text format (queue, slices, durations, cache, jobs).
- Output retention: old `.gcode`/`.sl1` files, stale Orca output directories and leftover upload temp files are cleaned up periodically.
- New request option `autoOrient` (default true; `INVALID_AUTO_ORIENT`).
- New stats fields: `print_time_source`, `material_used_g`, `material_used_ml`.
- Material profile overlays: `configs/prusa/materials/` and `configs/orca/materials/` (filament JSON via `--load-filaments`). Each material is now sliced with its own settings instead of the PLA profile.
- Node unit test suite: `tests/unit/` (39 tests, `npm test`), also run in CI.
- New env keys: `JOB_RESULT_TTL_MS`, `JOB_MAX_ENTRIES`, `JOB_POLL_RATE_LIMIT_WINDOW_MS`, `JOB_POLL_RATE_LIMIT_MAX_REQUESTS`, `SLICE_RESULT_CACHE_TTL_MS`, `SLICE_RESULT_CACHE_MAX_ENTRIES`, `OUTPUT_RETENTION_HOURS`, `UPLOAD_TEMP_RETENTION_MINUTES`, `OUTPUT_CLEANUP_INTERVAL_MS`.

### Changed

- SLA print time and resin usage now come from the real `printTime` / `usedMaterial` values in the `.sl1` `config.ini`; the per-layer heuristic is only a fallback.
- FDM print time prefers the slicer's seconds-accurate time comments over `M73` (minute resolution). Only the first and last 256 KB of the G-code are read.
- Preprocessing: the new `app/preprocess.py` handles loading, orientation and transform in at most 2 Python processes per request. Dimensions come from trimesh, so `prusa-slicer --info` is no longer called.
- Orientation scoring now accounts for overhangs (support area). Orca no longer re-orients the model (`--orient 0`).
- Prusa `--center` is computed from the profile's `bed_shape` (previously hardcoded `100,100`). The FDM profiles and the fallback build volume are aligned to 256x256x256.
- CAD conversion uses curvature-adaptive meshing scaled to the part size; OCC healing options are explicitly off.
- The queue capacity check now runs before the upload, so a full queue returns `SLICE_QUEUE_FULL` / `SLICE_QUEUE_CLIENT_LIMIT` before the file is received.
- `requirements.txt` pins exact versions.
- Behaviour change: print times for TPU, PETG and ABS differ from before because each material now uses its own profile. The 0.1/0.3 mm FDM profiles now allow models up to 256 mm (previously 220 mm).

### Fixed

- After the merge, PLY input was being sent to the CAD converter; it now goes through the mesh path again (`INVALID_SOURCE_GEOMETRY` for corrupt PLY files).
- An empty STL keeps returning 422 `MODEL_DIMENSIONS_UNAVAILABLE`.

### Validation (v3.2.0)

- Rebuilt the Docker image and ran all runners green: `full_api_test_runner` (21/21: Prusa FDM, Prusa SLA, Orca FDM with STL/OBJ/3MF/PLY/ZIP/STEP inputs), `unsupported_upload` (2/2), `invalid_geometry` (5/5), `pricing_cycle` (12/12), `admin_output_files`, `rate_limit_regression`, `queue_concurrency` (4/4), plus `npm test` (39/39).

### Dependencies

- Updated npm dependencies to their newest releases and raised the declared minimums to match: `dotenv` 18.0.1 -> 18.0.10, `express` 5.2.1 -> 5.3.0, `helmet` 8.1.0 -> 8.3.0, `multer` 2.0.2 -> 2.5.0, `cors` 2.8.5 -> 2.8.6, `swagger-ui-express` 5.0.0 -> 5.0.1, `yauzl` 3.2.0 -> 3.4.0.
- Upgraded `archiver` 7.0.1 -> 8.0.0 (major). The v8 package is ESM-only and exports named classes instead of a factory function; it loads through Node 24's `require(esm)`. `app/routes/system.routes.js` now uses `const { ZipArchive } = require('archiver')` and `new ZipArchive({ zlib: { level: 9 } })`. The streaming, abort, and error handling of `GET /admin/download/ALL` is unchanged.
- Added an npm `overrides` entry that pins `readdir-glob`'s `minimatch` to `^11.0.9`, because `archiver@8.0.0` still pulls `readdir-glob@3.0.0` with a vulnerable `minimatch@10`.
- `npm audit`: 8 advisories before this update (2 high: `body-parser` GHSA-27r3-jxmh-p828 and `multer` GHSA-q7qp-rjg7-q26m; 6 moderate: `glob`/`minimatch`/`archiver` chain and `qs`). It now reports 0. `pip-audit -r requirements.txt` reports no known vulnerabilities.

### CI/CD

- Removed the automatic VPS deployment. `.github/workflows/deploy.yml` ("CI and Deploy to VPS") became `.github/workflows/ci.yml` ("CI"). It keeps only the `validate` job (JavaScript and Python syntax checks on push to `main` and on manual dispatch). The `deploy` job is gone: the secret check, the `appleboy/ssh-action` SSH step, the remote `docker compose up -d --build`, and the `/health` probe. The workflow no longer reads the `SERVER_IP`, `SERVER_USER`, `SSH_PRIVATE_KEY`, or `SERVER_PORT` secrets. The deploy job had failed on every push since May 2026 because none of those secrets were configured.
- Earlier in this release cycle the deploy job got a `set -e` fix for the removed `script_stop` input and a secret check. Both went away with the job.
- Kept `Dockerfile`, `docker-compose.yml`, `docker-compose.dev.yml`, and `ops/monitoring/` unchanged: they still serve local runs, the integration test runners, and manual server setup.
- Rewrote the `CI/CD` sections of `CLAUDE.md` and `.claude/CLAUDE.md` to describe `ci.yml` as a validation-only workflow with no deployment and no repository secrets.

### Validation

- Built the Node 24 production image and ran these runners against it, all green: `full_api_prusa_fdm`, `full_api_orca_fdm`, `full_api_prusa_sl1`, `unsupported_upload`, `invalid_geometry`, `pricing_cycle`, `admin_output_files`, and `rate_limit_regression`. Also checked the `/admin/download/ALL` ZIP with Python's `zipfile.testzip()`.

### Removed

- Retired the dual-tool agentic asset set. Deleted `.github/agents/*` (7 agent definitions), `.github/skills/*` (4 skill packs), `.github/instructions/*` (5 Copilot instruction overlays), `.github/copilot-instructions.md`, `.claude/agents/*` (7 mirrored agent definitions), `.claude/skills/*` (4 mirrored skill packs), and `.claude/.mcp.template.json`. `.github/workflows/deploy.yml` is the only remaining `.github` asset, so CI/CD is unaffected: the workflow file itself, its triggers, its validation steps, and its deploy script are untouched.
- The mirrored-asset maintenance burden goes with them: guidance now lives only in the Markdown guides (`CLAUDE.md`, `.claude/CLAUDE.md`, `app/CLAUDE.md`, `configs/CLAUDE.md`, `tests/testing-scripts/CLAUDE.md`) plus the public `README.md` / `tests/README.md`.

### Documentation

- Rewrote the sections in `CLAUDE.md` and `.claude/CLAUDE.md` that referenced the removed assets: the Architecture Notice now lists only the Markdown guides as sync targets, the Skill Routing / Skill Packs and Agent Definitions sections are replaced by a standalone `Workflow Gates` section (same gates, phrased without agent delegation), the MCP template note became a `Local-Only Files` section, and both files gained a `CI/CD` section describing `.github/workflows/deploy.yml` as the only retained `.github` asset.
- Updated the documentation-synchronization bullet in `README.md`, which pointed at `.github/instructions/*`.
- Verified no file outside `CHANGELOG.md` history still references a deleted path or agent name.

### Notes

- The agentic-asset retirement changed no source file, test runner, dependency, or configuration key. The dependency and CI/CD changes above ship in the v3.2.0 release.

## v3.1.5 (2026-09-22)

### Dependencies

- Updated npm dependencies within their existing declared version ranges: `helmet` 8.1.0 -> 8.3.0, `multer` 2.1.1 -> 2.4.0, `yauzl` 3.3.0 -> 3.4.0. `cors` and `swagger-ui-express` were already at the newest version permitted by their existing ranges; only `package-lock.json` resolutions moved for those.
- Upgraded `express` 4.22.3 -> 5.2.1 (major). The only code change required was in `app/server.js`: the catch-all unknown-route handler `app.all('*', ...)` became `app.all('/*splat', ...)`, because Express 5's path-to-regexp v8 rejects a bare unnamed wildcard at route-registration time. Every other documented Express 5 breaking change was checked against this codebase and does not apply here: `req.query` is only ever read, never assigned; `req.body` is always defined because `express.json()`/`express.urlencoded()` are registered globally ahead of every route; `req.param()`, `app.del()`, legacy `res.sendfile()`, `res.redirect('back')`, and the removed two-argument/status-only forms of `res.send()`/`res.json()` are not used anywhere; `express.static()` is not used; every route parameter is a plain named `:param` (no optional `?` params); and the global error-handling middleware in `app/middleware/errorHandler.js` matches errors structurally rather than depending on Express-version-specific behavior. `multer` declares no `express` peer dependency; `swagger-ui-express` declares `peerDependencies.express: ">=4.0.0 || >=5.0.0-beta"`, explicitly admitting Express 5; `helmet` and `cors` are framework-agnostic and unaffected by the Express major.
- Upgraded `dotenv` 17.3.1 -> 18.0.1 (major). Evaluated against the documented v18 breaking changes: the new CLI, `.env.vault` support removal, and preload-flag removal are all unused by this app (only `require('dotenv').config()` with no arguments is called, in `app/server.js`); the fast-parser opt-in (`{ fast: true }`) is not enabled; default option values (`override`, `quiet`, `debug`, `encoding`, `path`) and parsing rules (quoting, backticks, multiline double-quoted values, `#` comments, no implicit variable expansion) are unchanged between 17.4.2 and 18.0.1. The one observed behavior change: the informational startup line (`injected env (N) from .env`) moved from stdout to stderr and dropped its rotating promotional tip suffix - confirmed harmless because nothing in this codebase parses its own stdout/stderr, and the reported variable count was identical (13) before and after.
- Evaluated `archiver` 7.0.1 -> 8.0.0 (major) and held it back: `archiver@8.0.0` declares `"type": "module"` with a single `"./index.js"` export and no `require` condition, i.e. it is ESM-only, while `app/routes/system.routes.js` loads it via `const archiver = require('archiver')` and `package.json` declares no `"type": "module"` (this is a CommonJS project). `require()` of an ESM-only package only works starting Node 22.12 (`require(esm)`); the pinned production runtime is Node 20, so archiver 8 would crash the container at boot with `ERR_REQUIRE_ESM` despite passing a boot smoke on this machine's newer local Node. Kept at `^7.0.1`.
- `npm audit --omit=dev`: 4 advisories before this update (1 low, 1 moderate, 2 high, all `fixAvailable` via the in-range/major bumps above) now report 0.

### Docker and Supply Chain

- Moved the production container runtime from Node.js 20 (end-of-life 2026-04-30) to Node.js 24 LTS: `Dockerfile`'s NodeSource repository line changed from `node_20.x` to `node_24.x` in both the `builder` and final runtime stages. The built runtime image resolves to Node.js `24.21.0` (via `node -v` inside the container). Ubuntu 24.04, Python 3.12, and the pinned PrusaSlicer 2.8.1 / OrcaSlicer 2.3.1 AppImages and their SHA256 checksums are unchanged.
- Updated `.github/workflows/deploy.yml` to match: `actions/setup-node`'s `node-version` `'20'` -> `'24'`. Also bumped GitHub Action majors to the newest stable tag of each, verified via `git ls-remote --tags` on 2026-09-19: `actions/checkout` v4 -> v7, `actions/setup-node` v4 -> v7, `actions/setup-python` v5 -> v7, and `appleboy/ssh-action` v1.0.0 -> v1.2.5 (newest stable release within the v1 line; no v2+ major line exists for this action). Secrets, the deploy script, and the `concurrency` block are unchanged.
- Re-evaluated `archiver` 7.0.1 -> 8.0.0 now that the runtime can `require()` an ESM-only package (Node's `require(esm)` support, available since 22.12). Built the real Node 24 image and booted it: startup itself is clean, with no `ERR_REQUIRE_ESM`. However `GET /admin/download/ALL` (the only route using `archiver`, in `app/routes/system.routes.js`) failed at request time with `TypeError: archiver is not a function`. Root cause, confirmed by inspecting the resolved package directly: `archiver@8.0.0`'s CommonJS-visible export is no longer a single callable zip-factory function but an object of named classes (`Archiver`, `JsonArchive`, `TarArchive`, `ZipArchive`) with no `default` either - a genuine breaking API redesign, not just an ESM-packaging detail, and one that a static `npm view`/`require()`-resolves check cannot reveal. Kept at `^7.0.1`; adopting 8.x would require rewriting the ZIP-building call site against the new API, which is out of scope for a runtime/dependency update.
- Re-ran `npm outdated` against the Node 24-adopted tree: `archiver` remains the only outdated direct dependency (latest `8.0.0`, held back per above). Every other direct dependency (`cors`, `dotenv`, `express`, `helmet`, `multer`, `swagger-ui-express`, `yauzl`) is already at its newest published version, so the Node 24 runtime does not unblock anything else.
- Synced the Node.js version mentioned in `.claude/agents/docker-specialist.md` and its `.github/agents/docker-specialist.md` mirror ("20.x from NodeSource" -> "24.x from NodeSource").

### Fixed

- Corrupted model uploads now fail fast with a client error instead of a generic server error. `isSourceGeometryError()` in `app/services/slice/errors.js` only matched a fixed list of converter output hints, none of which covered the messages the converters actually emit for unreadable input, so every corrupted CAD/mesh upload fell through to `500` / `INTERNAL_PROCESSING_ERROR`. Reproduced against the Docker runtime with corrupted `.step`, `.obj`, `.3mf`, and `.ply` uploads (all `500` before the fix, all `400` / `INVALID_SOURCE_GEOMETRY` after). Root cause detail: `runCommand()` sets `error.stderr = stderr || stdout`, so when gmsh writes to stderr (`Error   : Could not read file '<path>'`) the Python converter's own stdout message never reaches the classifier; the hint list now covers both streams. Added hints: `could not read file`, `is not a valid cad file`, `could not convert this cad file`, `invalid mesh file`, `does not contain mesh geometry`, `could not convert this mesh file`. The `failedConverter` guard is unchanged, so matching is still restricted to `cad2stl.py` / `mesh2stl.py` failures and cannot reclassify unrelated internal errors. Verified that a valid `Camera.step` upload still returns `200` and that an empty STL still returns its existing `422` / `MODEL_DIMENSIONS_UNAVAILABLE` (that path never reaches a converter and is unchanged).

### Added (Tests)

- `tests/testing-scripts/slicing/invalid_geometry_test_runner.py` — focused regression runner for the fail-fast geometry policy. Generates corrupted STEP/OBJ/3MF/PLY uploads (expect `400` / `INVALID_SOURCE_GEOMETRY`) and an empty STL (expect `422` / `MODEL_DIMENSIONS_UNAVAILABLE`), reuses the shared `common/` helpers and the bounded 429-retry pattern of `unsupported_upload_test_runner.py`, and writes `results/invalid_geometry_test_result.md`.

### Validation

- Verified every adopted dependency's `engines.node` admits Node 20 (the pinned production runtime), plus a full recursive `node_modules/**/package.json` scan (108 packages declaring `engines.node`, all admitting `20.20.2`) using npm's own bundled `semver` module.
- Verified `node --check` on every `app/**/*.js` file (32 files) and a clean `npm ci --omit=dev --ignore-scripts` install matching the Dockerfile's install step.
- Verified the Express 5 upgrade with a local boot smoke (no Docker): booted the API on a loopback port before and after the upgrade and compared `GET /health`, `GET /docs`, `GET /openapi.json`, `GET /pricing`, an unknown route, `GET`/`PATCH`/`DELETE` against every parameterized and admin-protected route without credentials, a CORS preflight `OPTIONS` request, and a malformed-JSON request body — all thirteen probes returned identical status codes and response bodies before and after, with no deprecation warnings or errors in server output. Repeated the identical thirteen-probe boot smoke for the `dotenv` 18 upgrade (stdout and stderr captured separately this time) with the same result: byte-for-byte identical status codes and bodies, and the only stdout/stderr difference was the expected relocated startup line described above.
- Scanned the final installed tree for ESM-only packages that a `require()` on the boot path would fail to load under Node 20: exactly 5 (`ansi-regex@6.3.0`, `ansi-styles@6.2.3`, `string-width@5.1.2`, `strip-ansi@7.2.0`, `wrap-ansi@8.1.0`), all already present with the same identity in the pre-upgrade lockfile (transitive siblings of `archiver@7`'s own dependency chain that ship pre-built CommonJS-safe `*-cjs` aliases for anything that actually `require()`s them) - no new ESM-only package was introduced by this update.
- Verified the Node 24 runtime move for real in Docker (not previously possible): built two images from clean `git archive` exports - never the working tree, so the owner's local-only files (`.env`, the real `configs/pricing.json`, `input/`, `output/`, `.venv/`) never entered an image - one from this repository's previous state (Node 20) and one from the Node-24 work tree, each with a throwaway test `configs/pricing.json` seeded from the tracked `configs/pricing.example.json` schema and a random test `ADMIN_API_KEY`. Ran an identical verification matrix against both, published on loopback-only test ports:
  - Both containers reach Docker `healthy` status within 10 seconds of starting; `node -v`, `python3 -V`, `prusa-slicer --help`, and `orca-slicer --help` all run correctly as the non-root `slicer` user (`id` reports `uid=999(slicer)`).
  - `GET /health` (200), the Swagger UI route (`/docs` -> 301 -> 200), `GET /openapi.json` (200), `GET /pricing` (200), an unknown route (404 `ROUTE_NOT_FOUND`), every admin/parameterized route without credentials (401), the same routes with the test key (2xx), the admin pricing create/PATCH/delete cycle, the root redirect (302), a CORS preflight (204), and a malformed-JSON body (400) all matched between the two images.
  - Ran one real slicing request per supported technology (FDM via PrusaSlicer, FDM via OrcaSlicer, SLA via PrusaSlicer) against both images with a generated 20 mm binary STL cube and diffed the full JSON responses: identical on every field (profiles, transform, build-volume limits, print time, material usage, price) once the two images' independently generated output filenames/timestamps are set aside - those never appear inside the slice response body itself. The generated `.gcode`/`.sl1` files were byte-identical in size between Node 20 and Node 24 (290461, 348312, and 161211 bytes).
  - Downloaded the `/admin/download/ALL` ZIP bulk export from both images and listed it with `python -m zipfile -l`: both contain the same three files at the same sizes; total archive size differs by 1 byte (93039 vs 93038 bytes), consistent with ZIP local-header timestamp encoding rather than a functional difference.
  - `docker logs` on the Node 24 container contain no deprecation warnings, no `ExperimentalWarning`, and no stack traces; a line-by-line diff against the Node 20 container's logs differs only in random upload hashes, PIDs, thread addresses, requestIds, and timestamps.
  - This also supplies evidence that was missing after the previous update: the Express 5 / dotenv 18 state introduced above had never been booted under any Node runtime inside a real Docker container (only via a local `node` process). The Node 20 (`pre_sha`) image built and passed this same matrix cleanly, closing that gap.
- Ran the full Python regression set against the Docker runtime (`docker compose up -d slicer-api`, image rebuilt from this work tree) after the geometry fix: `full_api_test_runner.py` 21/21 (Orca FDM 7/7, Prusa FDM 7/7, Prusa SL1 7/7, including the expected `422` / `MODEL_OUT_OF_PRINTER_BOUNDS` SLA bounds rejection), `invalid_geometry_test_runner.py` 5/5, `unsupported_upload_test_runner.py` 2/2, `pricing_cycle_test_runner.py` 12/12, `admin_output_files_test_runner.py` pass, `queue_concurrency_test_runner.py --count 5` 5/5 with staggered completion confirming serialized queue processing, and `rate_limit_regression_test_runner.py` pass (slice limiter first `429` at attempt 6 with `RATE_LIMIT_EXCEEDED`, admin limiter first `429` at attempt 31 with `ADMIN_RATE_LIMIT_EXCEEDED`, both carrying `Retry-After` and `retryAfterSeconds`). Reports written to `tests/testing-scripts/results/`.
- Verified the remaining endpoints by hand against the same runtime: `GET /` (302 to `/docs`), `GET /docs` (Swagger UI renders and lists the Pricing/Slicing/Admin operations), `GET /openapi.json`, `GET /health`, `GET /health/detailed` (all subsystems `OK`, Python 3.12.3, both slicer config paths present), unknown route (`404` / `ROUTE_NOT_FOUND`), admin endpoints without and with a wrong `x-api-key` (`401`), and the slice option guards (`NO_FILE_UPLOADED`, `UNEXPECTED_FILE_FIELD`, `INVALID_LAYER_HEIGHT_FOR_ENGINE`, `INVALID_MATERIAL_FOR_TECHNOLOGY`, `MATERIAL_TECHNOLOGY_MISMATCH`, `INVALID_PROFILE_NAME` for a path-traversal profile name, `CONFLICTING_SIZE_OPTIONS`, `INVALID_SIZE_OPTIONS`, `INVALID_SIZE_UNIT`, `INVALID_ROTATION_OPTIONS`, and `422` / `MODEL_OUT_OF_PRINTER_BOUNDS` for an oversized scale).
- Verified `GET /admin/download/:fileName` guards on a throwaway container with an isolated output directory: single-file download `200`, missing file `404` / `OUTPUT_FILE_NOT_FOUND`, non-allowlisted extension `400` / `INVALID_OUTPUT_FILE`, encoded traversal attempts (`..%2F..%2Fetc%2Fpasswd`, `%2e%2e%2f%2e%2e%2fpackage.json`) and nested paths all `400` / `INVALID_OUTPUT_FILE`, and `GET /admin/download/ALL` `200` streaming a valid ZIP whose entries matched the directory listing (the repository's own `output/` directory holds 183 artifacts and therefore legitimately returns `413` against the configured bulk limits).

### Documentation

- Updated the README Express badge from `4.18.2` to `5.2.1` to match the upgraded dependency.
- Updated the README Node.js badge from `20.20.2` to `24.21.0` to match the new runtime, using the exact version the built image reports via `node -v`.
- Bumped package and OpenAPI metadata from `3.1.4` to `3.1.5` (`package.json`, `package-lock.json`, `app/docs/swagger-docs.js`); `GET /openapi.json` and the Swagger UI header now report `3.1.5`.
- Registered the new invalid-geometry runner across the mirrored documentation set (`CLAUDE.md`, `.claude/CLAUDE.md`, `.github/copilot-instructions.md`, `.github/instructions/testing-scripts.instructions.md`, `tests/testing-scripts/CLAUDE.md`, `tests/README.md`, both `test-engineer` agent definitions, and both `testing` skill packs).

### Notes

- The dependency updates and the Node 24 runtime move in this release carry no behavior change of their own: both were verified to produce byte-for-byte identical API responses. They ship here bundled with the release rather than as a standalone version bump, matching every prior version in this project's history (`v2.0.0` through `v3.1.4`), where dependency work always shipped inside a feature, security, or behavioral release.
- The geometry error-classification fix **is** a client-visible behavior change (`500` / `INTERNAL_PROCESSING_ERROR` -> `400` / `INVALID_SOURCE_GEOMETRY` for corrupted uploads), and it is what makes this a versioned patch release. Clients that treated a corrupted upload as a retryable server error must now treat it as a permanent client error; no successful-slice response shape changed.

## v3.1.4 (2026-05-14)

### Added

- Added `tests/testing-scripts/slicing/unsupported_upload_test_runner.py` to verify former 2D artwork uploads are rejected with stable error codes for both direct upload and ZIP archive paths.
- Kept `scipy` as an explicit Python dependency because stable-pose orientation for supported 3D models depends on it; this preserves post-orientation build-volume validation after removing the former broad `trimesh[easy]` dependency set.

### Removed

- Removed image-to-STL and vector-to-STL slicing support from the public upload pipeline.
  - Deleted the former 2D-to-3D converter scripts and removed raster/vector extensions from upload, ZIP extraction, test discovery, Docker, and CI validation paths.
  - Removed the conversion-specific request option and matching environment configuration because they only applied to the former 2D artwork workflow.
  - Reason: the API is now intentionally model-focused. Accepting 2D artwork as printable geometry created a different product workflow with ambiguous geometry expectations, higher conversion dependency surface, and weaker alignment with the fail-fast model-fidelity policy. Users should upload explicit 3D/CAD source geometry instead.

### Fixed

- Hardened `/admin/download/ALL` by enforcing `MAX_ZIP_ENTRIES` and `MAX_ZIP_UNCOMPRESSED_BYTES` before ZIP streaming begins.
- Corrected admin output listing to reuse the same validated output-file path, symlink, extension, and realpath checks as downloads.
- Updated the admin output test runner to accept HTTP `413` with `BULK_DOWNLOAD_LIMIT_EXCEEDED` when the current output set exceeds configured bulk ZIP limits.
- Updated the full API slice matrix to treat explicitly declared fail-fast geometry/bounds rejections as passing behavior when the status and `errorCode` match exactly.
- Clarified the queue concurrency report so client start-order matching is informational and staggered completion remains the black-box queue serialization signal.
- Aligned `package-lock.json` root metadata with `package.json` and corrected the package `main` entry to `app/server.js`.

### Changed

- Added `app/services/admin-output.service.js` to keep admin output listing/download validation outside route handlers.
- Updated `MAX_ZIP_ENTRIES` default to `500` across runtime constants and `.env.example`, matching the documented bulk export default.
- Bumped package and OpenAPI metadata to `3.1.4`.
- Refined README markdown formatting, endpoint listing, ZIP upload wording, and admin `ALL` bulk-limit documentation.

### Agentic Workflow

- Added explicit tool allowlists to mirrored `.github/agents/*` and `.claude/agents/*` agent definitions.
- Improved orchestrator workflow gates for fast validation, quality review, scoped test selection, docs-sync, and release/tag sequencing.
- Added `.claude/.mcp.template.json` as a credential-free optional Docker MCP template and ignored local `.claude/.mcp.json`.
- Synchronized mirrored skills and docs-sync guidance for agent/skill/MCP workflow assets.

### Validation

- `node --check` passed for all `app/**/*.js` files.
- `python -m py_compile` passed for all `app/**/*.py` and `tests/testing-scripts/**/*.py` files.
- `npm audit --audit-level=high` reported 0 vulnerabilities.
- Docker Compose rebuild completed and `GET /health` returned HTTP 200.
- Pricing, admin output, queue concurrency, rate-limit regression, and full API slicing runners were refreshed with current markdown reports.
- Full API split suite passed 24/24 expected outcomes, including the expected Prusa SLA `MODEL_OUT_OF_PRINTER_BOUNDS` fail-fast rejection for `direct/Creeper.stl`.

## v3.1.3 (2026-05-01)

### Added

- Added `/admin/download/ALL` special token support for ZIP bulk download of all generated output files.
  - Streams a ZIP archive via `archiver` (v7.0.1) added as new runtime dependency.
  - Preserves the same extension allowlist, path containment, symlink, and realpath safety checks as single-file download.
  - Returns `application/zip` content-type with a timestamped `output-files-<timestamp>.zip` filename.
  - Enforces `MAX_ZIP_ENTRIES` and `MAX_ZIP_UNCOMPRESSED_BYTES` limits to prevent resource exhaustion.
  - Added `MAX_ZIP_ENTRIES` and `MAX_ZIP_UNCOMPRESSED_BYTES` environment keys (defaults: 500 entries / 500 MB).

### Changed

- Reorganized test runners from flat `tests/testing-scripts/` layout into domain-specific subdirectories:
  - `tests/testing-scripts/slicing/` — full suite wrapper and engine-specific matrix runners
  - `tests/testing-scripts/admin/` — admin output listing and download tests
  - `tests/testing-scripts/pricing/` — pricing lifecycle tests
  - `tests/testing-scripts/queue/` — queue concurrency tests
  - `tests/testing-scripts/rate_limit/` — rate-limit regression tests
- Extracted `resolveOutputDirectoryPaths()` and `resolveValidatedOutputFile()` helpers in `app/routes/system.routes.js` to reduce inline path-validation duplication.
- Updated OpenAPI definition in `app/docs/swagger-docs.js` to document ALL token behavior, dual content-type response, and fileName parameter description.
- Updated version metadata to `3.1.3` in project manifests and OpenAPI definition.

### Added (Tests)

- Extended `tests/testing-scripts/admin/admin_output_files_test_runner.py` with ALL-token download checks:
  - Unauthorized access to `/admin/download/ALL` is rejected (401/503).
  - Authorized access returns 200 ZIP when output files exist, or 404 when empty.
- Added new focused runner `tests/testing-scripts/rate_limit/rate_limit_regression_test_runner.py`:
  - Probes `/admin/download/ALL` until 429 and validates `ADMIN_RATE_LIMIT_EXCEEDED` + `Retry-After` semantics.
  - Probes `/prusa/slice` until 429 and validates `RATE_LIMIT_EXCEEDED` + `Retry-After` semantics.
  - Reads rate-limit configuration from `.env` with environment defaults as fallback.

### Documentation

- Synced all instruction and guidance files with new paths and ALL-token security rules:
  - `CLAUDE.md`, `.claude/CLAUDE.md`, `.github/copilot-instructions.md`
  - `.github/instructions/repository.instructions.md`, `.github/instructions/app.instructions.md`
  - `.github/instructions/testing-scripts.instructions.md`
  - `app/CLAUDE.md`, `tests/testing-scripts/CLAUDE.md`
  - Both `SKILL.md` testing mirrors and both `test-engineer.md` agent definitions
  - `README.md` — added `/admin/download/:fileName` section with ALL token docs and curl examples

## v3.1.2 (2026-04-30)

### Added

- Added adaptive slice rate limiting with token-bucket behavior to better support short legitimate request bursts while preserving VPS protection limits.
- Added configurable `SLICE_RATE_LIMIT_BURST_CAPACITY` (default `5`) to tune burst handling independently from per-window request limits.
- Added `quality-architect` agent in both agent registries:
  - `.github/agents/quality-architect.md`
  - `.claude/agents/quality-architect.md`
- Added mirrored best-practice quality workflow skill:
  - `.github/skills/best-practice/SKILL.md`
  - `.claude/skills/best-practice/SKILL.md`

### Changed

- Refactored `app/middleware/rateLimit.js` to a class-based OOP design with separated limiter strategies:
  - `FixedWindowRateLimiter` for admin controls
  - `TokenBucketRateLimiter` for slice controls
  - shared middleware wrapper with stable 429 payload contract
- Renamed the mirrored quality skill to `best-practice` and rewrote mirrored skill files as operational playbooks (workflow, guardrails, validation checklists).
- Refactored `app/services/slice/queue.js` to use typed queue-domain errors with centralized queue-to-HTTP mapping metadata (replacing prefix-string control flow).
- Extracted slice success payload composition from `app/services/slice.service.js` into `app/services/slice/response.js` with strategy-style profile and pricing mappers.
- Decomposed `processSlice` in `app/services/slice.service.js` into smaller stage helpers for request parsing, output target resolution, profile resolution, model preparation, and slicer execution.
- Refactored `app/middleware/errorHandler.js` from condition-heavy branching to declarative known-error strategy rules with stable response mapping.
- Refactored `app/routes/pricing.routes.js` by extracting shared technology/material/price validators and persistence helpers to reduce duplicated route control flow.
- Refactored `app/services/pricing.service.js` into a facade delegating persistence to `app/services/pricing/repository.js` and domain/material logic to `app/services/pricing/catalog.js`.
- Preserved public pricing service API contracts for route and slicer modules while introducing explicit repository/catalog boundaries.
- Updated orchestration docs to include the new quality-focused phase between tests and final documentation sync.
- Updated version metadata to `3.1.2` in project manifests and OpenAPI definition.

### Fixed

- `app/server.js`: hardened trust-proxy fallback behavior to avoid risky forwarded-header trust when CIDRs are not configured.
- `app/services/slice.service.js`: ensured temp upload cleanup on invalid option parsing failures.
- `app/services/slice/options.js`: corrected technology-aware default material selection for SLA/FDM paths.

### Documentation

- Synced core instruction files and mirrored guidance (`CLAUDE.md`, `.claude/CLAUDE.md`, `.github/copilot-instructions.md`) with:
  - new quality agent/skill references
  - updated environment key list including burst capacity
  - refreshed synchronization metadata

## v3.1.1 (2026-04-21)

### Security Hardening

- Added dedicated admin endpoint throttling (`ADMIN_RATE_LIMIT_EXCEEDED`) and applied it across all admin-protected routes.
- Hardened admin artifact download path in `app/routes/system.routes.js`:
  - strict extension allowlist (`.gcode`, `.sl1`)
  - parent-path containment checks
  - `lstat` non-symlink target enforcement
  - `realpath` containment verification
- Strengthened forwarded-header trust model:
  - Express trust-proxy now resolved via `TRUST_PROXY` + `TRUST_PROXY_CIDRS`
  - client IP resolution normalized and delegated to Express trust-proxy behavior
- Added request correlation support with propagated `X-Request-Id` and requestId-aware admin/security logs.

### Runtime and Queue Controls

- Added per-client queue fairness cap (`MAX_SLICE_QUEUE_PER_IP`) to prevent single-client queue monopolization.
- Added explicit queue error mapping for client cap violations (`SLICE_QUEUE_CLIENT_LIMIT`, HTTP 429).
- Preserved bounded FIFO behavior with wait-time expiration (`SLICE_QUEUE_TIMEOUT`) and queue-cap protection (`SLICE_QUEUE_FULL`).
- Added configurable admin rate-limit defaults and env controls:
  - `ADMIN_RATE_LIMIT_WINDOW_MS`
  - `ADMIN_RATE_LIMIT_MAX_REQUESTS`

### Python Execution Safety

- Introduced centralized Python runtime resolver in `app/config/python.js`.
- Enforced absolute-path validation when `PYTHON_EXECUTABLE` is set.
- Added safe fallback lookup via `VIRTUAL_ENV` and trusted absolute runtime paths.
- Updated all converter/orientation/transform subprocess calls to use validated `PYTHON_EXECUTABLE`.

### Request Validation

- Added a bounded validation guard for the legacy conversion option parser.

### Docker and Supply Chain

- Added SHA256 verification for downloaded PrusaSlicer and OrcaSlicer AppImages during Docker build.

### Documentation

- Completed full documentation synchronization across:
  - `CLAUDE.md`, `.claude/CLAUDE.md`, `.github/copilot-instructions.md`
  - folder-local guides (`app/CLAUDE.md`, `configs/CLAUDE.md`, `tests/testing-scripts/CLAUDE.md`)
  - instruction overlays in `.github/instructions/*`
- Expanded `README.md` with:
  - detailed `app/*.js` module map
  - queue/rate-limit response semantics by HTTP status
  - consolidated security/runtime change snapshot

### Validation

- Docker-first verification completed against running compose environment.
- Integration test evidence (reports under `tests/testing-scripts/results/`):
  - `pricing_cycle_test_result.md`: 12/12 success
  - `admin_output_files_test_result.md`: pass
  - `queue_concurrency_test_result.md`: 4/4 success

## v3.1.0 (2026-04-08)

### Security Hardening

- **Shell command injection prevention:** Replaced `child_process.exec()` with `child_process.execFile()` across all command execution paths. Python converter/orientation/transform calls, `prusa-slicer --info`, and slicer invocations now use argument arrays instead of string interpolation — eliminates shell injection via crafted filenames or parameters.
  - `app/services/slice/command.js` — core `runCommand()` signature changed from `(cmd: string)` to `(executable, args[])`
  - `app/services/slice/input-processing.js` — all 5 converter/orientation calls updated
  - `app/services/slice/transform.js` — `scale_model.py` call updated
  - `app/services/slice/model-stats.js` — `prusa-slicer --info` call updated
  - `app/services/slice/engine.js` — `buildSlicerCommandArgs()` now returns `string[]` instead of concatenated string
  - `app/services/slice.service.js` — slicer invocation uses spread args

- **Timing-safe admin key comparison:** Admin API key verification in `app/middleware/requireAdmin.js` now uses `crypto.timingSafeEqual()` with fixed-length buffer handling to prevent timing side-channel attacks.

- **IP spoofing prevention:** `app/utils/client-ip.js` now only trusts `X-Forwarded-For` header when `TRUST_PROXY=true` is explicitly configured in environment. Default behavior ignores the header, preventing rate-limit bypass via header spoofing.

- **Rate-limit memory leak fix:** `app/middleware/rateLimit.js` now runs periodic cleanup (`setInterval` with `.unref()`) to evict expired IP buckets, preventing unbounded memory growth under sustained traffic.

- **Upload restriction hardening:** `app/routes/slice.routes.js` changed from `upload.any()` to `upload.single('choosenFile')` with a `fileFilter` that validates file extensions against the known-good set before writing to disk. Prevents arbitrary file field flooding and rejects unsupported formats at upload time.

- **Information disclosure fixes:**
  - `GET /health/detailed` now requires `requireAdmin` middleware — no longer publicly exposes queue state, Python version, or filesystem accessibility
  - Removed internal filesystem `path` fields from `/health/detailed` subsystem response (slicer paths, output directory path)
  - All 500 error responses in `app/routes/system.routes.js` now return generic messages and log details server-side only

- **Multer error handling hardening:** `app/middleware/errorHandler.js` now handles `LIMIT_UNEXPECTED_FILE` (returns 400 with `UNEXPECTED_FILE_FIELD`) and generic `MulterError` (returns 400 with `UPLOAD_ERROR`) instead of falling through as 500 Internal Server Error.

### Changed

- `GET /health/detailed` moved from public to admin-protected endpoint (requires `x-api-key` header)
- `app/services/slice.service.js` — `findUploadedModelFile()` updated for `req.file` (singular) API from `upload.single()`
- Added `TRUST_PROXY` to environment configuration keys across all instruction files

### Documentation

- Updated endpoint classification in all instruction/documentation files (15 files):
  - `README.md`, `CLAUDE.md`, `.claude/CLAUDE.md`, `.github/copilot-instructions.md`
  - `app/CLAUDE.md`, `.github/instructions/app.instructions.md`, `.github/instructions/repository.instructions.md`
  - `.claude/agents/js-developer.md`, `.github/agents/js-developer.md`
- Added security documentation to `README.md`: timing-safe auth, proxy trust, upload validation, rate-limit cleanup
- Updated `VPS settings.md`: added `TRUST_PROXY=true` to `.env` guide, added `X-Forwarded-For` and `X-Forwarded-Proto` proxy headers to Nginx config
- Updated `app/CLAUDE.md`: errorHandler middleware entry, client-ip TRUST_PROXY note, /health/detailed admin note

## v3.0.5 (2026-04-08)

### Added

- Added agentic orchestration workflow with 6 specialized agent definitions:
  - `orchestrator` — plans multi-domain tasks and delegates to parallel sub-agents
  - `js-developer` — owns Node.js + Express code in `app/`
  - `python-developer` — owns Python converters, orientation, and scaling scripts
  - `test-engineer` — owns Python integration test runners and report generation
  - `docs-syncer` — owns all documentation and instruction file synchronization
  - `docker-specialist` — owns Dockerfile, docker-compose, and container lifecycle
- Agent definitions mirrored in `.claude/agents/` and `.github/agents/`
- Added folder-local `CLAUDE.md` instruction files:
  - `app/CLAUDE.md` — app folder structure, endpoint behavior, local rules
  - `configs/CLAUDE.md` — config folder scope, safety constraints, related env keys
  - `tests/testing-scripts/CLAUDE.md` — test runner groups, shared helpers, reporting contract
- Added Copilot instruction overlays for folder-scoped context:
  - `.github/instructions/repository.instructions.md`
  - `.github/instructions/app.instructions.md`
  - `.github/instructions/configs.instructions.md`
  - `.github/instructions/testing-scripts.instructions.md`
  - `.github/instructions/github.instructions.md`

### Changed

- Restructured skill files (`docker-ops`, `testing`, `docs-sync`) into thin command references that point to their corresponding agent definitions for full context
- Migrated orchestration from skill to agent definition (`.claude/agents/orchestrator.md`)
- Rewrote `.claude/CLAUDE.md` and `.github/copilot-instructions.md` from legacy format to standardized multi-agent instruction structure with endpoint snapshots, engine constraints, queue defaults, skill/agent routing, and documentation topology
- Added `GET /`, `GET /health/detailed`, `GET /openapi.json`, `GET /docs` to Copilot and Claude instruction endpoint lists (were missing)
- Added missing environment keys to `.github/copilot-instructions.md`: `JSON_BODY_LIMIT`, `FORM_BODY_LIMIT`, `MAX_UPLOAD_BYTES`, `MAX_ZIP_ENTRIES`, `MAX_ZIP_UNCOMPRESSED_BYTES`

### Fixed

- Fixed README Node.js badge version: `24.11.1` → `20.x` (matches Dockerfile NodeSource repo)
- Fixed README `MAX_UPLOAD_BYTES` default: `250MB` → `100MB` (matches `constants.js`)
- Fixed README `MAX_ZIP_UNCOMPRESSED_BYTES` default: `250MB` → `500MB` (matches `zip.js`)
- Fixed README missing public endpoints: added `GET /health/detailed`, `GET /openapi.json`, `GET /docs`
- Fixed Dockerfile HEALTHCHECK misalignment with docker-compose.yml: `start_period` `5s` → `30s`, `retries` `3` → `5`

### Removed

- Removed legacy `.agents/skills/` directory (replaced by `.claude/agents/` and `.github/agents/`)
- Removed `AGENTS.md` (replaced by agent definitions in agents/ folders)
- Removed stale references to `.github/CLAUDE.md` (file never existed) from all instruction files
- Removed stale references to `.agents/skills/` from all instruction files

## v3.0.4 (2026-03-27)

### Added

- Added clean `requirements.txt` to root for dedicated Python runtime dependency tracking:
  - specifically targets geometry conversion dependencies used by the runtime pipeline
  - enables reliable Docker caching for the Python layer

### Changed

- Deeply optimized `Dockerfile` for size, security, and build speed (2026 DevOps Best Practices):
  - merged system dependencies (`apt-get`) and locale generation into a single layer
  - eliminated `chown -R` duplication by using `COPY --chown=slicer:slicer` for massive size reduction
  - enforced Read-Only dependencies: `/opt/venv` and `node_modules` remain root-owned for security
  - aggregated aggressive cleanup (removal of `npm`, `curl`, `gnupg`, manpages) into a single final layer
  - reorganized user creation (`slicer`) to the beginning of the runtime stage
- Restructured `docker-compose.yml` and `server.js` runtime paths for "Agentic" workflows:
  - redirected all intermediate conversion/extraction files to `uploads/help-files/` to maintain a clean root `uploads/` directory
  - implemented strict cleanup logic ensuring `help-files/` is emptied immediately after slicing
- Cleaned up legacy converter scripts for SonarLint and Pylance compliance:
  - removed unused variables and implicit imports
  - tightened exception handling with specific classes (e.g., `ValueError`)

### Removed

- Removed `requirements.lock` from the root directory:
  - eliminated documentation-specific (MkDocs) dependencies from the production build path to prevent bloatware

## v3.0.3 (2026-03-12)

### Added

- Added comprehensive `GET /health/detailed` endpoint for subsystem diagnostics:
  - returns slicer configuration availability (Prusa, Orca paths)
  - checks Python subprocess availability and version string
  - reports queue status (length, active jobs, concurrency limits)
  - HTTP `200 OK` when all subsystems healthy, `503 DEGRADED` on failure
  - includes timestamp, uptime, and detailed subsystem breakdown
- Added `requirements.lock` file with pinned Python package versions for reproducible builds:
  - captures exact trimesh, numpy, manifold3d, and geometry library versions
- Enhanced `.env.example` with comprehensive documentation:
  - ADMIN_API_KEY, PORT, body limits, rate limiting, queue configuration
  - Python path override, logging level, optional feature flags

### Changed

- Hardened dependency security via `npm audit fix`:
  - resolved high-severity multer vulnerability (DoS via incomplete cleanup and resource exhaustion)
  - updated multer from `<=2.1.0` to latest patched version
- Exported `getQueueStatus()` function from `app/services/slice/queue.js` for health check integration

### Validation

- Verified `/health` endpoint returns uptime (existing behavior preserved)
- Verified `/health/detailed` endpoint:
  - returns `HTTP 200` with `status: OK` when all subsystems available
  - returns `HTTP 503` with `status: DEGRADED` when Python subprocess unavailable (expected Windows condition)
  - includes valid queue status reporting (length, active jobs, limits)
  - includes valid slicer path and storage directory checks

## v3.0.2 (2026-03-65)

### Changed

- Decomposed large orchestration blocks for maintainability:
  - `app/services/slice.service.js` (pipeline helpers + response builder extraction)
  - `tests/testing-scripts/admin_output_files_test_runner.py` (validation helpers)
  - `tests/testing-scripts/pricing_cycle_test_runner.py` (shared mutation/verification step helpers)
- Split full API matrix testing into dedicated per-engine/per-technology runners:
  - `tests/testing-scripts/full_api_orca_fdm_test_runner.py`
  - `tests/testing-scripts/full_api_prusa_fdm_test_runner.py`
  - `tests/testing-scripts/full_api_prusa_sl1_test_runner.py`
  - kept `tests/testing-scripts/full_api_test_runner.py` as a suite wrapper that executes all three and writes a consolidated summary
- Hardened runtime image contents in `Dockerfile` without changing app behavior:
  - removed npm CLI (`npm` / `npx` / `corepack`) from final runtime stage
  - removed build-only runtime tools (`curl`, `gnupg`) after Node installation in final stage
- Updated API testing guide for the split full API runners and report outputs:
  - `tests/testing-scripts/API Test.md`

### Validation

- Verified syntax/quality checks on updated service and test files.
- Verified one end-to-end FDM slicing smoke request after slice service decomposition (`HTTP 200`).
- Verified rebuilt backend container reached healthy state after Dockerfile hardening changes.

## v3.0.1 (2026-03-05)

### Changed

- Hardened Prusa runtime INI update logic in `app/services/slice/profiles.js`:
  - replaced fragile regex line replacement with line-based key upsert
  - normalized mixed line ending handling (`CRLF` / `LF` / `CR`)
- Updated Python geometry dependency stack in `requirements.txt`:
  - added `mapbox-earcut==1.0.1`
  - updated `manifold3d` to `3.4.0` (Python 3.12-compatible)
- Reduced duplicated endpoint literals in test runners by introducing constants:
  - `tests/testing-scripts/full_api_test_runner.py`
  - `tests/testing-scripts/queue_concurrency_test_runner.py`
- Hardened value parsing against unsafe object stringification:
  - `app/services/slice/value-parsers.js`
  - `app/services/slice/profiles.js`
- Confirmed request-time model transform controls in slicing flow:
  - target size configuration on `X`, `Y`, `Z` axes
  - rotation configuration on `X`, `Y`, `Z` axes
  - orientation preprocessing applied before slicing

### Fixed

- Fixed Prusa SLA runtime profile corruption that produced merged INI keys (e.g. `printer_technology = SLA\rlayer_height = ...`) and caused SLA slicing 500 errors.
- Fixed Docker build failure caused by malformed concatenated requirement line in `requirements.txt`.
- Fixed Docker build dependency resolution error for unavailable `manifold3d==0.0.6` on Python 3.12.

### Validation

- Verified targeted SLA-only manual runs for both supported SLA layer heights:
  - `0.05` -> successful `200` responses with `.sl1` creation
  - `0.025` -> successful `200` responses with `.sl1` creation (after rate-limit cooldown)

## v3.0.0 (2026-03-03)

### Added

- Added dedicated dual-slicer public endpoints:
  - `POST /prusa/slice`
  - `POST /orca/slice`
- Added Orca runtime profile support with separated machine/process configs:
  - `configs/orca/Bambu_P1S_0.4_nozzle.json`
  - `configs/orca/FDM_0.1mm.json`
  - `configs/orca/FDM_0.2mm.json`
  - `configs/orca/FDM_0.3mm.json`
- Refactored deployment channel:
  - `Dockerfile` (Ubuntu 24.04 base)
  - `docker-compose.yml` (side-by-side rollout porting)

### Changed

- Updated slicing architecture from legacy fixed-technology routes to engine-based routing:
  - removed old client contract dependence on `POST /slice/FDM` and `POST /slice/SLA`
  - introduced engine-aware processing (`prusa` / `orca`)
- Updated layer-height validation policy:
  - Prusa endpoint allows `0.025`, `0.05`, `0.1`, `0.2`, `0.3`
  - Orca endpoint allows `0.1`, `0.2`, `0.3`
- Added material-to-technology guardrails for all slice requests:
  - invalid pairings now return explicit mismatch validation errors
- Updated response payload contract for slicing success:
  - includes `slicer_engine` in response
- Reworked runtime path model for slicer configs:
  - Prusa profiles moved under `configs/prusa/`
  - Orca profiles under `configs/orca/`

### Validation

- Verified next-channel runtime with full regression suite:
  - full API matrix runner
  - queue concurrency runner
  - pricing lifecycle runner
  - admin output-files runner

### Documentation

- Refreshed README endpoint documentation to the new API behavior (`/prusa/slice`, `/orca/slice`).
- Updated badges to include OrcaSlicer and next Ubuntu channel visibility.

## v2.3.0 (2026-02-26)

### Changed

- Finalized Docker ↔ local workspace synchronization for active runtime paths:
  - shared bind mounts for `input/`, `output/`, and `configs/`
  - shared app-source mounts for JS/PY runtime code in development compose
- Enforced root-only runtime directory policy:
  - removed legacy app-local runtime folders (`app/input`, `app/output`, `app/configs`)
  - removed legacy app-local pricing file (`app/config/pricing.json`)
  - runtime now uses root `configs/pricing.json` as the single pricing source of truth
- Removed project-level logs folder coupling:
  - deleted `./logs:/app/logs` compose binds
  - removed `/app/logs` creation from image build
- Clarified and enforced generated output naming convention:
  - `InputName-output-<timestamp>.gcode`
  - `InputName-output-<timestamp>.sl1`
- Continued decomposition of the earlier oversized slicing flow (`slicing.js` legacy concept) into focused modules:
  - `app/services/slice.service.js`
  - `app/services/slice/command.js`
  - `app/services/slice/queue.js`
  - `app/services/slice/zip.js`

### Repository policy

- Publishing policy updated for tests and runtime artifact folders:
  - `tests/testing-scripts/` remains publishable
  - `tests/testing-files/` is excluded from publication
  - `input/` and `output/` are kept as empty tracked folders (`.gitkeep` only)

### Documentation

- Updated README and test documentation to reflect:
  - new output filename convention
  - root runtime folders and pricing persistence path
  - test publication/ignore behavior and corrected `testing-files` path naming

## v2.2.2 (2026-02-25)

### Added

- Published previously private API testing scripts as public repository assets.
- Added unified shared test helpers:
  - `tests/testing scripts/common/env_utils.py`
  - `tests/testing scripts/common/http_utils.py`
- Added standardized JSON and Markdown report outputs for test runners under:
  - `tests/testing scripts/results/`

### Changed

- Reorganized test assets into dedicated public structure:
  - `tests/testing scripts/` for runners and docs
  - `tests/testing files/` for sample inputs
- Refactored slicing internals by decomposing large service logic into focused modules:
  - queue handling (`app/services/slice/queue.js`)
  - command execution (`app/services/slice/command.js`)
  - ZIP processing (`app/services/slice/zip.js`)
- Improved Docker runtime path resolution for configuration profiles and pricing persistence.
- Fixed pricing persistence in containerized runtime by writing `pricing.json` to writable config storage (`/app/configs/pricing.json`).
- Restored Docker slicing stability by fixing runtime config profile lookup (`FDM_*.ini`, `SLA_*.ini`).

### Validation

- Verified Docker-based integration runs for:
  - admin output-files flow
  - pricing lifecycle flow
  - queue concurrency flow

## v2.2.1 (2026-02-25)

### Added

- Added `.env.template` with required and optional runtime variables.

### Changed

- Added `dotenv` integration so local `npm start` also loads `.env` values.
- Updated package version to `2.2.1`.

### Documentation

- Added a quick setup section to README covering:
  - how to wire `.env.template` into `.env`
  - runtime `input/`, `output/`, and `configs/` folder roles
  - available built-in config profiles (`FDM`/`SLA` `.ini`) and `pricing.json` behavior

## v2.2.0 (2026-02-24)

### Added

- Added protected admin endpoint for generated artifact discovery:
  - `GET /admin/output-files`
  - requires `x-api-key` (`ADMIN_API_KEY` must be configured)
  - returns file metadata from `output/` (`fileName`, `sizeBytes`, `createdAt`, `modifiedAt`)
- Added integration test runner for admin output file listing:
  - `tests/admin_output_files_test_runner.py`

### Changed

- Updated slicing response contract:
  - removed `download_url` from `POST /slice/FDM` and `POST /slice/SLA` success payloads.
- Tightened slice endpoint flood control:
  - default slice rate limit is now `3 requests / 60 seconds / IP`.
  - applies only to slicing POST endpoints (`POST /slice/FDM`, `POST /slice/SLA`).
- Updated slice queue execution policy:
  - requests are accepted and processed in FIFO arrival order.
  - default queue concurrency is now `1` (`MAX_CONCURRENT_SLICES`).
- Updated pricing PATCH behavior:
  - `PATCH /pricing/:technology/:material` now updates existing materials only.
  - returns `400` when material does not exist for the selected technology.
- Standardized pricing material matching behavior:
  - create/update/delete matching is case-insensitive (`PLA`, `pla`, `pLa` are equivalent).
  - new material keys are stored in canonical uppercase form.
- Improved docs and test guidance:
  - README updated for new admin endpoint and response contract changes.
  - `tests/API Test.md` updated with new admin endpoint test workflow.

### Documentation

- OpenAPI/Swagger updated with:
  - admin endpoint schema for `GET /admin/output-files`
  - PATCH summary/validation notes for existing-material-only updates.

## v2.1.2 (2026-02-23)

### Changed

- Refactored slicing error handling and response mapping for clearer API behavior:
  - invalid archive input now returns `INVALID_SOURCE_ARCHIVE`
  - invalid/non-printable source geometry now returns `INVALID_SOURCE_GEOMETRY`
  - 10-minute processing timeout now returns `FILE_PROCESSING_TIMEOUT` with HTTP `422`
- Hardened ZIP processing with runtime path resolution and retry logic to prevent transient `ENOENT` failures on upload extraction.
- Disabled model-size preflight slicing stop. Requests are no longer rejected solely due to build-volume dimension checks.
- Reduced cognitive complexity in `slice.service.js` by extracting request parsing, ZIP extraction, conversion, orientation, slicer argument building, and error handling into focused helper functions.
- Improved Docker runtime compatibility:
  - fixed Python script/runtime path consistency
- Removed filesystem logging dependency on `/logs`:
  - removed `LOGS_DIR` and `RUNTIME_PRICING_FILE` path usage
  - removed `pricing.runtime.json` fallback/write target
  - switched error logger to console-only structured logging

### Documentation

- Updated README API usage wording and examples for clarity and consistency.
- Updated README behavior notes to reflect current slicing policy (no preflight build-volume stop).
- Added README notes on Python test runner execution and interpreting `tests/results` outputs.

## v2.1.1 (2026-02-21)

### Changed

- Standardized OpenAPI/Swagger pricing paths to canonical uppercase technology routes:
  - `POST /pricing/FDM`
  - `POST /pricing/SLA`
  - `PATCH /pricing/FDM/:material`
  - `PATCH /pricing/SLA/:material`
  - `DELETE /pricing/FDM/:material`
  - `DELETE /pricing/SLA/:material`
- Added npm runtime scripts for faster local process start:
  - `npm start`
  - `npm run dev`
- Added IP-based rate limiting for slicing endpoints (`/slice/FDM`, `/slice/SLA`) with configurable limits.
- Added bounded in-memory slicing queue with configurable concurrency, queue length, and queue timeout.
- Added ZIP archive guard logic to mitigate zip bombs and path traversal:
  - max ZIP entries
  - max cumulative uncompressed size
  - encrypted ZIP rejection
  - unsafe path rejection (`../`, absolute paths)
- Added request size hardening:
  - multipart upload limit for model uploads
  - JSON and urlencoded body size limits
- Hardened monitoring exposure by adding Nginx Basic Auth requirement in `ops/monitoring/setup-monitoring.sh` and monitor vhost template.

### Documentation

- Clarified in README that pricing technology path segments are case-sensitive and canonicalized as uppercase (`FDM`, `SLA`).
- Added optional local Node runtime instructions (`npm start`, `npm run dev`) to README.
- Added security/hardening configuration details to README (rate limit, queue settings, ZIP limits, body/upload limits, monitoring Basic Auth usage).

## v2.1.0 (2026-02-20)

### Changed

- Removed legacy `POST /slice` endpoint from the API routing layer.
- Removed deprecated `/slice` operation from OpenAPI/Swagger documentation.
- Kept slicing contract explicit with dedicated endpoints only:
  - `POST /slice/fdm`
  - `POST /slice/sla`

### Documentation

- Updated endpoint documentation to reflect explicit FDM/SLA routing.
- Added retroactive release notes for historical tags.

## v2.0.0 (2026-02-20)

### Stable release

- Stabilized v2 baseline and refreshed release documentation.
- Strengthened public deployment/security guidance in docs.
- Tag message: `v2.0.0 stable release`.

## v1.1.2 (2026-02-19)

### Docs patch (v1.1.2)

- README patch release.
- Tag message: `README.md patch v1.1.2`.

## v1.1.1 (2026-02-19)

### Docs patch (v1.1.1)

- README patch release.
- Tag message: `README.md patch v1.1.1`.

## v1.1.0 (2026-02-19)

### Added

- Endpoint expansion and API structure improvements.
- Public README and project branding update (logo).

### Changed (v1.1.0)

- Refactored large `server.js` into a modular ecosystem.
- Tag message: `Important update v1.1.0: decoupled the big server.js file into a whole ecosystem! New endpoints added!`.

## v1.0.0 (2026-02-19)

### Release

- First stable release for FDM/SLA workflows on CAD and direct 3D inputs.
- Added logging system and GitHub Actions VPS deployment workflow.
- Tag message: `v1.0.0 release`.

## v0.9.2 (2026-02-18)

### Milestone (v0.9.2)

- Added `.zip` input support (first valid supported file in archive is processed).
- Continued work on `.igs/.iges` and archive input handling.
- Tag message: `v0.9.2 milestone`.

## v0.9.1 (2026-02-17)

### Milestone (v0.9.1)

- Accepted `.obj` flow with conversion of incoming models to `.stl`.
- Tag message: `v0.9.1 milestone`.

## v0.9.0 (2026-02-17)

### Milestone (v0.9.0)

- Early SLA price prediction support for `.stl`, `.3mf`, and `.obj`.
- Tag message: `v0.9.0 milestone`.
