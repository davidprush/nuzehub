# NuzeHub web 1.3.5: YTT Stage 1 - the Transcripts queue and RUN NOW report what Second Brain really did (no visual change)

Built on BotMachine on the accepted 1.3.4. Work tree: `/Users/Shared/GrokProjects/ops-centre/nuzehub-web-1.3.5/`. Second Brain is not changed.
(a) `brain youtube videos --json` prints a bare array; NuzeHub read it as an object, so the queue was invisible to it. Both shapes are read now
(new `src/lib/youtube/queue.ts`, used by `src/lib/host/youtube.server.ts`). The queue is used only for the cool-down check, the Backoff stat and the RUN NOW
message; the Channels and Transcripts panels are fed exactly as in 1.3.4 (notes only), so they look and behave exactly as before.
(b) The existing Backoff stat shows the real cool-down ("until 9:52 AM ET"), from the whole-chain cool-down the scheduled run respects or, when every
transcript fetcher is cooling down, the earliest next try of the waiting videos. No cool-down keeps the dash.
(c) RUN NOW does not start a pass during that cool-down (a pass would only use up the videos' attempts) and says so; after a pass it reports the result
("Synced: N found, N queued, N fetched, N errors") in the same status line that used to say "Sync started.".
Layout, styles, theming and every other function and page are unchanged. The installer reads `.env.local` and never writes it.

---

# NuzeHub web 1.3.4: YouTube actions on the Transcripts (YTT) page also work from trusted devices (nothing else changes)

Built on BotMachine on the accepted 1.3.3. Work tree: `/Users/Shared/GrokProjects/ops-centre/nuzehub-web-1.3.4/`.
Cause: `assertYoutubeAction` (src/lib/youtube/guards.ts) allowed an action only from a loopback address, so a trusted device (an address in `NUZEHUB_TRUSTED_IPS`)
saw "YouTube actions can only run on the computer that hosts NuzeHub." when it added a channel.
Fix: the action guard now allows loopback OR a trusted device. The peer is read from the connection's own socket address only (`actionPeer()` in
`src/lib/host/instance.server.ts`, the same classifyPeer and trust list the desk already uses); X-Forwarded-For, Forwarded and X-Real-IP are never read
(the old `getRequestIP()` call in `youtube.server.ts` is gone). The same-origin (CSRF) check and the open-session check are unchanged. A remote
session that is open only with the API key and is not on the trust list keeps the host-only message. The versions are bumped to 1.3.4.
Theme, layout and every other function are unchanged. `.env.local` is neither read nor changed by the installer.

---

# NuzeHub web 1.3.3: trusted devices work under npm run serve (nothing else changes)

Built on BotMachine on the accepted 1.3.2. Work tree: `/Users/Shared/GrokProjects/ops-centre/nuzehub-web-1.3.3/`.
The only code change is `src/lib/host/instance.server.ts`: `peerKind()` and `noteKeyRequired()` use the connection's own socket address
(under vite preview, which `npm run serve` runs, h3 `getRequestIP()` returns nothing; it is not used at all, because the Nitro vercel runtime fills it from X-Forwarded-For): `event.req.runtime.node.req.socket.remoteAddress`;
an IPv4-mapped IPv6 address is turned back into IPv4. X-Forwarded-For, Forwarded and X-Real-IP are never read. The versions are bumped to 1.3.3.
Theme, layout and behaviour are unchanged. The installer APPENDS the AlphaPro and AirClient addresses (read from the SSHush inventory, never printed)
to the existing `NUZEHUB_TRUSTED_IPS` line in `.env.local`: every current entry stays in its place, no other line changes, and the file is saved first.

---

# NuzeHub web 1.3.2: maximise for centred page panels (nothing else changes)

Built on BotMachine from main 7edda74 (the accepted NuzeHub web 1.3.0 plus the README acknowledgement). Work tree: `/Users/Shared/GrokProjects/ops-centre/nuzehub-web-1.3.2/`.
The only code change is `src/components/hud/focus-sheet.tsx`, exactly as in 1.3.1 (a maximise button next to the X on every centred page panel;
Restore puts the panel back; the maximised state is never saved). The versions are bumped to 1.3.2. Theme, layout, functions and
the trusted-devices setting are untouched: the installer never reads or writes `.env.local`.

---

# NuzeHub web 1.3.0: Dec 4 web look restored on top of every 1.2.16 function; the desktop app code moved out

Built on BotMachine from released NuzeHub 1.2.16 (ec9e6f2). Work tree: `/Users/Shared/GrokProjects/ops-centre/nuzehub-web-1.3.0/`.
Visual target: the Dec 4 11:07 AM ET build, 1.2.10 (57159f8). The 1.2.16 and older trees, zips, apply scripts and paste blocks were
not modified. No push, no install. HUDdy stays the default and Slate opt-in; no `#ffffff`.

## Visual (back to 1.2.10)

- Checked out from 57159f8: `src/styles.css`, `src/lib/desk/theme.ts`, `src/components/hud/theme-colors.ts`, the globe view and
  stage, and `focus-sheet.tsx`. That reverts the 1.2.11 HUDdy palette change and the godseye split, the 4 fps and 30 fps idle caps
  and the frame governor, the backdrop-filter removal and the pre-blurred still-globe image, and the 4K textures.
- Removed: `globe-still.ts`, `globe-tags.ts`, `color-matrix.ts` (+test), `globe-fps.ts` (+test), `earth-day-4k.jpg`, `earth-night-4k.jpg`.
  Copies are in `ops-centre/nuzehub-desktop-standalone/web-side-removed-from-1.3.0/`.
- Kept from 1.2.16: the slim single Day row (Focus aligned with Next Event and Tasks, globe centred, Tasks showing the first task
  plus "+1 more"), the 1.2.14 globe centring, and the feed chip title in the top bar.
- A saved 1.2.11 to 1.2.16 theme of "godseye" or "huddy" opens as "hud" (the Dec 4 palette).

## Functions

