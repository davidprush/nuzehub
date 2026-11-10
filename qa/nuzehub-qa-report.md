# NuzeHub v1.0 QA report (GEO hazards release)

Date: Mon 2 Nov 2026, about 1:00–1:35 PM EST. Working copy `/workspace/dashboard-work` (branch history 851041c → 7ed7cf5).
Environment: Linux box, Node 24, Vite dev server on :8080, headless Chromium 1248 (Playwright) with SwiftShader
WebGL (software, not a real GPU), mock local model `/workspace/qa-tools/mock-ollama.mjs` on :11434 for the brief
test. `data/instance.json` was backed up before QA (`/tmp/instance.qa-start2.json`) and restored afterwards.

Legend: **pass** = verified by a command or script this session · **fixed** = bug found, fixed, re-checked ·
**fail** = still failing · **not testable** = could not be checked here (reason given).

## Static checks

| Check | Result | Notes |
| --- | --- | --- |
| `npm run typecheck` | pass | clean |
| `npm test` | pass | 345/345 (200 script tests + 145 app tests; 17 new: 16 hazard-source tests incl. coordinate accuracy, 1 AUT hazard action test) |
| `npm run lint` | fixed → pass | 0 errors, 44 warnings (react-refresh only). The 2 errors were older code (`settings.tsx` ts-nocheck rule, an empty `catch` in `client.server.ts`), fixed in 0643690 |
| `npm run build` | pass | Vite/Nitro build + migrate step |

## Browser checks (Playwright, 1600×950)

The scripted run had 51 checks: 48 pass, 2 informational, 1 fail. The fail came from the script, not the app (see row 1).

| Area | Check | Result | Notes |
| --- | --- | --- | --- |
| Nav | Rail order OPS GEO PTS SIT INT MKT COM DAY IDX MEM LOG AUT CFG | pass | The script said "fail" because it compared joined code+label text ("OPSOps GEOHazards …"). The order it printed is correct. |
| All 13 pages | Each opens from the rail, header names it, no new console errors | pass | 13/13 |
| All 13 pages | No visible text larger than 18px | pass | 13/13 |
| GEO | Event list fills from live feeds | pass | 50 rows at 24 h |
| GEO | Earthquakes / Volcanic activity / Major weather checkboxes hide and show their events | pass | e.g. 50→5→50 with quakes off and back on |
| GEO | Time radios 1 h / 24 h / 7 d / 30 d | pass | 5 / 50 / 250 / 250 rows. The list shows at most 250 rows, so it reads "250 of N" at 7 d and 30 d |
| GEO | Quake click flies the globe there; details lat/lon match the raw USGS GeoJSON | pass | `us7000tuxy` shown 34.4807, 26.4694 = raw USGS [26.4694, 34.4807], "81 km SSE of Palekastro, Greece", M5.3 |
| GEO | Volcano click → details (level, source) | pass | Kilauea (USGS HANS YELLOW / ADVISORY) |
| GEO | Storm click → category, track (past + forecast), source | pass | Typhoon 30W (In-Fa), 23.0N 140.2E, 65 kt, 39 past + 7 forecast points (EONET past + JTWC forecast merged) |
| GEO | Storm tracks checkbox | pass | |
| GEO | Flat (d3) fallback draws hazards and tracks | pass | 49 hazard markers, 3 dashed forecast paths, no page errors |
| GEO | Fallback chain with `NUZEHUB_HAZARD_FAIL=usgs,jtwc` (second dev server on :8081) | pass | Quakes served by EMSC ("1 skipped": "USGS … failed (simulated)"); storms by NOAA + GDACS + NASA with JTWC skipped |
| PTS | Old saved view id `map` reopens as PTS | pass | |
| OPS | SITREP hazard line deep-links into GEO with the top event focused | pass | |
| SIT | Natural hazards section shown | pass | after Geopolitics; head order Sources → From your model → From News unchanged |
| SIT | Write the brief: the model request carries the hazard block | pass | checked in the request body sent to the mock model |
| SIT | Hazard row opens GEO focused | pass | |
| AUT | *Hazard alerts* preset + Run now → notices | pass | "3 new or strengthening: Typhoon 30W (In-Fa) 65 kt …", "1 new or elevated: Great Sitkin Volcano [ORANGE / WATCH]", "4 new: M5.3 … Greece …" (quake threshold set to 4.5) |
| AUT | Second run does not repeat | pass | On :8081 the second run's note read "… nothing new. Volcano alert: nothing new. Storm alert: nothing new." The first script's count (informational row) counted note text as well as notices |
| AUT | Clear all removes hazard notices | pass | |
| CFG | Hazard sources panel lists 13 sources, reorder within a type | pass | USGS down → EMSC first, then moved back |
| CFG | Test USGS | pass | 217 events, 72 ms, sample M1.8 Brawley CA @ 32.94, −115.55 |
| CFG | Test EMSC | fixed | First test: "could not be reached". EMSC takes 10–30 s to answer, longer than the 15 s timeout. The timeout is now 30 s (f173c6e), and a direct load returned 332 events in 10.9 s |
| MKT | Market fallback with `NUZEHUB_MARKET_FAIL=yahoo` | pass (light) | Quotes still loaded with "via" source badges on :8081. I did not check each badge in detail this round |
| Icons | favicon.svg is the globe; manifest lists 180 + 192 + 512 + maskable | pass | top-left mark checked on screen |
| Security | No `client_secret` or key values in the page; host key and API keys not in tracked files | pass | byte scan of every tracked file against the real host key and saved keys, plus common key patterns |
| Console | No unexpected console errors in the full run | pass | Filtered out: `ERR_CONNECTION_REFUSED` (local model probe while it is offline) and React's dev warning "state update on a component that hasn't mounted yet". That warning was already there before this work (listed in the earlier report) |

