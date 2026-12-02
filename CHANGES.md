# NuzeHub 1.2.5: Vite allowedHosts for *.local (idempotent, persists across updates)

Built on BotMachine from verified NuzeHub Server 1.2.4 (tag `v1.2.4`, commit `5ea92ee32112632a09bcbfea2a9ce51baaed9ac2`,
zip sha256 `c4fedb4603e0cb0183b7ec73fd38fd8a61261cbd9c12f6ea14d89ab77a7247bd`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.5/` (branch `fix-1.2.5`). Task NUZ-12, approved 1 Dec 2026
by David through the Brainstorm coordinator (agent id `dcd4ceb4-7c49-448d-81ee-57e5c920100f`). The 1.2.1–1.2.4
trees, tags and zips, and the TUI 0.3.2 tree, were not modified.

- **Pre-push scrub:** the live-preview OAuth client secret is no longer in the tree; set
  `GROK_AUTH_CLIENT_SECRET` in `.env` or `.env.local` (git-ignored). `NUZEHUB_TRUSTED_IPS`
  has no built-in house-network default: when unset, only loopback is trusted. Put your
  own addresses in `.env.local` (see `.env.example`). Git history was rewritten so earlier
  commits no longer carry the old secret or those addresses.
- **Vite `allowedHosts`:** Vite 8.3.4 blocks `*.local` Host names by default. The official `vite.config.ts`
  server block now ships `allowedHosts: ["airhub.local", ".local"],` exactly (not `true`). The preview
  block is unchanged (`127.0.0.1:8081`). The NuzeHub look is unchanged.
- **Update and installer persistence:** The 1.2.x paste-block update `find`/`cp` loop had been overwriting
  a locally patched `vite.config.ts` and wiping this line. 1.2.5 ships the line in the official file so a
  full copy carries it, and `scripts/ensure-vite-allowed-hosts.py` runs after every update or fresh install
  (and is safe to re-run) so the exact line is present once: already present → leave it; absent or old
  stock config → insert it; duplicates → keep one. A unit test proves the line survives an update or
  install run and is never duplicated. The AirHub `store.ts` keep rule from 1.2.4 is unchanged
  (`6351dc62…` shipped; a local fix is still kept).
- **AirHub paste block:** `paste-blocks/1.2.5/` is a short scp-fetch-and-run wrapper (`AirHub.zsh`) with
  zero `!` characters (zsh history expansion broke the previous pasted block). It copies
  `apply-nuzehub-1.2.5.zsh` from BotMachine into `${TMPDIR:-/tmp}/nuzehub-1.2.5`, checks the sha256 against
  a pinned value, then runs it. The wrapper STOPs unless swap used is `0.00M` (stricter than the old
  1024/512 rule, for this block only). Standard rules: starts with `cd ~`, `/usr/bin/scp` by host name,
  `( set -e -o pipefail ... )`, no `grep -q` under pipefail, pre-check that the Mac is docked and Ollama
  is up. The update is idempotent: AirHub already has the line (applied locally at 16:46 ET on 1 Dec 2026),
  so a re-run must not duplicate it. `test-blocks.zsh` covers present, absent, no-`!`, sha-mismatch and
  swap-not-zero.
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.5`. S7 CLI and
  ops-core tests expect `1.2.5`. `tests/` and `qa/` stay in git, not in the release zip.

# NuzeHub 1.2.4: AUT retrieval card (key segments and local store.ts)

Built on BotMachine from verified NuzeHub Server 1.2.3 (tag `v1.2.3`, commit `dc2979f2`,
zip sha256 `760eb2d3b2204cb4220617b506c1723b57374ce9cd9b6b388677ae65b2720647`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.4/` (branch `fix-1.2.4`). Fix round 2 of 2,
requested 1 Dec 2026 13:55 ET by the Brainstorm coordinator (agent id `dcd4ceb4-7c49-448d-81ee-57e5c920100f`).
The 1.2.3 tree, tag and zip were not modified, nor was anything from 1.2.2 or earlier.

- **AUT retrieval card keys:** long keys wrap only after `.` (for example `retrieval.` / `backfill`),
  by inserting `<wbr>` after each dot in the rendered AUT key and scoping the row layout CSS to the
  retrieval card (`:has([aria-label="retrieval.backfill"])`). Mid-word breaks such as `RETRIEVAL.B` /
  `ACKFILL` at 318 CSS px or `RETRIEVAL.LANGUAGE` / `S` at 375 px are gone. A single segment uses
  anywhere-wrap only if that segment cannot fit. A key must never overlap a control, and the title
  (`AUT` + kicker `retrieval`) must never clip. The CFG settings list is unchanged. No behaviour
  change; God's Eye HUD remains the default; no `#ffffff` added. The AirHub `store.ts` desk fix is
  not upstreamed; 1.2.4 still ships `src/lib/youtube/store.ts` byte-identical to 1.2.2 (`6351dc62…`).
- **Paste blocks:** `paste-blocks/1.2.4/` (AirHub, AlphaPro, AirClient + `PASTE-BLOCKS.md` +
  `test-blocks.zsh`). Update mode keeps a locally patched `src/lib/youtube/store.ts` (when its sha
  differs from the shipped 1.2.2/1.2.4 file) and prints exactly `store.ts: kept local fix`. The
  pre-check STOPs when swap used is 1024 MB or more and WARNs at 512 MB, like the Ops blocks.
  Staging is `${TMPDIR:-/tmp}/nuzehub-1.2.4`; update mode seeds from the 1.2.3 release zip.
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.4`. S7 CLI
  and ops-core tests expect `1.2.4`. `tests/yte/` and `qa/yte/` stay in git, not in the release zip.

In-tree overlap test (`tests/yte/settings-row-1.2.4.test.mjs`): no key/control overlap, no title
clipping, and no mid-segment line break at 318 and 375 CSS px — fails on 1.2.3 and passes on 1.2.4
when pointed at a loopback preview. The clean-export full suite is run from annotated tag `v1.2.4`
after this file is committed, including that test with a preview URL.

## Result

GO

# NuzeHub 1.2.3: Transcripts settings-row wrap (narrow AUT card)

Built on BotMachine from verified NuzeHub Server 1.2.2 (tag `v1.2.2`, commit `e8712131`,
zip sha256 `6e492d32f67c3ef7319d2eae5bb6e2d8bd57648761fc510bde8be3856ff3aaff`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.3/` (branch `fix-1.2.3`). Requested
1 Dec 2026 13:04 ET by the Brainstorm coordinator (agent id `dcd4ceb4-7c49-448d-81ee-57e5c920100f`),
relaying David. The 1.2.2 tree, tag and zip were not modified.

- **Settings-row layout:** on the Transcripts AUT retrieval card (~375 CSS px in the left
  column of the 1.2.2 desk), long mono keys (`RETRIEVAL.BACKFILL`, `RETRIEVAL.POLL_INTERVAL_H`,
  and any similarly long key such as `RETRIEVAL.ALL_NIGHTLY_CAP`) wrap instead of running under
  the select and input boxes. The first column of the existing two-column `sm:` grid is given
  `min-width: 0` and the key `overflow-wrap: anywhere` (page-local `.ytt-` CSS only). No
  behaviour change; God's Eye HUD remains the default; no `#ffffff` added.
- **Title:** the Panel title in source is `AUT` with kicker `retrieval` (the Automate nav code,
  shown together as AUT RETRIEVAL via `.hud-label` uppercase). That is the intended text, not a
  clip of "AUTO RETRIEVAL". The AUT card head is also allowed to wrap so the title group never
  clips (`scrollWidth <= clientWidth`) at 375 px; other Transcripts cards are unchanged.
- **Visual contract:** the AUT card is not in the 13 existing desktop views. 11 of those 13
  views are content- and rail-identical to 1.2.2 in both HUDdy and GitHub Dark. The two residuals
  are live desk chrome, not this settings card: the Markets news list, and the Ops-flat globe
  story-count badge (e.g. "53 stories here" vs "48 stories here"). At a wide (720 CSS px) card
  width, the GitHub Dark AUT card is byte-identical to 1.2.2; HUDdy differs only by glass/backdrop
  noise. Differences on Transcripts at the narrow width are confined to this settings card.
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.3`. S7 CLI and ops-core tests now expect `1.2.3`.
  Paste blocks in `paste-blocks/1.2.3/` (AirHub, AlphaPro, AirClient + `PASTE-BLOCKS.md` +
  `test-blocks.zsh`); update mode seeds from the 1.2.2 release zip; stage in
  `${TMPDIR:-/tmp}/nuzehub-1.2.3`. The AirHub `store.ts` desk fix is not included (not approved
  for upstreaming). `tests/yte/` and `qa/yte/` stay in git, not in the release zip.

In-tree overlap test (`tests/yte/settings-row-1.2.3.test.mjs`): no key/control overlap (including
overflowing key ink) and no title clipping at 375 CSS px — fails on 1.2.2 (`retrieval.languages`,
`retrieval.poll_interval_h`) and passes on 1.2.3 when pointed at a loopback preview. Pixel-diff vs
1.2.2 is 11/13 identical both themes; the Markets and Ops-flat residuals are live chrome as above.
The clean-export full suite is run from annotated tag `v1.2.3` after this file is committed.

## Result

GO

# NuzeHub 1.2.2: opt-in HUDdy Slate (Ops Centre S24 Part B)

Built on BotMachine from verified NuzeHub Server 1.2.1 (tag `v1.2.1`, commit `5359f979`,
zip sha256 `438cbcf01f761e8fa8b65f2537a62abd1a96003df93db1ce34892af358a48217`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.2/` (branch `theme-1.2.2`). Brief of record
sha256 `e8a09427de965b721cf841d60372d4404cec967fc2eddea71cb43f691181b571`. The 1.2.1 tree and
zip were not modified. Tokens are consumed from `huddy-theme` 0.2.0 / HUDdy Themes 1.2 (Part A
GO, `s24-huddy-slate-0.11.0` tag `v0.11.0`); none were invented.

- **Opt-in HUDdy Slate:** a new official dark theme (`#78c8dc` accent, text-on-accent `#090e18`,
  frame `#06090f`, foreground `#d9e4f1`). God's Eye HUD remains the default dark theme and is
  visually unchanged, as is GitHub Dark. A saved theme is never overwritten.
- **First-paint allow-list:** `src/routes/__root.tsx` accepts `slate` so a saved Slate theme is
  not remapped on load. The `__nuzehubTheme` harness hook in `src/lib/host/boot.ts` also
  accepts `slate`, so Appearance shows HUDdy Slate as the selected dark swatch when the page
  is in Slate.
- **Visual contract:** the 13 existing desktop views are pixel-identical to 1.2.1 to the right
  of the rail, both HUDdy and GitHub Dark, slop 2, and the rail itself matches (no new nav
  item, no restyle of the defaults). Official Transcripts PNGs in `docs/screenshots/` are
  byte-identical to 1.2.1.
- **Capture harness only (not a product restyle):** `qa/yte/desk-shot.mjs` scrolls settings
  via `[data-section=…]`, masks Markets live headlines (`[data-section="news"]`) like the tape
  and Intel feed, and can take Slate shots (`--slate-shots`) including an element shot of the
  selected HUDdy Slate swatch.
- **Slate evidence (1440×900):** list / reader / search, settings sheet, and the official
  Appearance swatch element shot all have 0 `#ffffff`, exact `#06090f` / `#78c8dc` / `#d9e4f1`,
  and (on list, reader, search) text-on-accent core `#090e18`. The full-page Appearance shot is
  kept as context: it includes the Light-theme (Primer) white swatch further down the same
  section, which is not Slate chrome (64 `#ffffff` pixels, one 8×8 chip).
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.2`.
  Paste blocks in `paste-blocks/1.2.2/` (AirHub, AlphaPro, AirClient + `PASTE-BLOCKS.md` +
  `test-blocks.zsh`); update mode seeds from the 1.2.1 release zip; stage in
  `${TMPDIR:-/tmp}/ops-s24-nuze-*`. Wikipedia Library README and `.gitignore` guards are
  unchanged. `tests/yte/` and `qa/yte/` stay in git, not in the release zip.

In-tree Slate tests: 4 passed, 0 failed (`tests/yte/slate-1.2.2.test.mjs`). Pixel-diff: PASS
13 existing views, both HUDdy and GitHub Dark, content and rail identical. The clean-export
full suite is run from annotated tag `v1.2.2` after this file is committed.

## Result

GO

# NuzeHub 1.2.1: YT-E nits (open reader evidence, S7 archive runner, path hygiene)

Built on BotMachine from verified NuzeHub Server 1.2.0 (tag `v1.2.0`, commit `55fdb886`,
zip sha256 `13fa8e6c9143eddea4e7a4418a7c7abfea1196c372ac03a26934b6caa86721f0`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.1/` (branch `fix-1.2.1`). Brief of record:
`NuzeHub-Brief-1.2.1-Fixes.md` (sha256 `0344fe0462e872d5fd66522dc3c8d3436f9f265a97eb863fd211f6abc42a8073`).
The 1.2.0 tree and zip were not modified. One attempt; capture-harness tightening only (no product UI restyle).

- **(a) Official reader evidence:** `qa/yte/desk-shot.mjs` waits for the Watch control (`Watch on`) and a
  timestamped `a.ytt-line[href*="&t="]` instead of clicking `.ytt-page` chrome (that left the 1.2.0 official
  reader shots on the list). Official `docs/screenshots/transcripts-reader-{hud,github}.png` at 1440×900 now
  show the open Demo two note. `tests/yte/reader-open.py` detects the open transcript via those timestamped
  body lines ("This second demo", "source filters", "still synthetic", "Auto captions only") and optional
  "Watch on" OCR; the same assertion fails on the vendored 1.2.0 official reader PNGs and passes on 1.2.1.
  The reader product UI is unchanged. List / search / grab official shots are byte-identical to 1.2.0.
  Color-check: no `#ffffff`; dark text on the accent is present. New shots: dark-on-accent ink and accent
  pixels present (HUDdy `#021018` on `#5ee1ff`, GitHub Dark `#0d1117` on `#4493f8`).
- **(b) S7 archive runner:** `tests/s7/run-s7.zsh` and `npm run test:s7` invoke only `tests/s7/cli.test.mjs`
  (18 cases). `zero-visual.test.mjs` stays in the tree but is not invoked, so a clean `git archive` of this
  tag exits 0. The 1.1.0 visual allowlist is not re-enabled.
- **(c) Path hygiene:** there are no `/Volumes/Work` or `~/Desktop` paths in the tree, zip or export (only
  a sentence stating there are none, and "Never use `~/Desktop`"-style prohibitions, are allowed). Vault
  examples and `vault.test.ts` use `~/SecondBrain`. Historical `release/` docs and patches were scrubbed the
  same way. Wikipedia Library README and `.gitignore` guards are byte-identical to 1.2.0.
- **Visual contract:** the 13 existing desktop views are pixel-identical to 1.2.0 to the right of the rail,
  both themes, slop 2, and the rail itself matches (no new nav item, no restyle). Capture harness only:
  Intel feed is masked like Watchlist/SITREP (live overlay chrome), and the harness waits until that panel
  has left "Pulling your feeds / syncing" and its box is stable, so a load race cannot flake the gate.
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.1`. Paste blocks in
  `paste-blocks/1.2.1/` (AirHub, AlphaPro, AirClient + `PASTE-BLOCKS.md` + `test-blocks.zsh`); update mode
  seeds from the 1.2.0 release zip; stage in `${TMPDIR:-/tmp}/nuzehub-1.2.1`.

In-tree nits tests: 4 passed, 0 failed (official readers OPEN; 1.2.0 fixtures NOT-OPEN; run-s7 does not
invoke zero-visual; path scanner clean). Pixel-diff: PASS 13 existing views, both HUDdy and GitHub Dark,
content and rail identical. Color-check: PASS 8 Transcripts shots. The clean-export full suite is run from
annotated tag `v1.2.1` after this file is committed.

## Result

GO

# NuzeHub 1.2.0: Transcripts page (YouTube Transcripts YT-E)

Built on BotMachine from NuzeHub Server 1.1.0 (Ops Centre S7, tag `v1.1.0`, commit `6df45cf`,
`/Users/Shared/GrokProjects/ops-centre/s7-nuzehub-1.1.0/`) plus S9 access contracts (`s9-access-0.1.0`,
tag `v0.1.0`, commit `fe8ed3b`). S9 does not edit NuzeHub source; loopback and CSRF rules are carried
forward. Work tree: `/Users/Shared/GrokProjects/ops-centre/yt-e-nuzehub-1.2.0/`. Brief of record:
`YouTube-Transcripts-Brief.md` (sha256 `96c40798317c06aae193cbe6622e811bdc78e2a18c519e609414ecd0144cde44`).
Data contract: Second Brain 1.4.0 (`docs/YOUTUBE.md`). Notes and state are read-only; writes go through
the `brain youtube` CLI. Synthetic fixtures only (`fixtures/youtube-notes`, `fixtures/youtube-demo`).

One attempt and one product fix round: the WebKit date-picker indicator on Advanced search painted exact
`#ffffff` pixels, fixed with page-local `.ytt-` CSS (`::-webkit-calendar-picker-indicator`). Capture-harness
only (not product): frozen-clock slop 2, `.tabular-nums` and overlay `Layers` masks, scroller settle, and a
72px left inset on overlay pages so the live Ops/Map gutter around the FocusSheet cannot flake the gate.
Immersive Ops / GEO views are still compared from the 56px rail.

- **Transcripts page (YTT)** in the existing HUD shell (HUDdy and GitHub Dark). Channel list and management
  (add / remove, Takeout import, Connect Google, pause / resume) with sync status and health. Retrieval
  controls (AUT / CFG) live on this page: last-50-per-channel preset, Whisper off by default. One-off
  "Get transcript" box (video or playlist, first N, languages, optional "Follow this playlist"), also
  reachable from the top-bar command palette. Reader with a Watch button (`watch_url`) and every line
  clickable to the timestamp (`&t=`). Top-bar quick search covers transcripts, jumps to the hit and
  highlights it at its `^sNNNN` anchor. Advanced search: channel, date, duration, source, language, tags,
  phrase / boolean / field queries, saved searches, and deep links. Platform-pluggable UI via the
  `platform` field (Rumble stubbed for later). Actions are loopback-only with CSRF, like the rest of NuzeHub.
- **Visual contract:** no global token or `--color-accent-fg` change (GitHub Dark still uses white globally).
  Page-local `.ytt-` CSS and `html[data-view="transcripts"]` only. Selected rows are dark text on the accent
  (HUDdy `#021018`, GitHub Dark `#0d1117`). No `#ffffff` on the eight new 1440×900 shots (list, reader,
  advanced search, one-off box × both themes). The 13 existing gallery screenshots are not overwritten;
  a fresh 1.1.0 vs 1.2.0 capture of those views is content-identical to the right of the rail (YTT rail item
  expected). Live panels (Watchlist, SITREP, Alerts, Market tape, header chips, tabular-nums, and Layers on
  overlay pages) are masked, as they are in S7.
- **Ops / packaging:** `package.json` and `ops-app.toml` and `bin/nuzehub.mjs` report `1.2.0`. Paste blocks
  in `paste-blocks/1.2.0/` (AirHub, AlphaPro, AirClient + `PASTE-BLOCKS.md` + `test-blocks.zsh`); stage in
  `${TMPDIR:-/tmp}/nuzehub-1.2.0`; zero `/Volumes/Work` or `~/Desktop`. Wikipedia Library README and
  `.gitignore` guards are unchanged. `tests/s7/zero-visual.test.mjs` is 1.1.0-era and is not part of the YT-E
  suite (visual files legitimately changed).
- **QA only** (in git, not in the release zip): `tests/yte/`, `qa/yte/`.

In-tree `npm test`: 207 passed, 0 failed. `tsc --noEmit` clean. Pixel-diff: PASS 13 existing views.
Color-check: PASS 8 Transcripts shots. The clean-export full suite is run from annotated tag `v1.2.0`
after this file is committed.

## Result

GO

# NuzeHub 1.1.0: Ops Centre S7 onboarding (zero visual change)

Ops Centre stage S7 (brief `Ops-Brief-S7-NuzeHub-Server-Onboarding.md`, sha256 `e8cc8460…`), built on BotMachine
from base commit `94485ad`. One attempt and two targeted fix rounds: (1) the zero-visual package test read `HEAD`
before the commit (test only); (2) the paste blocks checked `data/` unchanged on a fresh install too, where the
release legitimately brings `data/README.md` and the example (block + harness).

- **`nuzehub` command** (`bin/nuzehub` → `bin/nuzehub.mjs`, pure Node, no dependencies): `--version` →
  `nuzehub 1.1.0`; `health [--json]` → `ops-health/1`. Host id from `NUZEHUB_OPS_HOST` or
  `~/.config/nuzehub/ops.env`; unset or invalid → exit 2, empty stdout. Counters (counts/states only):
  `feeds`, `feeds_total`, `feeds_enabled`, `web_ok`, `ollama_ok`, `listening`; `storage.listen` is
  `loopback` | `lan` | `off` (ops-health/1 counters only allow integers and booleans, so the string state lives in
  `storage`). `models` reports Ollama only; LM Studio is never probed. `rss_mb` is `null` (the CLI does not
  inspect other processes; never invented). Probes are loopback (desk `/favicon.ico`, Ollama `/api/version`) plus
  a TCP connect to this Mac's own addresses for the listen state; nothing listens, nothing reads `.env`.
  A last-line guard turns any payload that is 4 KB or more, or looks like it carries a key, `?key=` URL, private
  address or path, into `invalid-health`.
- **`ops-app.toml`** (`ops-app/2`): id `nuzehub`, version 1.1.0, kind `service`, hosts airhub/alphapro/airclient,
  `uses_work_ssd = false`, `uses_models = true`, `[health] command = ["nuzehub", "health", "--json"]`,
  `[roles] provides = ["nuzehub-server"]`. The schema has no field for a role-file path, so the pointer to
  `ops-role.toml` is a comment plus `roles.provides`.
- **`ops-role.toml`** (`ops-role/1`): `nuzehub-server`, class `service`, `allowed_hosts = ["airhub", "alphapro",
  "airclient"]` (the schema has no `default_host` / `assignable` keys: AirHub is listed first and named the
  default in a comment); `[data]` `~/Sites/nuzehub-v1`, excludes `.env`, `.env.*`, `*.key`, `*.pem`, `.ssh/`,
  `max_gb = 20`; `[service]` launchd argv lists for `net.secondbrain.nuzehub` (`/bin/launchctl bootout
  gui/$UID/…`, `/bin/launchctl bootstrap gui/$UID ~/Library/LaunchAgents/net.secondbrain.nuzehub.plist`),
  `ready = ["nuzehub", "health", "--json"]`, `ready_timeout_s = 90`; `[clients] switch` as briefed.
- **README**: Ops Centre section; Wikipedia Library (Hugging Face `marin-community/wikipedia-markdown`, CC BY-SA
  4.0, local `sb-wiki-build`, never upload the dataset). **`.gitignore`**: `*.sqlite*`, `*.jsonl.gz`,
  `wikipedia-markdown/`. **CHANGELOG.md** added. `package.json` / lock: version 1.1.0 and `bin` only, plus the
  `test:s7` script.
- **Paste blocks** (`paste-blocks/`): AirHub, AlphaPro, AirClient + `PASTE-BLOCKS.md` + `test-blocks.zsh`. Update
  mode adds only the four ops files and the host id; the desk code, `data/`, `.env` files and LaunchAgents are
  untouched and NuzeHub is not restarted (the live AirHub patch series stays in place).
- **QA only** (not shipped): `tests/s7/` (node, ops-core 0.1.1 pytest, §7 modularity, runner), `qa/s7/desk-shot.mjs`;
  the inherited `no-empty` lint error in `qa/qa-tools/mock-ollama.mjs` is fixed with a comment so `npm run lint`
  has 0 errors.

## Zero visual change (hard gate)

- `git diff --stat 94485ad..v1.1.0 -- src public extension server vite.config.ts tsconfig.json` is empty; every
  changed path is on the S7 allowlist (`tests/s7/zero-visual.test.mjs`).
- `npm run build` before (94485ad) and after: the 128 build output files are byte-identical (Nitro's `nitro.json`
  carries a build timestamp and is the only file excluded; two base builds differ there too).
- Headless Chromium (Playwright, swiftshader, frozen page clock, outside requests aborted) at 1600×1000 and
  1280×800: before and after screenshots are pixel-identical (identical PNG bytes). Panels the preview server
  fills with live data (Watchlist, SITREP, Alerts line, Market tape, header status chips) are masked because they
  differ between two captures of the same build.

# NuzeHub: God's Eye HUD redesign

This branch reworks NuzeHub into a spatial HUD. A live 3D globe sits behind everything and glass panels float around it.
Local first. Cloud models (Grok, ChatGPT, Claude) are an explicit opt-in that is off by default; see "Optional cloud model providers" below. The globe textures ship in
`public/globe/`.

## v1.0: GEO hazards

- The news-points map page is now **PTS** (view id `pts`; a saved `map` view migrates). **GEO** is a new
  natural-hazards HUD right after OPS: earthquakes, volcanoes, tropical storms with tracks and cones, time
  window, layers, event list, details. Sources, fallbacks and alerts are described in README →
  *Natural hazard sources (GEO)*.
- AUT: Earthquake / Volcano / Storm alert actions and a *Hazard alerts* preset.
- SIT: *Natural hazards* section after Geopolitics; the hazard summary is also given to the model.
- OPS: SITREP hazard line deep-links into GEO.
- New globe icon (favicon, PWA, apple-touch, top-left mark).
- Dependencies: ESLint 9 → 10 (flat config via `defineConfig` from `eslint/config`, `@eslint/js` 10,
  typescript-eslint 8.72, eslint-plugin-react-hooks 5 → 7 with its React Compiler rules as warnings,
  eslint-plugin-react-refresh 0.4 → 0.5, globals 15 → 17); Recharts 2.15 → 3.10 (+ `react-is` 19 as its
  peer; tooltip label typing updated, charts verified before/after); `minimatch` override `^11.0.4`
  (moderate advisory `<11.0.1`); seroval 1.6.9 → 1.7.7 (TanStack transitive, two advisories);
  `allowScripts` approves `fsevents@2.3.3`. Fresh install: 0 deprecations, 0 install-script warnings,
  `npm audit` 0 vulnerabilities.

## v1.0.1: Trusted devices

- New `NUZEHUB_TRUSTED_IPS` setting (`.env.local` / `.env` / shell; restart `npm run dev` after editing).
  Listed addresses open without the key and get full host powers: API keys, show / copy / rotate the host
  key, network address, model endpoint. Default when unset is loopback only; set `NUZEHUB_TRUSTED_IPS` in `.env.local` to trust other devices.
  Exact IPv4 / IPv6 and CIDR; IPv4-mapped IPv6, brackets and zone ids normalised; `none` disables it.
  Loopback is always trusted; nothing beyond loopback is trusted on Vercel.
- Only the socket remote address is checked; `X-Forwarded-For`, `Forwarded` and `X-Real-IP` never grant
  trust (and with no socket address, any of them means "not local").
- A trusted device stays a remote browser (desk and model calls on the host, nothing stored on the device);
  Settings shows its host-only controls.
- Terminal: the trusted list at startup, and `[nuzehub] key required for <ip> — add it to
  NUZEHUB_TRUSTED_IPS to trust this device` once per address per run. No secrets in either.
- Startup terminal: a *Trusted devices (no key needed)* block with the host's links (primary LAN IPv4 and
  `<hostname>.local`, real port) and short access instructions, also reprinted after **New key**.
- `src/lib/host/trusted.ts` + 15 unit tests (`trusted.test.ts`). README → *Trusted devices*.

## What changed, by phase (one git commit each)

- **Phase 0: Model card.**
  - The local-model check no longer blocks the screen.
  - The status bar shows a `MODEL` chip (Online / Check / Offline).
  - Clicking the chip opens a small card you can dismiss, with the setup steps folded away.
  - Phones still get the card once per session.
  - Files: `model-boot.tsx`, `lib/desk/ui-store.ts`.
- **Phase 1: `hud` theme and shell.**
  - New theme: JetBrains Mono for telemetry, tabular digits, glass panels with corner brackets, cyan/amber/green/red palette.
  - It is wired into `theme.ts`, the inline boot script in `__root.tsx` and Settings → Appearance.
  - It is now the default dark theme.
  - A one-time `adoptHud()` migration switches existing installs to it once. After that, whatever you pick sticks.
  - New shell:
    - fixed status bar with UTC and local clock, feeds, stories, focus timer, model chip, Capture and X;
    - icon rail with code labels (OPS, GEO, SIT, INT, MKT, ...);
    - a full-screen globe stage layer.
  - Kept: the view state machine, ⌘K palette, `/`, `c`, ⌘⇧C capture, and the mobile bottom nav.
  - Pages other than Ops and Map open as **focus sheets** over a dimmed globe. Close with Esc or the "Esc · Globe" button.
- **Phase 2: Globe.**
  - `components/hud/globe-view.tsx` uses `react-globe.gl`. It is lazy-loaded and client-only.
    - Photo mode uses NASA Blue Marble textures with a live day/night terminator shader.
    - Tactical mode is a dark dot-matrix earth with a graticule.
  - Falls back to an interactive d3 2D map (`flat-map.tsx`) when WebGL is missing, the globe chunk fails twice, or you pick "Flat".
  - Shared `useMapData()` provider (`lib/desk/map-data.tsx`) feeds the globe, the flat map, the inspector and the panels from one computation.
  - Selection, hover and fly-to state live in `lib/desk/globe-store.ts`.
  - Layers:
    - news heat (country fill by story count);
    - story columns;
    - breaking rings (under 2 h old);
    - links (arcs between countries that share stories);
    - pins;
    - exchanges (watchlist quotes at exchange cities);
    - day/night;
    - graticule.
  - Country callouts and the Inspector (country / story / pin) are linked with the Intel feed.
  - The Map view keeps all of its tools: Export JSON, Import, Share image (PNG drawn from the flat map), Save to Brain / load / remove brain saves, Drop pin, a "saved only" picture toggle, Coverage ranking, and moving a story to another country in the editable inspector.
- **Phase 3: Ops home.** This is the new default view. It has:
  - SITREP (greeting, stats, world developments, brief link);
  - Layers panel;
  - Intel feed (filters to the selected country; hovering a story highlights its country);
  - Watchlist with sparklines;
  - Alerts ticker (automation notices or fresh headlines);
  - Day dock (next event, task progress, focus timer);
  - scrolling market tape.
  - Under 768 px the globe is not mounted. You get a stacked layout with the 2D map instead.
- **Phase 4: Polish.**
  - Globe hotkeys on Ops and Map: `1`–`8` toggle layers, `Q` switches render quality, `R` resets the view, `P` turns pin mode on or off, `Esc` clears the selection.
  - New Settings → Globe section.
  - Auto-rotate pauses after you interact and while the tab is hidden.
  - Reduced-motion is respected.
  - The lazy import is retried once before falling back.
  - Day task titles wrap instead of being crushed.
  - The Markets index strip is a grid, so no index is cut off.
- **Phase 5: QA.** typecheck, build, tests, browser smoke and screenshot review, plus small fixes (UTC-only zone label and flat-map heat contrast).

- **Follow-up: Clear all notices (Automate).** The "From automations that fired" panel now has a **Clear all N** chip in its
  header (shown only when there are notices). It clears at once, then offers **Undo** inline for 8 seconds (held while you
  hover or focus it), no blocking dialog. Each notice also has a small × dismiss. The clear goes through the desk store,
  so it is saved to `data/instance.json` by the normal host sync and to localStorage, and survives reloads. A
  `automationNoticesClearedAt` watermark is synced with it so another open tab or device cannot write cleared notices
  back; notices fired after the clear still appear. The Ops Alerts ticker reads the same filtered list. Clearing does not
  re-trigger rules (breaking-news dedupe uses each rule's own `seenUrls`). Files: `components/desk/automation-notices.tsx`
  (new), `lib/desk/notices.ts` (+ test), `lib/desk/store.ts`, `lib/host/boot.ts`, `lib/host/revision.ts`,
  `components/desk/automate.tsx`, `components/hud/ops-panels.tsx`.

- **Follow-up: Pages float over the globe (desktop).** SIT, INT, MKT, COM, DAY, IDX, MEM, LOG, AUT and CFG no longer open as a
  full-width sheet over a dimmed globe. They open as a standard HUD panel (same `HudPanel`: glass, corner brackets,
  mono header with the page icon + label + code, × close, HUD scrollbar) centred in the free column of whichever view is
  underneath (Ops or GEO), which stays live around it. The free column is measured, not hard-coded:
  furniture is tagged `data-hud-zone` (status bar / Alerts bar = top, rail / SITREP+Layers or Coverage+Layers = left,
  Intel+Watchlist or the GEO inspector column = right, Day dock / market tape = bottom) and `useHudRegion` recomputes the
  gap between them on resize and whenever a zone changes size (`components/hud/hud-region.ts`). The panel fills that
  region with a 12px gap (width capped at 1000px and centred) and scrolls internally. Only one page at a time; on Ops it
  takes the country inspector's place (picking a country or an Intel story closes the page and shows the inspector).
  Esc or × returns to Ops/GEO; the breadcrumb reads `▸ Ops ▸ News`. Page layouts now respond to the panel width with
  container queries (`sm:` → `@min-[40rem]:` etc. inside the pages), so they go single-column in the ~530–700px column.
  Phones (<768px) are unchanged.
- **Follow-up: Page panels use the Ops overlay controls.** Every control inside the ten centred pages now mirrors the
  reference overlays (SITREP, Layers, Intel feed, Watchlist, Day dock, Alerts):
  - Shared primitives in `components/hud/controls.tsx`: `HudButton` (default / primary / quiet / danger / icon / link,
    plus `--sm`), `HudInput` / `HudTextArea` / `HudSelect` (the status-bar search box), `HudCheckbox` / `HudRadio`
    (the Layers box; radios draw it as a diamond, `role` + `aria-checked`), `HudOptBox`, `HudRow`, `HudSectionLabel`,
    `HudStat`. CSS: `.hud-btn*`, `.hud-input*`, `.hud-opt*`, `.hud-checkbox`, `.hud-range`, `.hud-row*`, `.hud-tile`,
    `.hud-card*` in `styles.css`.
  - `desk/ui.tsx` delegates to them: `Button` → `hud-btn`, `IconButton` → quiet icon, `TextInput`/`TextArea` →
    `hud-input`, `Chip` → `HudRadio` (default) or `HudCheckbox` (`kind="checkbox"` for independent toggles), `Panel` →
    `hud-card` with a mono label header (accent dot, title, kicker) instead of a rounded card with a 20px title.
  - Toggle-style buttons (`tone={x ? "solid" : "ghost"}`) became radios or checkboxes; raw buttons/inputs in the pages
    got the shared classes (rows → `hud-row`, tape cells → `hud-tile`, ranges → `hud-range`).
  - `.hud-page` (FocusSheet desktop panel + mobile wrapper) is an unlayered type/shape skin: base 13px, `text-xl`+ capped
    at 15px, h1 15px, big prices are 18px tabular mono (the largest size in the reference overlays), uppercase labels in
    mono 10.5px, 2px corners, no card shadows.
  - The Layers panel itself now uses `HudOptBox` and `role="checkbox"`, so the reference and the pages share one box.
- **Follow-up: Deep links, brief order, market data sources.**
  - Brief (SIT) order is fixed: Show sources → From your model → From News (queued for the next brief), then pinned,
    market clips, geopolitics/feeds/rail (`lib/desk/brief-order.ts`; old saved orders normalise to this head).
  - Shared navigation intent: `useUi.navIntent` + `openTarget()` / `useNavLanding()` (`components/hud/use-nav-landing.ts`,
    pure helpers in `lib/desk/nav-intent.ts`). The target page applies its state, scrolls the `[data-nav-target]` element
    into view in the centred panel and plays `.hud-flash` (accent glow that fades in ~2.2s; outline only with reduced motion).
    - SITREP brief block (and "Write the brief" chip) → Brief, From your model.
    - SITREP World developments + Intel feed rows → News, that story. If the News filters hide it, the smallest change is
      applied (topic, min score, X only, then a wider window) with a note on the story and a **Restore filters** button;
      a story that left the feeds gets a notice with a link instead.
    - Intel rows no longer select on the globe; the country tag is now its own small button that filters Intel and flies
      to the country (globe clicks still open the inspector). GEO's article inspector gained an **In News** chip.
    - Watchlist rows + Mkt tape → Markets with that symbol selected, This symbol mode, chart scrolled in and flashed (card too).
  - Markets: time range + This symbol / All symbols radios sit directly above the chart. A mono "via <source>" label on
    the chart and cards (amber "· fallback" when the first source failed).
  - Markets data source (Settings): ordered fallback chain (up/down or drag), enable checkbox, last OK / last error per
    source, Test button, masked key inputs for Alpha Vantage, Finnhub, Twelve Data, Polygon. Providers: Yahoo, Nasdaq,
    Stooq, CoinGecko (+ the four key-based). Fetching is server-side (`lib/desk/market-fetch.ts`); parsing, symbol mapping,
    errors and the chain are pure (`lib/desk/market-sources.ts`, tests with recorded fixtures in `__fixtures__/markets`).
    Keys live only in the host's `data/instance.json` (`marketKeys`), can only be changed from the host computer, are sent
    in headers where the API allows, and never reach the browser (only "saved / not saved"). Rate limits pause a source
    for 60s, auth/bot blocks for 5 min. QA hook: `NUZEHUB_MARKET_FAIL=yahoo` makes a source fail on purpose.
- **Follow-up: Optional cloud model providers.**
  - Settings → **AI model** (was "Local model"; id `model` unchanged). Local engines first, then a new **Cloud providers ·
    optional** block: Grok (xAI API), ChatGPT (OpenAI API), Claude (Anthropic API). Each row: enable checkbox, order
    (up/down or drag), model (select of current models + free text, **List models** from the provider's `/v1/models`),
    masked key with Save key / Clear, **Test**, last OK / last error / pause. A privacy note sits here and in the popup.
  - Priority (`lib/desk/cloud-llm.ts` `planChain`, client loop in `lib/desk/ai-route.ts`): Ollama, then LM Studio, then
    the enabled + keyed cloud providers in the user's order (default Grok → ChatGPT → Claude). All cloud providers are off by
    default. Before a request could go to the cloud the local engines are re-probed, and after the last local engine fails
    they are probed again, so a local engine that is up always answers first. A failed / timed-out / rate-limited /
    rejected-key provider is skipped for a while (rate limit 60 s or `retry-after`, bad key or billing 5 min, overload,
    5xx, timeout or network 30 s, bad model 2 min) and the next one answers.
  - Every model feature (brief, chat, news, day, ideas, markets, brain, automate) goes through `askTask`, so all of them use
    the chain. Cloud calls run server-side (`lib/desk/cloud-fetch.ts`, `askCloud` server fn) and stream back as a
    `ReadableStream` of frames, so the brief and chat still stream. Defaults: `grok-4.7`, `gpt-6.1-sol` (Responses API,
    `reasoning.effort: low`, retried without it if a model rejects it), `claude-sonnet-5-5` (Messages API).
  - Keys: same rules as market keys. Stored only in the host's `data/instance.json` (`aiKeys`), changed only from the host
    computer, never returned (the browser only sees "saved"), scrubbed from every error message, and sent only in their own
    provider's auth header (`Authorization: Bearer` for xAI/OpenAI, `x-api-key` + `anthropic-version` for Anthropic).
  - The old refusal is narrowed, not removed: the *local endpoint* field still rejects cloud API hosts (with a pointer to
    Cloud providers), embeddings for Brain search stay local-only, and cloud is only reachable through the opt-in above.
    Wording that promised "no cloud" was updated (popup, Settings, chat, INSTALL.md, this file).
  - Top bar `MODEL` chip shows the provider that actually answered the last request (OLLAMA / LM STUDIO / GROK / CHATGPT /
    CLAUDE, green), or the one the next request would use after a check; the tooltip names the model. When operational, a
    click opens Settings → AI model with the deep-link glow (`openTarget({ view: "settings", section: "model" })`); when
    offline it still opens the setup popup, which now has cloud steps and an **AI model settings** button.
  - QA hooks (server env): `NUZEHUB_AI_BASE_GROK|OPENAI|ANTHROPIC` point a provider at a mock server,
    `NUZEHUB_AI_FAIL=grok,...` makes providers fail on purpose. Tests: `lib/desk/cloud-llm.test.ts` with fixtures in
    `__fixtures__/ai` (bad-key bodies recorded live; stream bodies synthetic from the docs).

Skipped: the optional `CalEvent.location` field (Day events are not plotted on the globe).

## Run

```bash
npm install
npm run dev          # http://127.0.0.1:8080
npm run build && npm run preview
```

## New dependencies

- `react-globe.gl` (^2.38) and `three` (^0.186): the 3D globe, in a lazy chunk of about 530 KB gzip that only desktop loads.
- `@fontsource/jetbrains-mono` (^5.3): a bundled mono font, not loaded from a CDN.
- dev: `@types/three`.
- `public/globe/*.jpg` (~585 KB total) come from the `three-globe` examples (MIT) and are NASA-derived (public domain). See `public/globe/README.md`.

## Switching back to the old look

- Settings → Appearance → Dark theme → pick **GitHub Dark** (or any other theme). Or use Mode → Light / Match Mac.
- The choice is saved. The HUD migration runs only once (`prefs.hudCatalog`), so it will not override you again.
- To drop the 3D globe but keep the theme: Settings → Globe → **Flat**, or press `Q` until it says Flat.
- The old Brief page is still on the rail (SIT). Ops is only the default landing view.
- Old saved prefs load as they are. The new fields (`globe`, `hudCatalog`) are optional and merged over defaults.

## Revert

Each phase is its own commit (`git log`), so `git revert <sha>` undoes one phase.

## v1.1: Second Brain vault and in-app search

- Second Brain vault adapter (`NUZEHUB_VAULT`): Brain notes as Markdown files in the PARA folders, front matter
  compatible with `brainlib`, PARA moves move the file, deletes go to `.brain/trash`, vault edits bump the
  revision. `NUZEHUB_VAULT_MODE=all|cloud-ok`. Optional `NUZEHUB_KEYCHAIN=1` for API keys on macOS.
- Ideas (IDX) are written to the vault too (`type: idea`, new ones in `00 Inbox/NuzeHub Ideas`).
- `NUZEHUB_VAULT`, `NUZEHUB_VAULT_MODE` and `NUZEHUB_KEYCHAIN*` are read from `.env.local` / `.env` like
  `NUZEHUB_TRUSTED_IPS` (Vite does not pass those files to the server's environment).
- Search: results and suggestions open the item inside NuzeHub (News story, saved link in History, idea,
  market symbol) instead of the external site. The item still has its own link out.


## v1.2: Auto-save top stories and Brain Library

- AUT: new **Auto-save top stories** action and template. Every loaded story whose News score (the same
  `Score N.N` News shows) is at or above the rule's minimum is saved to Brain, optionally narrowed by the
  same keyword / topic / source / age filters as Breaking news. Defaults: score 12, last 24 hours, folder
  Resources (`30 Resources`), at most 10 article pages fetched per run (max 25). The template's first timed
  run is one interval after it is created; *Run now* runs it at once.
- The article is read with the same `fetchArticle` as *Save to Brain* on News and written with the same
  layout (now shared in `src/lib/desk/article-save.ts`; manual saves are byte-identical to 1.1). If the page
  is paywalled or cannot be opened, the note still has the title, source, date, link, summary and a line
  saying the full text was unavailable. Optional (off by default): a short model analysis (`newsNote`) from
  the title and summary, only when the full text is missing, capped per run (default 3, max 10); a model
  failure never blocks the save.
- One note per article URL. A story is skipped when any Brain note already has its URL; notes saved by hand
  are never touched. An auto-saved summary-only note is upgraded in place only when a later fetch gets
  strictly better text (retried once); unchanged notes are never rewritten. Handled URLs are kept in the
  rule's `seenUrls` (bounded), so deleting an auto-saved note does not bring it back.
- In the vault, auto-saved notes carry the tag `auto-saved` in `tags:` and the score in the note's source
  line (`Source · YYYY-MM-DD · Score 13.6`). No vault adapter, PARA mapping or `NUZEHUB_VAULT_MODE` change.
- MEM Library: a note opens and closes in place under its row (one at a time), with the full editor (tags,
  distill, index, links, delete). Links, Search results and new captures expand their row and scroll to it.
  New collapsible **Search and filters** section (closed by default, remembered for the session): fuzzy
  text search (same matcher as the Search tab), tag chips, created-from / to dates, minimum score (notes
  with a score), *Auto-saved only*, *All folders*, a result count and Clear. The Search tab (fuzzy and
  semantic) is unchanged.