Every 1.2.11 to 1.2.16 functional change is kept: Transcripts run-record fix, error boundaries, lazy panels, saved view, look-sync,
rail tips, serve script, LaunchAgent. Only the NuzeHub.app-only code paths were removed (time.ts `inMacApp`, boot.ts app alias,
desk wording); they are frozen in `ops-centre/nuzehub-desktop-standalone/`.

---

# NuzeHub 1.2.16: Transcripts run records no longer crash the desk, and one failing page can no longer take it down

Built on BotMachine from released NuzeHub 1.2.15 (tag `v1.2.15`). Work tree: `/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.16/`.
The 1.2.15 and older trees, tags, zips, apply scripts and paste blocks were not modified. No push. HUDdy stays the default and
Slate opt-in; no `#ffffff`. Synthetic data only in tests.

## What went wrong on AirHub

The desk showed a full-page "Something went wrong" with `Objects are not valid as a React child (found: object with keys {id,
kind, dry_run, started, finished, channels, found, queued, errors})`. It began on the Transcripts (YTT) page, and then on `/` too,
because the desk reopens the last page you used (the saved view, kept in the browser), so a reboot did not help.

- Root cause: Second Brain's `brain youtube status --json` sends `last_run` as the newest row of its runs table, an object.
  NuzeHub typed it as a string (`src/lib/youtube/types.ts`) and drew it as text: `src/components/desk/transcripts.tsx` line 224,
  `<Stat label="Last run" value={status.last_run || "—"} />`, which put the object in `<dd>{value}</dd>`. It was fine while `last_run`
  was null, and broke when the first run was recorded.
- Fix 1 (the page): the Sync and health panel now has a readable Last run block: the run kind, a `dry run` badge, when it finished
  (ET), and its counts (`12 channels · 38 found · 5 queued · 1 error`, errors in the error colour when above zero), or `No run yet`.
- Fix 2 (the API boundary): `src/lib/youtube/status.ts` (new) turns whatever the status holds into plain values: `normalizeRun`
  (the old string shape is kept as the finish time; the new row becomes typed fields; anything else is no run), `normalizeStatus`
  and, in `snapshot-core.ts`, `normalizeSnapshot` for the whole snapshot (channels, playlists, items, settings). The host runs
  the CLI's status through it (`snapshotFromNotes`), the browser runs every server answer through it twice (`client.ts` and the
  store's `setSnapshot`, so an installed `store.ts` kept as a local fix is still covered). The API contract: `status.last_run` is now
  `RunRecord | null` (a typed object), never a string; a string from an older Second Brain is converted.
- Fix 3 (containment): `src/components/desk/panel-boundary.tsx` (new). Every page has its own error boundary inside its sheet, the
  background runners (Transcripts loader, Hazards runner, Automate runner) have silent ones, and the larger Transcripts panels
  (Channels, Sync and health, Get transcript, Advanced search, Transcripts list, AUT, CFG) each have a compact one. A failure shows a
  small card with the reason, Try again and Back to Ops; the rail, the top bar and every other page keep working, and a boundary
  tries again by itself when new data arrives. The last-resort router error page (`src/lib/error-component.tsx`) now uses the HUDdy
  colours instead of a light page and has Reload and Open Ops buttons; Open Ops resets only the saved view
  (`src/lib/saved-view.ts`).
- No server-side or saved-data migration is needed: the saved view is browser state, and the fixed page now draws, so it can stay.

## Tests

- `src/lib/youtube/status.test.ts` (12 tests) and `src/lib/saved-view.test.ts` (2) join `npm test`: the exact crash record, the old
  string shape, the new shape, null, junk in every field, plain-leaves checks, the readable summary and the ET time.
- `tests/yte/run-record-1.2.16.test.mjs`: in a real browser against the built bundle, with a fake `brain` sending `last_run` as the
  row, a timestamp string, nothing, junk and a nested object: the Transcripts page draws with the right summary, `/` after a reload
  (saved view) draws, nothing prints `[object Object]`; a saved view of Transcripts in the version 12 shape, the old `map` id and an
  unknown id open the desk; a poisoned Ideas item shows only the Ideas error card while the rail, another page and Back to Ops work.
  1.2.15 fails the first of these exactly as it did on AirHub.

Pairs with NuzeHub.app 0.1.9 (unchanged; the app loads the desk from the server).

# NuzeHub 1.2.15: 1.2.14 plus one test fix (the release that ships the 1.2.14 work)

The tree is `v1.2.14` (commit `fd3a9a119ff2dbcca2466798f477bb43919814b3`, tag kept as it was, never released) plus:
- `tests/yte/globe-draws-1.2.11.test.mjs` now waits for the WebGL canvas (`canvas[data-engine]`). 1.2.14 added a second canvas
  inside `.globe-stage-canvas` (`.globe-tag-canvas`, the canvas-drawn tags), so the old selector matched two elements and
  Playwright stopped on its strict-mode rule. A test fix only: no source under `src/` changed.
- Version strings 1.2.14 to 1.2.15 (package.json, lock file, `bin/nuzehub.mjs`, `ops-app.toml`, the S7 tests, INSTALL.md) and the
  paste blocks moved to `paste-blocks/1.2.15/` with their own pinned apply script.

Everything described under 1.2.14 below is in this release. Released with NuzeHub.app 0.1.8 (unchanged).

## Known issues in 1.2.15 (measured on BotMachine's M1, real NuzeHub.app 0.1.8 and Brave, 13:44-13:50 ET)
- Idle CPU with the globe spinning (Photo mode): 52.8% in NuzeHub.app (Brave 56.9-58%). The old app showed 15.8% only because
  its globe drew about 4 fps in that harness; 1.2.14 animates it at about 46 fps. The 15% target is not met.
- Single frames of 52 to 61 ms on drag, open Brief and close News in the app (target: none over 50 ms). Brave once stalled
  417 ms opening Brief.
- Panels open in 129 ms (Brief), 90 ms (News) and 57 ms (close), all under the 300 ms target.
- Next (1.2.16, not started): a perf batch, with a 30 fps idle spin, 60 fps while dragging or interacting, idle CPU well down
  from 52.8%, and no frame over 50 ms.