## Location-accuracy evidence

- Unit tests (`src/lib/desk/hazard-sources.test.ts`) compare every parsed event with the raw source coordinates in
  recorded live fixtures: USGS GeoJSON `[lon, lat, depth]`, EMSC `properties.lat/lon` and geometry, GFZ FDSN text
  columns, HANS `latitude/longitude`, GVP GeoRSS `lat lon`, EONET last point `[lon, lat]`, NHC
  `latitudeNumeric/longitudeNumeric` (west negative), JTWC "NEAR 23.0N 140.2E" (plus a synthetic S/W case),
  GDACS Point `[lon, lat]`. The GDACS Murasu track must stay inside the Bay of Bengal box.
- Live spot checks (2 Nov 2026):
  - USGS M5.3 Crete at 34.4807, 26.4694. Matches the raw feed and the GEO details panel. GFZ placed the same
    quake at 34.588, 26.427, about 12 km away, which is normal between agencies.
  - Great Sitkin (HANS) at 52.0765, −176.1109. Matches raw HANS (Aleutians, west longitude).
  - Murasu: JTWC 14.7N 80.7E = GDACS point [80.7, 14.7].
  - Typhoon In-Fa: JTWC 23.0N 140.2E. EONET's last point was 22.6N 140.9E at 06Z, before the 12Z warning.
  - Krakatau (GVP) at −6.1009, 105.4233.

## Bugs found and fixed this round

| # | Bug | Fix | Commit |
| --- | --- | --- | --- |
| 1 | EMSC Test and fallback timed out (EMSC is slow) | per-source timeout 30 s for EMSC | f173c6e |
| 2 | Two lint errors in older files | rule scoped / comment in catch | 0643690 |
| 3 | Quake pillars on the globe too small to see at first, then too tall | radius and altitude tuned | eb2eda6 |
| 4 | GEO summary header truncated ("HAZAR…") by a long meta | shorter meta | eb2eda6 |

## Not tested or limits (honest list)

- Real cloud AI keys (Grok, ChatGPT, Claude) and their live fallback order. Only the unit tests (`cloud-llm.test.ts`) ran; no keys were used.
- Real Ollama / LM Studio models. Only the mock server was used, so brief text in screenshots is canned.
- Xweather (paid) hazard source: request builder and parser are written to the public docs, but no account was
  available, so it is **not verified live**.
- NHC when a storm is active: today's feed was empty. The parser was tested only on NOAA's official sample JSON.
- JTWC Southern Hemisphere / South Pacific warnings: only today's WPac (30W) and IO (04B) were seen live, plus a synthetic S/W test.
- Browsers other than headless Chromium (Safari, Firefox, mobile Safari), real GPUs, and touch devices.
- Phone layout of GEO: written (stacked panels with the flat map) but not screenshot-checked this round.
- Browser notifications (OS permission prompts) for hazard alerts. Only the in-app notices were checked.
- Remote/LAN gate after these changes. Not re-run; that code was not touched.
- Long-running behaviour: backoff growth past the first step was checked in unit tests only, and the refresh interval was not left running for hours.

## Process note

While starting the second dev server for the fallback test, I printed its startup banner. That banner is the
app's normal behaviour: it shows the host key in the host's own terminal, and it appeared once in this session's
tool output. The key is not in any file, screenshot, zip or report. To be safe, rotate it with Settings → Remote
access → **New key**. The log file was deleted.

## Install check (dependency refresh, Mon 2 Nov 2026, about 2:00–2:20 PM EST)

What changed (commits 70beed8, cb3d332, 8750c37, 717163b, bfe15c8 in `/workspace/dashboard-work`):