# NuzeHub 1.2.14: a smooth globe in NuzeHub.app, the built bundle on AirHub, a slim one-row Day panel

Built on BotMachine from released NuzeHub 1.2.13 (tag `v1.2.13`; zip sha256
`e2e790fba0e829740e50b05e70587aca883290ffda7d3395aacaed9801b0c5a2`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.14/` (branch `release-1.2.14`). Approved by David via Brainstorm after
his 89 s recording of NuzeHub.app 0.1.7 on 1.2.13 (56 fps, 250 single-frame drops, 0.38 to 0.60 s stalls on Brief, News
and Layers, a lagging drag, jittering labels, a dark low-res texture). Pairs with NuzeHub.app 0.1.8. The 1.2.13 and older
trees, tags, zips, apply scripts and paste blocks were not modified. No push. HUDdy stays the default and Slate opt-in;
no `#ffffff` (0 pure-white pixels in every screenshot). Synthetic data only in tests. Measurements: `REVIEW.md` and
`evidence/fps/` in the work folder.

- **No re-blur of a moving globe:** WebKit re-composited every `backdrop-filter` and CSS `filter` over the WebGL canvas
  on every frame. 1.2.14 has no backdrop-filter anywhere: panels are tinted glass while the globe is live, and while a
  page is open (the globe is stopped) they show a pre-blurred still of the globe (`--globe-still`, made once per
  open). Panel animations use only transform and opacity.
- **60 fps drag and spin, labels in step:** the theme tint is applied in the globe shader (a colour matrix) instead of a
  CSS filter on the canvas; country tags are drawn on a 2D canvas in the same frame as the globe (no DOM tags lagging a
  frame behind); transparent meshes are culled. The frame governor runs at 60 while you use the desk and idles at 30
  only when the window is not focused and nothing has moved for 120 s; it stops while the window is hidden or covered
  or a page is open.
- **Panels open at once:** Brief and News are mounted ahead of time while the desk is idle (requestIdleCallback), so
  Brief, Brief to News, closing News and the Layers rail switch no longer build their page on the click.
- **Sharper, brighter texture at no CPU cost:** 4K day and night textures (`public/globe/earth-*-4k.jpg`, made by
  `scripts/make-globe-textures.py`, highlights capped at 248 so nothing is pure white) are uploaded once to the GPU.
- **Built bundle on AirHub:** `npm run serve` (`vite preview` on 0.0.0.0:8080, strict port) serves the built app with its
  server functions and the same `allowedHosts`. The 1.2.14 apply script switches the stock LaunchAgent from `npm run
  dev` to `npm run serve` (backup first, plutil-checked, reloaded only if loaded); a custom LaunchAgent is left alone.
  The store.ts keep rule and the allowedHosts line are kept.
- **Day panel, one slim row (added scope):** Next Event, Focus (25M, 50M) and Tasks sit side by side in one 48 px row
  (was 121 px and two rows). Tasks shows the first open task with `+N more` on its label row (every open task in the
  tooltip). The column dividers run the full height; the stray line inside the right edge (the task progress bar
  spilling past the panel) is gone. The globe is centred in the band between the header and the Day panel (within 1 px
  at every size; it sat 62 px low).
- **1.2.13 leftovers closed:** rail tooltips are narrowed so the longest (Transcripts) clears the left panels' chrome by
  4 px or more; Share screenshots are taken of the whole button row; no tags show through the glass at 1024 (the canvas
  tags are not drawn while a page is open).
- **Tests:** `tests/yte/layout-1.2.14.test.mjs` (Day row height, full-height dividers, no stray lines, no spill, 25m/50m,
  `+N more`, the first task at least 80 px, globe centring, no backdrop-filter, still behind panels, no tags under the
  glass, rail tooltip clearance, HUDdy and Slate at 1024, 1280 and 1440); unit tests for the colour matrix, the globe
  centre and the Day summary; 1.2.8 and 1.2.13 layout tests updated for the slim Day row and the canvas tags; the paste
  harness adds serve-switch, serve-already, la-custom and dev-page-stops cases.

# NuzeHub 1.2.13: one-row Alerts ribbon, scroll cue below the page, rail tooltips beside their icons, whole Sitrep button, readable Share brief

Built on BotMachine from released NuzeHub 1.2.12 (tag `v1.2.12`, object `5caffb87`, commit `a25b120f`; zip sha256
`c7b1bd52dff18f49c9bdb50b22ca428a358f034f3ffa7b5f7bcd255ecce40c5c`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.13/` (branch `release-1.2.13`). A polish round after a visual review
of 1.2.12 (items 1-6). The 1.2.12 and older trees, tags, zips, apply scripts and paste blocks were not modified. No
push. HUDdy stays the default, the Settings modal stays opaque, and there is no `#ffffff`. All 1.2.12 fixes stay,
including the reduced-motion `transition-duration: 0s !important` rule. Synthetic data only in tests.

- **1, Alerts ribbon on one row:** the ribbon wrapped to two rows at every width because 1.2.12 wrapped below 48 rem
  and the ribbon is only 280, 536 and 696 px wide. Each alert is now a flex row whose text is a flex item, so the text
  stays beside the label, time, tag and counter when it fits and drops to its own row, on whole words (two lines at
  most, no ellipsis, the full text in the tooltip), only when it does not. It is plain CSS. The alerts share one grid
  cell, so the ribbon is as tall as its tallest alert and keeps one height while it rotates (a long alert makes the
  ribbon taller for the others). A short alert is one row at 1280 and 1440.
- **2, Scroll cue and News header:** the `Scroll for more` cue no longer overprints text. A 24 px strip below the
  scroller of every page panel (News, Brief, Settings, ...) holds the cue, so no text can sit under it. The strip is
  there whenever the page scrolls, so the scroller keeps one height from the top to the end of the page; the cue
  goes at the end. The News header is compact: Refresh, Show filters and Show article view share one row (labelled
  `Filters` and `View` on a narrow page; the buttons keep their full accessible names), and the eyebrow line goes.
  At 1024 News shows two whole stories (1.2.12 showed one and a sliver).
- **3, Rail tooltips beside their icons:** the tooltips floated 327 px from their icon. Each is now a solid label chip
  placed on its own icon (the rail is 56 px wide and the panels start 12 px beyond it, so a tooltip cannot sit beside
  an icon and also stay clear of the panels). It is level with the icon, at most 64 px wide, opaque, and covers no panel, no
  Layers row and no globe marker. `tipPlace` still moves a tip off the panels if the rail ever changes.
- **4, Write the brief on your model:** the button shows whole at 1440 (1.2.12 hid it at every width). The Sitrep
  density steps are reordered so the button costs only the lossless `tight` step (tighter gaps) and the cyclone and
  hazard line stays at 1024 and 1280, where the button gives way instead. It is never half cut.
- **5, Share brief (disabled):** the text is `--color-muted` at full opacity (1.2.12 used 0.45 opacity, 2.4 to 3:1) with a
  dashed, transparent button, so it still reads as disabled. Measured on pixels: 5.7:1 or better in HUDdy and 7:1 or
  better in Slate.
- **6, Evidence:** the `fix02-world-*` shots are cropped from the `World developments` heading to the list.
- **Tests:** `tests/yte/layout-1.2.13.test.mjs` (ribbon, cue, news, tip, sitrep, share at 1024/1280/1440; set
  `NUZEHUB_YTE_THEME=slate` for Slate) fails on 1.2.12 (set `NUZEHUB_YTE_BASELINE_URL` to log those failures) and passes
  on 1.2.13. `layout-1.2.12.test.mjs` no longer counts the rail itself as a panel. New unit tests: `rail-tip-1213`,
  `sitrep-priority-1213`.
- **AirHub paste block:** `paste-blocks/1.2.13/` keeps the 1.2.12 rules.
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.13`.

# NuzeHub 1.2.12: whole Sitrep at 1024/1280, clear rail tooltips, ET alert times, scrolling pages say so, install check fix

Built on BotMachine from released NuzeHub 1.2.11 (tag `v1.2.11`, object `33d83a4c`, commit `9b9a060d`; zip sha256
`5ab2fa3ccf86fe91d5afacdbf9afc3db9d399e004c4d98dac788d29d25b73594`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.12/` (branch `release-1.2.12`). One small fix round after David's
Dec 4 tests of 1.2.11 (items 1-6) plus four defects he added the same afternoon (items 7-10). The 1.2.11 and older
trees, tags, zips, apply scripts and paste blocks were not modified. No push. HUDdy stays the default, the Settings
modal stays opaque, and there is no `#ffffff`. Synthetic data only in tests.

- **1, Write the brief button:** the Sitrep button under World Developments shows whole or not at all. It used to be
  cut in half at the panel bottom (1024, 1280 and 1440). It is measured against the room left in the panel and
  hidden when it does not fit whole.
- **2, World Developments titles:** titles wrap to two lines at 1024x768 and 1280x800 like at 1440 (1.2.11 clamped
  them to one line with an ellipsis, `drought cuts harves...`) and three whole items stay visible. The panel takes the
  first of seven density steps (0 full ... 6 no hazards summary) whose three rows fit (`src/lib/desk/sitrep-density.ts`): the source line, the top
  hazard line, the stat tiles (they become one strip), gaps and leading, the greeting line, and last the hazards
  summary give way. Every dropped line is still in a tooltip or one click away. The same steps run in HUDdy and Slate.
- **3, History and Brief rail tooltips:** they no longer cover the Layers rows (the E and the row number of
  `Exchanges`). A tooltip that would sit on a HUD panel moves right of the panels it would cover
  (`tipPlace` in `src/lib/desk/rail-tip.ts`); the tip is placed after it renders, from state, so it also holds at 1024.
- **4, Alerts times:** the ribbon time carries an ET label (`15:47 ET`, `clockET` in `src/lib/desk/time.ts`).
- **5, LM Studio wording:** both parentheticals are gone from the apply script and the paste block pre-check. LM Studio
  stays a silent fallback. The harness checks that `LM Studio` appears in neither the block nor the apply output.
- **6, Apply page check:** the apply script recognises a dev-served page (the TanStack Start dev entry
  `/@id/virtual:tanstack-start-dev-client-entry` and `/@vite/client`, as on AirHub with `npm run dev`) and passes it;
  built pages still need the `/assets` check. A regression test feeds that exact HTML to the 1.2.11 and 1.2.12 apply
  logic (1.2.11 stops). The paste block has no `#` comment lines (the harness asserts that).
- **7, Settings modal:** the Appearance form is taller than the modal at every width and it already scrolled, but
  nothing said so (the scrollbar is a 10 px themed bar that overlay-scrollbar systems and headless screenshots hide).
  A page panel now shows a themed fade and a `Scroll for more` cue on its bottom edge while there is more below, and
  drops it at the end of the page. The modal stays opaque. The layout test scrolls to the last Appearance control and
  checks it is visible and not covered, checks the scrollbar style, the cue, and opacity.
- **8, Brief at 1024:** the same cue and scrollbar; Natural hazards rows wrap instead of cutting names at narrow
  widths; the test checks no Geopolitics card is clipped or wider than the panel.
- **9, Alerts ribbon:** the text is no longer cut mid-word (`GERMANY Germ...`). Below 48 rem of ribbon width (1024,
  1280 and 1440 on Ops) the time, tag and counter sit on the first line and the text takes its own row on whole words,
  two lines at most. It is plain CSS on the ribbon width (a container query), not a measurement, in both themes, and
  the row is always two lines tall, so the ribbon keeps one height while it rotates and the panels below do not jump.
- **10, News at 1024:** the list scrolls with the visible scrollbar and cue, and on a narrow page (under 40 rem) each
  story keeps source, title (two lines), score, pin and actions; the summary and the match line move to the wide page,
  so at least two stories show at 1024 (1.2.11 showed one) and the list says there is more.
- **Sitrep layout stability:** the panel measures sizes (not flex read-back), re-measures after fonts and feeds settle, and
  its World Developments list hides its own scrollbar so the wrap cannot change under it.
- **Tests:** `tests/yte/layout-1.2.12.test.mjs` (titles, whole elements, tooltips, ET, wrap, Settings, Brief, News at
  1024/1280/1440; set `NUZEHUB_YTE_THEME=slate` for Slate) fails on 1.2.11 (set `NUZEHUB_YTE_BASELINE_URL` to log
  those failures) and passes on 1.2.12. New unit tests: `time-1212`, `rail-tip-1212`, `sitrep-density`.
- **AirHub paste block:** `paste-blocks/1.2.12/` keeps the 1.2.11 rules without the leading `#` line.
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.12`.

# NuzeHub 1.2.11: faster desk, Brief sections, plain HUDdy default, Markets and feed fixes, install finishes itself

Built on BotMachine from released NuzeHub 1.2.10 (tag `v1.2.10`, object `a8ea5636`, commit `57159f89`; zip sha256
`a8dd26dac8c55b0a8109bcd4b29832fa1da3d4eea6f7bef97b2415bfaaaf4b49`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.11/` (branch `release-1.2.11`). The 1.2.10 and older trees, tags,
zips, apply scripts and paste blocks, and NuzeHub.app 0.1.7 were not modified. No push. Synthetic data only in tests.

- **Speed (globe):** 1.2.10 never paused the globe render loop (30k-48k WebGL draws every 2 s even under the
  Settings modal; about half a CPU core at idle). The globe now spins at 4 fps while you only watch it, runs at full
  rate while you drag, scroll or point at it (and during camera flights and the intro), and eases the frame interval
  back to the idle rate over 0.8 s after 1.5 s without input, so there is no stutter. Auto-rotate is time based, so
  the spin speed is unchanged. The loop is stopped outright (no draws) when the tab is hidden, Settings or a page
  panel covers the globe, or the canvas is off-screen (IntersectionObserver), and it resumes at once with a fresh
  frame. On unmount the renderer is disposed and its WebGL context released. Policy in `src/lib/desk/globe-fps.ts`;
  tests `globe-fps.test.ts` and `tests/yte/globe-draws-1.2.11.test.mjs` (0 draws in 2 s under Settings; 1.2.10
  fails). Story ranking is cached per input (30 s clock bucket), so Brief, Chat, Ideas, Markets and News no longer
  re-rank several times per render.
- **Code split:** every panel, the hazards page and the background runners load as their own chunks and are fetched on
  idle after first paint, so first opens do not wait. The globe's vendor code is split by package, and three-globe's
  unused WebGPU path (heatmaps only) resolves to a stub. No client chunk is over 500 kB (1.2.10: globe-view 1,931 kB,
  routes 977 kB), and the two INEFFECTIVE_DYNAMIC_IMPORT warnings (`ai-route.ts`, `host/api.ts`) are gone (those
  modules are needed at boot, so their imports are now static). Chunk groups are not size-split (a size split once
  put globe-libs parts on an import cycle and the globe failed to load). `scripts/build-chunks.test.mjs` checks chunk
  size, the warnings and that no client chunk sits on a static import cycle.
- **1-2, Brief:** the model is asked for tagged lines and the app composes the three sections (`## Now`,
  `## Worth watching`, `## What connects them`) itself, one item per story with its link; prompt echoes and filler are
  dropped. The Ops Sitrep excerpt follows from the same text.
- **3, Chat model:** the default is an installed Ollama model (general models first, coder models skipped); LM Studio is
  only a silent fallback. A saved model that is no longer installed is replaced.
- **4, Themes:** plain **HUDdy** is the default theme; **HUDdy Slate** is opt-in; **God's Eye HUD** keeps the previous
  HUDdy look under its own id. NuzeHub.app 0.1.7 already maps HUDdy to this theme. The Settings appearance note
  names HUDdy as the default.
- **5, Automate notices:** inside NuzeHub.app the notice explains that desktop alerts are not available in the app yet;
  the status block is left-aligned.
- **6, Times:** Automate, History and Ideas timestamps show an `ET` label (America/New_York).
- **7, Ideas:** titles wrap to two lines; the list opens on the last 7 days with chips for 30 days and all, and a count
  of older ideas.
- **8, Day:** the week strip shows a count (`2 items`) or nothing.
- **9, Transcripts:** settings keys stay on one line (the key column is at least as wide as its key).
- **10, History:** quote chips are labelled "Price at save time" with the save time.
- **11, Markets:** the tape has no empty cells; quotes that are zero, failed, missing or more than 7 days old are left
  out and named in a note (US Private Equity sat at 0.00); the arrows sit in a header row.
- **12, Feeds:** The Washington Post feed (`www.washingtonpost.com/arcio/rss/`) no longer answers, which left the desk
  at 18/19. It now uses `feeds.washingtonpost.com/rss/world`, and saved settings are repaired on load. Failed feeds
  are named in the Feeds chip tooltip and on News.
- **13, Rail tooltips:** a rail tooltip (HISTORY, BRIEF) moves clear of the Layers panel header.
- **14, World Developments:** the list has its own whole-row viewport that always shows at least three whole items at
  1024, 1280 and 1440; the brief excerpt below it gives up space first. On windows under 861 px tall each item is one
  clamped title line with the source in its tooltip; under 781 px (1024x768) the Sitrep gaps tighten and the top
  hazard moves into the hazards summary tooltip.
- **Tests:** new unit tests for each fix; `tests/yte/layout-1.2.11.test.mjs` (World Developments, rail tooltips,
  Markets tape, Transcripts keys at 1024/1280/1440) fails on 1.2.10 and passes on 1.2.11.
- **Dependencies:** `npm audit fix` (no `--force`): cross-spawn 7.1.2 and minimatch 11.0.10 (eslint dev dependencies).
  `npm audit` reports 0 vulnerabilities.
- **AirHub paste block:** `paste-blocks/1.2.11/` keeps the 1.2.10 rules. The apply script now finishes the install:
  `npm ci` and `npm run build` in the NuzeHub folder, `launchctl kickstart -k` of NuzeHub's own LaunchAgents only
  (`net.secondbrain.nuzehub`, `nuzehub`), a health poll (up to 120 s) and a check that the served page is the new build,
  so NuzeHub.app shows content. The harness covers these steps with stubs.
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.11`.

# NuzeHub 1.2.10: World Developments cards, full crumb at 1440, host name wrap

Built on BotMachine from released NuzeHub 1.2.9 (tag `v1.2.9`, object `34d44b6d`, commit `09eeba5e`; zip sha256
`828c39955086a301b51ee32820e96a8a2b668055879529accf6961335e4953ee`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.10/` (branch `release-1.2.10`). One focused round after David's
Dec 3 tests of 1.2.9. The 1.2.9, 1.2.8, 1.2.7 and 1.2.6 trees, tags, zips, apply scripts and paste blocks, and
NuzeHub.app 0.1.7 were not modified. No push. Settings modal opacity, HUDdy as the default, and the no-`#ffffff` rule
are unchanged.

- **1, World Developments:** Sitrep headline items (not only 02) now use a two-line whole-word clamp and a tooltip
  for the full title, so a long card stays inside the panel at 1024 px instead of being cut at the panel edge.
  The Sitrep body also keeps those rows whole (the same whole-row clip already used on Intel Feed).
- **2, Top-bar breadcrumb:** At 1440 px and wider the full crumb (for example `Ops ▸ Settings`) stays visible and is
  never mid-word truncated to `Ops ▸ S...`. Below 1440 the crumb collapses to the last segment, at a segment boundary.
  The search field can shrink so the crumb has room at 1440.
- **3, Host / desk name:** A long display name in the Sitrep greeting (status area) wraps onto at most two lines with
  a tooltip, instead of being cut. The greeting keeps a `data-desk-name` hook for the layout test.
- **Tests:** `tests/yte/layout-1.2.10.test.mjs` checks all three items at 1024, 1280, 1440 and 1920. It fails against
  the 1.2.9 build (set `NUZEHUB_YTE_BASELINE_URL` to a 1.2.9 preview to log those failures) and passes on 1.2.10.
  The existing opaque-modal check is unchanged. The test needs a loopback preview: `NUZEHUB_YTE_LAYOUT_URL` or
  `NUZEHUB_YTE_URL`.
- **AirHub paste block:** `paste-blocks/1.2.10/` keeps the 1.2.9 rules (scp fetch, `PIN=` = script sha256, zero `!`
  characters, `/bin/zsh -f`, swap reported only, one pre-check, no doubled slash) and sets the host in two lines:
  `H=david@botmachine` then `H=$H.local`, with `SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases`. The paste
  harness asserts that form.
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.10`.

# NuzeHub 1.2.9: Settings modal is fully opaque

Built on BotMachine from released NuzeHub 1.2.8 (tag `v1.2.8`, object `da04b92a`, commit `afde0cab`; zip sha256
`152d9ffbae02fbbb680774d45f9a758593f7193d6c7154ce877a776d16cb78fb`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.9/` (branch `release-1.2.9`). One small round after David's 1024 px
check of 1.2.8, which confirmed the three 1.2.8 fixes and caught Intel Feed headlines showing through the Settings
modal in HUD and Slate. The 1.2.8, 1.2.7 and 1.2.6 trees, tags, zips, apply scripts and paste blocks, and
NuzeHub.app 0.1.7 were not modified. No push.

- **Settings modal opacity:** The modal is a `HudPanel`. In 1.2.8 that panel was glass: HUD mixes `--surface-solid` at
  80% with a `backdrop-filter` blur, and Slate uses `--glass` (`rgba(9, 14, 24, 0.7)`) plus the same blur, so page text
  (Intel Feed headlines on the right at 1024) showed through the body. Other themes already used an opaque
  `--surface-solid` background, but still inherited the panel blur. 1.2.9 adds `hud-panel--modal` on the Settings
  panel and paints it with each theme's own `--surface-solid` (none is `#ffffff`), with `backdrop-filter: none`,
  `opacity: 1` and `isolation: isolate`. Nested body, card and card-head layers also drop any backdrop filter, so they
  cannot sample the page behind the panel. The scrim behind the modal is unchanged.
- **Tests:** `tests/yte/opaque-modal-1.2.9.test.mjs` opens Settings at 1024x768, 1280x800 and 1440x900 in all 11 themes,
  injects a high-contrast striped probe behind the panel (same stacking context, under the panel and over the scrim)
  and samples the body at left, centre and right. It fails against the 1.2.8 build (18 findings: HUD and Slate at all
  three sizes, including the right side off the panel colour) and passes on 1.2.9. It needs a loopback preview:
  `NUZEHUB_YTE_LAYOUT_URL` or `NUZEHUB_YTE_URL`.
- **AirHub paste block:** `paste-blocks/1.2.9/` keeps the 1.2.8 pattern (scp fetch, `PIN=` = script sha256, zero
  `!` characters, `/bin/zsh -f`, swap reported only, one pre-check, no doubled slash in paths).
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.9`.

# NuzeHub 1.2.8: CFG fields fully visible, Settings modal that fits, whole hazards line, Day dock tasks that wrap

Built on BotMachine from released NuzeHub 1.2.7 (tag `v1.2.7`, object `68e6066f`, commit `2f3abbe8`; zip sha256
`2d798e5e25b7f4a6dca23826d9bf904bcbd10d9d847fcc545bb8ce1b67a36f43`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.8/` (branch `release-1.2.8`). One small round after David's 1024 px
(AirHub width) checks of 1.2.7. The 1.2.7 and 1.2.6 trees, tags, zips, apply scripts and paste blocks, and
NuzeHub.app 0.1.7 were not modified. No push.

- **1, CFG Sources card:** `SOURCES.ORDER` and `SOURCES.MANUAL.PATH` are now an auto-height wrapping field
  (`WrapField` in `transcripts.tsx`), so the whole value shows at 1024 px (the one-line input cut
  `takeout,manual,opml,ytsubs,data-api` at `dat`). Enter commits; it never adds a line break. Pages that scroll
  (Transcripts, Settings and the other page overlays) now show an obvious 10 px scroll bar with an accent thumb
  (`hud-scroll--page`); the thin 25% accent bar was easy to miss, so a long card looked cut off by the bottom HUD bar.
  Every CFG control can be scrolled fully into the visible area above the bottom bar.
- **2, Settings modal:** Settings is a modal over the dimmed panels, so it no longer squeezes into the 280 px strip
  between them at 1024 px. It takes up to 840 px (never less than the free centre), centred right of the rail, from
  under the top bar to the bottom edge. Appearance is the first section, so the theme radios are in view without
  scrolling. A card head now wraps instead of stacking its title one word per line: `X account  Not linked` stays on
  one or two lines and `Reset to defaults` drops to its own right-aligned row when the two do not fit side by side.
- **3, Sitrep hazards line:** `Hazards  0 M5+ (24h) · 7 storms` is row one (with the arrow); the most severe item
  (`65 kt Tropical Cyclone ...`) is row two and wraps. No ellipsis at any width (the old line gave the item 28 px).
- **4, task tile:** the Day dock `Tasks` tile showed `Name th…` at 1024 px, hiding `the topics this desk should
  favor`. In a dock narrower than 28 rem the dock is two columns (Next event, Focus) with Tasks on its own full-width
  row, and Next event and Tasks titles wrap up to three lines with the full title as a tooltip. At 28 rem and wider
  the dock stays three columns, as before.
- **Tests:** `tests/yte/layout-1.2.8.test.mjs` checks all four items at 1024x768, 1280x800 and 1440x900 (CFG controls
  reachable, above the bottom bar and uncovered, values whole, scroll bar at least 8 px; Settings X label at most two
  lines, Reset inside its card, Dark theme radios in view; hazards line without ellipsis or overflow; Tasks title not
  cut). It fails against the 1.2.7 build (19 findings across the three sizes) and passes on 1.2.8. It needs the
  synthetic hazard feed: `NUZEHUB_YTE_LAYOUT_URL` points at a preview started with the fake-fetch preload.
- **AirHub paste block:** `paste-blocks/1.2.8/` keeps the 1.2.7 pattern (scp fetch, `PIN=` = script sha256, zero
  `!`, `( set -e -o pipefail`, `cd ~`, `/bin/zsh -f`, swap info only, one pre-check, no doubled slash).
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.8`.

# NuzeHub 1.2.7: CFG layout, themes you can see, globe tags, clean brief, one story count, no duplicate stories

Built on BotMachine from released NuzeHub 1.2.6 (tag `v1.2.6`, object `667f300e`, commit `0aca7a1e`; zip sha256
`e722bc3421de76d588d9f71416b152a235c066b986ad18bda1c705a603d87b4a`). Work tree:
`/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.7/` (branch `release-1.2.7`). The 1.2.6 tree, tag, zip, apply script and
paste block were not modified. No push.

- **1-2, CFG Sources (Transcripts page):** settings rows are a key + control line with the help text across the full
  row, so help wraps less. Keys break only after a dot and never run under the control (`RATE.BACKOFF_MAX_S` keeps
  its S); the checkbox has its own column and no longer overlaps `SOURCES.MANUAL.ENABLED`. List and long values
  (`SOURCES.ORDER`, paths) get a full-width input that shows the whole value (`takeout,manual,opml,ytsubs,data-api`)
  plus a tooltip. In a narrow panel the key, control and help stack. `src/lib/youtube/setting-layout.ts` + test; the
  fixture rows now include the CFG keys that showed the faults.
  The Transcripts page also splits into two columns only when its own column is wide enough (container query
  `@2xl`, was the viewport `lg` breakpoint): the page sits between the HUD panels, so at 1024-1440 px windows the CFG
  card was squeezed to 2-318 px. It now stacks below the sources column at full page width there (two columns again
  on wide windows). Test: `tests/yte/cfg-page-1.2.7.test.mjs` (natural layout at 1024, 1152, 1280, 1366, 1440).
- **3, themes:** every theme now changes the dashboard, not only the panels: the globe gets a per-theme treatment
  (Slate desaturated steel, Graphite monochrome, Neon violet, Midnight deep, GitHub muted, the light themes bright on a
  light stage without the night sky), the atmosphere takes the theme accent (God's Eye HUD keeps its own), and the
  top-bar lockup names the theme in use (`// HUDdy Slate`; HUD keeps `// God's eye`). Choices persist across reloads.
  HUDdy Slate also gets its own chrome (rounded panels with a steel header band, no corner brackets, pill chips,
  round status dots, 70% glass), so it no longer reads as a recolored God's Eye HUD; HUD stays the default, unchanged.
- **4, globe country tags:** `src/lib/desk/tag-layout.ts` places tags in priority order (most stories first), tries
  right, left, above and below each point, and culls a tag that would collide with a higher-priority tag, leave the
  viewport or sit over a HUD panel. Far-side tags stay hidden. Test: `tag-layout.test.ts`.
- **5, brief:** `src/lib/desk/brief-clean.ts` strips echoed prompt instructions ("Write ## Needs attention now, then
  ..."), turns the three section names into real headings and splits inline dash runs into lists. It runs before a
  brief is saved and when an older brief is shown. The Sitrep excerpt shows the first section heading and its list
  instead of one flattened paragraph. Test: `brief-clean.test.ts`.
- **6, whole rows:** Intel feed and Watchlist clip a partly visible last row (and settle on row edges when scrolled),
  so no row is cut in half at the panel bottom. `src/lib/desk/whole-rows.ts` + test, `use-whole-rows.ts`.
- **7, one story count:** the header Stories chip, Sitrep and Intel feed now share one ranked, de-duplicated list
  (`src/components/hud/use-ranked.ts`). The old gap (619 in the header vs 593 in Sitrep/Intel) came from two
  sources: the header counted every story fetched from the enabled feeds, while Sitrep and Intel counted the ranked
  list, which drops stories older than 7 days and stories hidden by blocked sites, keywords or concerns. The header
  tooltip now says where the rest went (fetched, duplicates merged, older than 7 days, hidden by filters).
- **8, cross-source dedupe:** `rankStoriesWithStats` merges the same story from different outlets by canonical URL
  (scheme, www/m/amp, tracking parameters and trailing slash ignored) or by title similarity (Dice >= 0.6 on
  normalised title words, within 72 h, with no conflicting named entities, so "Russia and Ukraine" never merges with
  "Russia and Iran"). The highest-ranked copy stays and lists the others as also-reported outlets (the brief counts
  them as outlets). Test: `rank-dedupe.test.ts` (the Guardian/Reuters Nvidia pair merges; negatives stay apart).
- **9, X account:** Settings says `Linked on this desk · @handle` only when a valid handle is stored, else `Not
  linked`. Test: `x-link.test.ts`.
- **10, Settings modal:** Settings dims the globe and panels behind it with a theme-aware scrim (click it or Esc to
  close; top bar and rail stay usable). Radio and checkbox outlines use the muted text colour (>= 3:1 in all 11
  themes) instead of the hairline colour.
- **11, Sitrep hazards line:** names its time window, e.g. `55 M5+ (7d) · 2 storms`. The window is the GEO
  panel's saved choice per origin, so the app (24h, 8 M5+) and a browser (7d, 55 M5+) no longer look like they
  disagree. `src/lib/desk/hazard-summary.ts` + test.
- **AirHub paste block:** `paste-blocks/1.2.7/` keeps the 1.2.6 pattern (scp fetch, `PIN=` = script sha256, zero `!`,
  `( set -e -o pipefail`, `cd ~`, `/bin/zsh -f`, swap info only). The working folder is normalised so a `TMPDIR` ending
  in `/` can no longer print `T//`, and the harness checks that the pre-check heading prints exactly once per run and
  that no printed path has a doubled slash. The apply script ends with the next step (npm ci, build, restart).
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.7`.

# NuzeHub 1.2.6: dev server works again, the latest look choice wins, contrast and no stark white

Built on BotMachine from the scrubbed NuzeHub Server 1.2.5 tree (tag `v1.2.5`, commit `29b19742`, which
contains the scrub commit `78042d5`; zip sha256 `e5a8c561f328973c3351e3aaa7e069544853d17c48d0a1da172ae1fb17b66246`).
Work tree: `/Users/Shared/GrokProjects/ops-centre/nuzehub-1.2.6/` (branch `release-1.2.6`). It follows the overnight
sweep of 3 Dec 2026 (NuzeHub web dashboard 1.2.5 NO-GO). The 1.2.x trees, tags and zips, the TUI 0.3.2 tree, the Ops trees
and NuzeHub.app 0.1.0-0.1.5 were not modified. No push.

- **F1, dev server:** `npm run dev` showed only "Something went wrong" because `node:fs` reached the browser through
  `src/lib/youtube/store.ts` -> `snapshot.ts`. The client-safe snapshot helpers now live in
  `src/lib/youtube/snapshot-core.ts` (no Node imports); `snapshot.ts` keeps the vault/fixture loaders and re-exports
  the core. `scripts/client-node-imports.test.mjs` walks the client import graph and fails on any `node:` value
  import outside `*.server.ts`. Dev works on Node 26 and Node 24.
- **F2, no house addresses or secrets in the zip:** README, `.env.example`, history and release patches use RFC 5737
  documentation addresses (`198.51.100.x`, `203.0.113.x`) and `?key=<redacted>`. Tests build their address needles at
  run time. Trusted devices default to empty (`NUZEHUB_TRUSTED_IPS` in `.env.local`); the preview client secret comes
  only from `GROK_AUTH_CLIENT_SECRET`. The zip is built from the tag and scanned itself.
- **F3, look sync:** the host-synced desk no longer overrides a local theme change after about 2 s. Each desk carries
  `lookAt` (time of the latest explicit look choice) and `lookSig`; when desks meet, the look group (appearance,
  themes, font, ink, shade, glass) comes from the newer choice. A look written straight to localStorage (the
  NuzeHub.app path) is detected and stamped. Tests: `src/lib/desk/look-sync.test.ts` and the two-window
  `tests/look/look-sync.e2e.test.mjs` (`npm run test:look` with `NUZEHUB_LOOK_URL`).
- **Visual (no stark white, 4.5:1):** no theme token is `#ffffff` any more. Frost surfaces are off-white and its muted
  and accent text pass 4.5:1; the brand mark uses off-white (`#f0f6fc` and kin) in GitHub Dark, Dim and Graphite,
  with tinted dark `accent-fg` so accent fills pass; GitHub Light uses `#f6f8fa` canvas and an off-white swatch with a
  hairline border; GitHub Dim muted and the Graphite, GitHub Dim, Frost and Daylight accents pass on every surface; HUD
  and Slate muted is `#8ea4bd` (below ink-soft); HUD panels are 80% glass (was 70%) and globe tags 90% so text
  over bright land keeps 4.5:1; GitHub Dim up/down are `#71c574`/`#fa8c84` and the four light themes use
  `#8a5c00` for warnings (the shared `#d29922` was 2.4:1 on light surfaces); the Linen accent is `#805226` (rail codes were 4.44:1); the date-picker glyph is dimmed in dark themes; globe selection is off-white.
  At 1024 px the top bar collapses the UTC clock, the God's-eye label and the Feeds chip (Feeds stays on the News
  page) so the right cluster never clips. The NuzeHub look is otherwise unchanged; God's Eye HUD stays the default.
- **AirHub paste block:** `paste-blocks/1.2.6/` follows the 1.2.5 pattern (scp-fetch wrapper, `PIN=` is the sha256
  of the fetched script, zero `!`, `( set -e -o pipefail`, `cd ~`). Swap is reported for information only (never a
  stop) and the script runs with `/bin/zsh -f`. The allowedHosts fix from 1.2.5 is kept. A kept local `store.ts` is
  pointed at `snapshot-core.ts`.
- **Ops / packaging:** `package.json`, `ops-app.toml` and `nuzehub --version` report `1.2.6`.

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