| Package | Before | After |
| --- | --- | --- |
| eslint | 9.39.5 (deprecated) | 10.14.0 |
| @eslint/js | 9.39.5 | 10.0.1 |
| typescript-eslint | 8.71.1 | 8.72.1 |
| eslint-plugin-react-hooks | 5.2.0 | 7.1.1 (`configs.flat.recommended`; React Compiler rules set to `warn`) |
| eslint-plugin-react-refresh | 0.4.26 | 0.5.7 |
| eslint-config-prettier / eslint-plugin-prettier | 10.1.8 / 5.5.6 | 10.1.8 / 5.5.7 |
| globals | 15.15.0 | 17.14.0 |
| recharts | 2.15.4 (deprecated) | 3.10.1, plus `react-is` 19.3.1 as its peer |
| minimatch (transitive, eslint + typescript-estree) | 10.2.6 (moderate, `<11.0.1`) | 11.0.4 via `overrides` |
| seroval / seroval-plugins (TanStack transitive) | 1.6.9 (2 moderate advisories) | 1.7.7 (lockfile only; TanStack Start stays 1.168.60 because `scripts/patch-request-abort.mjs` targets that build, and a TanStack bump broke its test) |
| `allowScripts` | none | `{ "fsevents@2.3.3": true }`, written in the form `npm install-scripts approve fsevents` produces |

`eslint.config.mjs` now uses `defineConfig` from `eslint/config` instead of the deprecated `tseslint.config`.
Two new ESLint 10 core errors were fixed: `preserve-caught-error` in `scripts/write-atomic.mjs` and
`no-useless-assignment` in `brief.tsx`. In Recharts 3, `dataKey` in the tooltip payload can be a function, so
the All-symbols tooltip now labels rows with `String(item.name ?? item.dataKey)`.

**Fresh install of the packaged zip** (unzip `/workspace/nuzehub-v1.0.zip` to `/tmp/v1test`, empty `node_modules`,
npm 11.21.1, Node 24.22.1). The full output is in `/workspace/nuzehub-fresh-install.txt`:

```
added 465 packages, and audited 466 packages in 5s

94 packages are looking for funding
  run `npm fund` for details

found 0 vulnerabilities
```

- No `deprecated` lines, no `install-scripts` or `allow-scripts` lines, no `EBADENGINE` lines (grep for `warn|deprecated` finds 0).
- `npm audit`: `found 0 vulnerabilities`. `npm install-scripts ls`: "No packages with unreviewed install scripts."
- macOS case: Linux never installs fsevents, so I simulated macOS with `npm install --os=darwin --cpu=arm64`.
  Without `allowScripts`, this reproduces the user's warning
  (`npm warn install-scripts fsevents@2.3.3 (install: (install scripts present))`). With the shipped
  `allowScripts`, the output is clean: `added 462 packages … found 0 vulnerabilities`, and fsevents installs
  (`/workspace/nuzehub-fresh-install-darwin-sim.txt`). The lockfile has no other package with an install script.
- In the fresh copy, `npm run build`, `npm test` (200 + 145 pass, 0 fail), `tsc --noEmit` and lint (0 errors) all pass.
  The two executable scripts keep their `755` mode in the zip, and `git status` is clean after unzipping.

**Charts (Recharts 2 → 3), compared before and after with the same live data.** Screenshots are in
`/workspace/dashboard-shots/v9/` (`00*` before, `01`–`03` after).

| Chart | Before (2.15.4) | After (3.10.1) |
| --- | --- | --- |
| MKT single-symbol area (NVDA, 1 month) | x ticks Oct 5 … Nov 2 (11), y 200–240, tooltip "Oct 20 · 216.47" | identical |
| MKT All symbols overlay (10 lines) | y −24 %…8 %, 9 x ticks, tooltip "Oct 23 · NVDA −11.7 % · AAPL 4.5 % …" | identical |
| MKT watchlist sparklines | 10 rendered | 10 rendered |
| Ranges (after) | — | 5 days: Oct 27 … Nov 2, y 204–220 · 6 months: May … Nov, y 180–240 · 1 month as above |

There are no page errors or console errors on Markets. Recharts is only used in `markets.tsx`; the OPS
watchlist `Spark` is plain SVG and did not change. One harness note: Recharts 3 moved tick labels under
`.recharts-xAxis-tick-labels`, so the QA selector was updated (the app itself did not need a change for this).

**Full QA re-run after the upgrade:**
- typecheck: clean.
- lint: **0 errors**, 92 warnings, up from 44. The extra warnings are the React Compiler diagnostics from react-hooks 7
  (set-state-in-effect 16, refs 13, purity 12, preserve-manual-memoization 8, globals 3); they are downgraded on
  purpose because the app does not use the compiler. The rest are exhaustive-deps 12, react-refresh 16 and
  unused-vars 12.
- tests: 345/345 pass.
- build: pass.
- Browser run (`.qa/full.mjs`): 48 pass, 2 info (AUT re-run note; EMSC was slow), 1 known false fail. The
  nav-order check compares joined text, and the order on screen is the correct OPS GEO PTS SIT INT MKT COM DAY
  IDX MEM LOG AUT CFG.
- All 13 pages open with the right header, no new console errors, and no text over 18 px.

Packaged repo: `/workspace/nuzehub-v1`, one commit `f8e6f7c` "NuzeHub v1.0" with an annotated tag `v1.0`, no remote,
465 files. Secret scan of the zip against the backed-up instance file found 0 credential matches (the only
matches are default feed URLs and model names). The zip contains no `instance.json`, no `node_modules` and no
`.env` file other than `.env.example`.
