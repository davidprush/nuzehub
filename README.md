# NuzeHub

A private, local-first daily desk: news, geopolitics, natural hazards, markets, tasks, calendar, notes and writing ideas,
arranged around a live 3D globe HUD. Briefs, drafts and explanations come from a model **you run on your
own computer** (Ollama or LM Studio). Cloud models (Grok, ChatGPT, Claude) are optional fallbacks that stay
off until you explicitly enable one and save its key.

![Ops: the globe HUD with SITREP, layers, intel feed, watchlist, alerts bar and day dock](docs/screenshots/ops.png)

- **Local first.** Ranking, filtering, search and markets run without any model. The model is only called
  when you press a writing or explain button, and local engines are always tried first.
- **One desk, on your machine.** The server keeps a single synced copy of your desk in `data/instance.json`
  on the host. Other devices on your network can open it with the host key.
- **No account, no database, no telemetry.** News feeds, public quote endpoints and open hazard feeds
  (USGS, EMSC, GFZ, GDACS, NOAA NHC, JTWC, Smithsonian GVP, NASA EONET) are the only outside requests (plus
  a cloud model, only if you turned one on).

---

## Contents

- [Features](#features)
- [Page-by-page guide](#page-by-page-guide)
- [Architecture and stack](#architecture-and-stack)
- [Requirements](#requirements)
- [Install and run](#install-and-run)
- [Local LLM setup](#local-llm-setup)
- [Market data sources](#market-data-sources)
- [Natural hazard sources (GEO)](#natural-hazard-sources-geo)
- [Host key, access model and where secrets live](#host-key-access-model-and-where-secrets-live)
  - [Trusted devices (no key on your own Macs)](#trusted-devices-no-key-on-your-own-macs)
- [Second Brain vault (Markdown notes)](#second-brain-vault-markdown-notes)
- [Optional integrations and their settings](#optional-integrations-and-their-settings)
- [Data directory](#data-directory)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)
- [Ops Centre (the nuzehub command)](#ops-centre-the-nuzehub-command)
- [Transcripts](#transcripts)
- [Wikipedia Library](#wikipedia-library)
- [License](#license)

---

## Features

- **Ops HUD**: a react-globe.gl / three.js globe (Photo, Tactical hex and Flat render modes) with SITREP,
  Layers (8 toggles, hotkeys `1`–`8`), Intel feed with country filters, Watchlist with sparklines, an
  Alerts bar, a market tape and a bottom dock (next event, tasks, focus timer).
- **GEO hazards HUD**: earthquakes, volcanic activity and major tropical weather (hurricanes, typhoons,
  cyclones) on the same globe, with a layers panel (checkboxes per hazard type, storm tracks, forecast
  cones), a time window (radios: 1 h, 24 h, 7 d, 30 d), a magnitude floor, an event list with click-to-focus
  and a details panel. Colour = severity, size = magnitude or wind; past tracks solid, forecasts dashed.
- **Automatic 2D fallback**: when WebGL is missing or the globe fails to start, a d3-geo flat map is drawn
  instead (also selectable as the *Flat* render mode).
- **Deep links** from every Ops overlay into the pages: a story opens on News scrolled to and flashed, a
  watchlist row opens that symbol's chart on Markets, the brief opens Brief → *From your model*, the model
  chip opens Settings → *AI model*, and the SITREP hazard line opens GEO focused on the most severe live event.
- **Ranking you control**: weighted topics, boost / block keywords, blocked sites, concerns to downrank,
  likes and dislikes.
- **Markets** with a fallback chain of data sources (Yahoo → Nasdaq → Stooq → CoinGecko, plus optional
  key-based providers), local price alerts and holdings.
- **Brain**: a local second brain with notes, backlinks, PARA, semantic search (local embeddings) and
  "ask your notes".
- **Transcripts (YTT)**: YouTube transcripts from your Second Brain (Rumble later): channels, sync, a one-off Get transcript box, a reader with Watch and timestamped lines, and advanced search.
- **Automations** that run while the desk is open (including hazard alerts: quake magnitude ≥ X with an
  optional region, new or elevated volcano alerts, new or strengthening storms), with notices you can dismiss one by one or clear all
  (with undo; the clear syncs across tabs and devices).
- **Remote access** from phones and other computers on your LAN with a host key.
- **Installable PWA** with a globe icon (favicon, apple-touch and 192/512/maskable PWA icons in the HUD
  accent colours) and a shared HUD design system (one set of buttons, inputs, checkboxes and radios on
  every page, text capped at 18px).

## Page-by-page guide

The left rail lists every page by its three-letter code. On desktop the pages open as centred overlays over
the globe; `Esc` closes them. Press `/` or `Ctrl/⌘ K` to search or jump anywhere.

| Code | Page | What it does |
| --- | --- | --- |
| **OPS** | Ops | The home HUD described above. Click a country tag to filter Intel and open the inspector; `Q` cycles render quality, `R` resets the view, `P` drops a pin. |
| **GEO** | Hazards | Natural hazards on the globe: HAZARDS summary (counts, highest severity, sources in use), *Hazard layers* (Earthquakes / Volcanic activity / Major weather / Storm tracks / Forecast cones checkboxes, time window and quake magnitude radios), *Event list* (click to fly the globe there) and *Details* (magnitude or wind, severity, depth, exact coordinates, level, category, track, source and the other sources that reported it). Works on the flat map too. |
| **PTS** | Points | (Formerly GEO.) The news-points globe full-screen with coverage, pins and brain saves; share a map snapshot. A desk saved with the old view opens here. |
| **SIT** | Brief | Your morning brief: Sources, *From your model* (written on request), From News, Pinned, From markets, Geopolitics, **Natural hazards** (M5+ quakes in 48 h, orange/new volcanoes, active cyclones; each row opens GEO focused; the same block is given to the model when it writes the brief), In the feeds, Pinned, Still open, Watchlist, From markets and Sources. Sections can be reordered or hidden in Settings → *Morning brief sections*. Save to History, share or download (Markdown, HTML, JSON, text). |
| **INT** | News | Ranked stories from your feeds with filters (time window, topic, minimum score, X only), article view, pin, like / dislike, summaries and "why it matters" from the model. |
| **MKT** | Markets | Principal markets, your symbols, chart with range radios (5 days / 1 month / 6 months), symbol view, local alerts and holdings, "news and these prices". The data source picker lives in Settings → *Markets data source*. |
| **COM** | Chat | Ask about anything on the desk; conversations are saved locally and can be downloaded. You can edit what the chat model is told. |
| **DAY** | Day | Today and week views, tasks with due dates and recurrence, calendar (ICS import), focus timer, "break a goal down" with the model. |
| **IDX** | Ideas | Blog and vlog ideas drafted from your desk, filters, saved ideas, post to X (opens X, nothing is posted automatically). |
| **MEM** | Brain | Notes library, search, compose, backlinks, links, PARA, ask your notes, downloads (Markdown, HTML, PDF, text, email, Notion). |
| **YTT** | Transcripts | YouTube (and later Rumble) transcripts from your Second Brain: channel list and management, sync status, retrieval controls, a one-off Get transcript box, a reader with Watch and clickable timestamped lines, top-bar search to `^sNNNN` anchors, and advanced search. |
| **LOG** | History | Timeline of saved desks, likes and dislikes, saved links, and a slider through history; export / import history. |
| **AUT** | Automate | Scheduled actions that run while the desk is open, run now, edit, reorder, notices with dismiss and *Clear all* (inline undo). The *Hazard alerts* preset adds Earthquake / Volcano / Storm alert actions with thresholds, optional region and interval. |
| **CFG** | Settings | X account, appearance (themes, fonts, density, accent, glass), globe, **AI model** (local engines, cloud providers, provider order), remote access, **topics and weight**, filters, **sources**, markets data source, **hazard sources (GEO)**, voice, prompts, brief sections, import / export. Topics and sources are paged 10 per page. |

| | |
| --- | --- |
| ![Brief](docs/screenshots/brief.png) | ![News](docs/screenshots/news.png) |
| ![Markets](docs/screenshots/markets.png) | ![Day](docs/screenshots/day.png) |
| ![Settings: topics and weight with pagination](docs/screenshots/settings-topics.png) | ![Settings: AI model](docs/screenshots/settings-ai.png) |
| ![Flat 2D map render mode](docs/screenshots/ops-flat.png) | ![Automate](docs/screenshots/automate.png) |
| ![GEO: earthquakes with details](docs/screenshots/geo.png) | ![GEO: typhoon with past track and forecast](docs/screenshots/geo-storms.png) |
| ![GEO: volcanoes](docs/screenshots/geo-volcanoes.png) | ![Settings: hazard sources](docs/screenshots/settings-hazards.png) |

Transcripts (YTT) in both HUD themes (HUDdy and GitHub Dark):

| | |
| --- | --- |
| ![Transcripts list, HUDdy](docs/screenshots/transcripts-list-hud.png) | ![Transcripts list, GitHub Dark](docs/screenshots/transcripts-list-github.png) |
| ![Transcript reader, HUDdy](docs/screenshots/transcripts-reader-hud.png) | ![Transcript reader, GitHub Dark](docs/screenshots/transcripts-reader-github.png) |
| ![Advanced search, HUDdy](docs/screenshots/transcripts-search-hud.png) | ![Advanced search, GitHub Dark](docs/screenshots/transcripts-search-github.png) |
| ![Get transcript box, HUDdy](docs/screenshots/transcripts-grab-hud.png) | ![Get transcript box, GitHub Dark](docs/screenshots/transcripts-grab-github.png) |

## Architecture and stack

- **React 19** + **TanStack Start** (file routes, server functions) on **Vite 8**, **TypeScript**.
- **zustand** stores (`src/lib/desk/store.ts`, `src/lib/brain/store.ts`) persisted in the browser and
  synced to the host through server functions (`src/lib/host/*`).
- **react-globe.gl / three.js** for the globe (`src/components/hud/globe-view.tsx`), **d3-geo** +
  **world-atlas** for the flat map (`src/components/hud/flat-map.tsx`), **Recharts 3** for charts,
  **Tailwind CSS 4** for styling with the HUD primitives in `src/components/hud/controls.tsx`.
- Server-side pieces run in the same Vite/Nitro process: host state and keys
  (`src/lib/host/instance.server.ts`), market fetchers (`src/lib/desk/market-fetch.ts`), hazard fetchers
  (`src/lib/desk/hazard-fetch.ts`, parsers and chain in `hazard-sources.ts`), cloud model calls
  (`src/lib/desk/cloud-fetch.ts`).

```
src/
  components/
    desk/     pages (brief, news, markets, chat, day, ideas, history, automate, settings, ...)
    brain/    the Brain page and capture
    hud/      Ops HUD: globe, flat map, panels, layers, inspector, shared controls, pager
  lib/
    desk/     store, ranking, feeds, markets, AI routing, pure helpers (+ *.test.ts)
    brain/    notes, embeddings, search
    host/     host/remote mode, instance file, key handling
  routes/     TanStack routes
scripts/      dev/build helpers and their tests
public/       globe textures, favicon + icons (public/icons, regenerate with scripts/make-icons.mjs), PWA install assets (public/__grok)
data/         runtime state (git-ignored, see below)
```

## Requirements

- **Node.js 22 or newer** and npm (npm 11 recommended; it reads the `allowScripts` field in `package.json`).
- macOS, Linux or Windows. A WebGL-capable browser for the 3D globe (Chrome, Edge, Firefox, Safari);
  without WebGL the flat map is used.
- Optional: [Ollama](https://ollama.com/) or [LM Studio](https://lmstudio.ai/) for briefs, chat and drafts.
- Network access for news feeds and public quotes.

## Install and run

NuzeHub is a standalone app: a clean machine needs only Node.js 22 or newer and npm. It never needs Second Brain, a
notes folder (vault), the `brain` CLI, `yt-dlp`, Python, Keychain or Ops Centre; each of those is an optional
integration that stays off until you set it (see [Optional integrations](#optional-integrations-and-their-settings)).
Any folder works; nothing assumes `~/Sites` or a particular user name.

```sh
git clone https://github.com/davidprush/nuzehub.git nuzehub   # private while NuzeHub is being decoupled
cd nuzehub
npm ci                 # the exact dependency versions from package-lock.json
npm run build          # vite build into .vercel/output/, then a no-op DB step
npm run serve          # the built desk on http://127.0.0.1:8080 (also listens on your LAN)
```

Keep that terminal open; it prints the remote host key and the LAN address the first time the server
starts. Stop it with `Ctrl-C`. For development with hot reload use `npm run dev` instead of build + serve.

Start at login (macOS, optional): NuzeHub installs its own LaunchAgent, `com.nuzehub.server`, which runs
`npm run serve` in this folder (see [LaunchAgent](#launchagent-nuzehub-service)):

```sh
node bin/nuzehub.mjs service install --dry-run   # shows the plist it would write; changes nothing
node bin/nuzehub.mjs service install             # writes ~/Library/LaunchAgents/com.nuzehub.server.plist and starts it
node bin/nuzehub.mjs service status
```

Update a clone: `git pull`, `npm ci`, `npm run build`, then `node bin/nuzehub.mjs service restart` (or restart
`npm run serve`).

Other scripts: `npm run typecheck`, `npm test`, `npm run lint`, `npm run format`.

## Local LLM setup

NuzeHub picks a model in this order, and falls through on failure, timeout, rate limit or a rejected key:

1. **Ollama** (`http://127.0.0.1:11434/v1`)
2. **LM Studio** (`http://127.0.0.1:1234/v1`)
3. **Cloud fallbacks you enabled**, default order **Grok → ChatGPT → Claude**. Reorder them in
   Settings → *AI model* → *Cloud providers* (move up / down).

### Ollama

```sh
ollama pull qwen2.5:14b
export OLLAMA_ORIGINS="http://127.0.0.1:8080,http://localhost:8080"
ollama serve
```

`OLLAMA_ORIGINS` must include the exact origin in your address bar (add your LAN address if you open the
desk from another device). In Settings → *AI model*, pick the **Ollama** preset and press **Check model**.
NuzeHub suggests models that fit your machine's memory.

### LM Studio

Load a model, start the local server (Developer tab), choose the **LM Studio** preset in Settings (or paste
the base URL ending in `/v1`), set the model name and press **Check model**.

### Optional cloud providers

Cloud models are **opt-in**: nothing is sent to a cloud provider until you tick it and save its key.

1. Get a key from [console.x.ai](https://console.x.ai) (Grok), [platform.openai.com](https://platform.openai.com/api-keys)
   (ChatGPT) or [console.anthropic.com](https://console.anthropic.com/settings/keys) (Claude).
2. On the host computer open Settings → *AI model* → *Cloud providers*, paste the key, **Save key**, tick
   the provider and press **Test**. Optionally **List models** and pick one.
3. The field then only shows **saved**; the key itself is never sent back to the browser.

When a cloud model answers, the prompt and the desk context used for that request (headlines, snippets,
your message) go to that provider. Brain embeddings always stay local. The top-bar chip shows which
provider is active (provider name in green).

![Top-bar model chip and setup card](docs/screenshots/model-chip.png)

## Market data sources

Configured in Settings → *Markets data source*: tick sources, reorder them, save keys, and press **Test**.

| Source | Key | Covers |
| --- | --- | --- |
| **Yahoo Finance** (primary) | no | Stocks, ETFs, indices, futures, FX, crypto |
| **Nasdaq** (backup) | no | US stocks and ETFs, Nasdaq indices |
| Stooq | no | Stocks (US, UK, DE, JP, HK), indices, futures, FX (daily) |
| CoinGecko | no | Crypto pairs (BTC-USD, ETH-EUR, ...) |
| Alpha Vantage | optional | Stocks (daily), FX |
| Finnhub | optional | US stocks (quote only) |
| Twelve Data | optional | US stocks, FX, crypto |
| Polygon | optional | US stocks, FX, crypto |

**Fallback behaviour:** each quote request walks the enabled chain in order and uses the first source that
returns a valid quote. Sources that do not cover the symbol, or need a key that is not saved, are skipped.
A source that is rate limited sits out for a minute; one that is blocked or rejects its key sits out for five
minutes. Good answers are cached briefly per source, symbol and range. A small badge on each quote names the
source that served it and marks it when a fallback had to step in. If no enabled source can price a symbol,
Markets says so and names the last error. Key-based sources stay off until a key is saved; keys are stored
only on the host (see below). For testing, `NUZEHUB_MARKET_FAIL=yahoo,nasdaq npm run dev` makes those
sources fail on purpose.

## Natural hazard sources (GEO)

All hazard data is fetched **on the host** (server functions), cached per source and handed to the browser
already normalised. Configure it in Settings → *Hazard sources (GEO)*: tick sources, change their order per
hazard type, press **Test** (shows the event count and a sample with coordinates), and pick the background
refresh interval (off, 5, 10, 30 or 60 minutes; default 10).

| Type | Source (default order) | Key | Notes |
| --- | --- | --- | --- |
| Earthquakes | **USGS** GeoJSON summary feeds | no | 1 h all, 24 h M1+, 7 d M2.5+, 30 d M4.5+ |
| | EMSC seismicportal FDSN | no | can be slow (10–30 s); 30 s timeout |
| | GFZ GEOFON FDSN (text) | no | M4+ worldwide |
| | GDACS earthquakes | no | only significant events with an alert level |
| Volcanoes | USGS HANS elevated volcanoes | no | US volcanoes, aviation colour + alert level |
| | Smithsonian GVP weekly report (GeoRSS) | no | worldwide, updated Thursdays |
| | NASA EONET volcanoes | no | open events |
| | GDACS volcanoes | no | eruptions with an alert level |
| Storms | NOAA NHC CurrentStorms.json | no | Atlantic, East and Central Pacific (empty when quiet) |
| | JTWC warnings (RSS + warning text) | no | West Pacific, Indian Ocean, Southern Hemisphere; current position and forecast track |
| | GDACS tropical cyclones | no | all basins, alert level, **forecast cone** and track |
| | NASA EONET severe storms | no | open storms with the **past track** |
| | Xweather (AerisWeather) tropical cyclones | client id + secret (paid) | off until keys are saved; not verified live (no account) |

**Fallback behaviour:** earthquakes use the first source in the chain that answers (they all cover the
globe). Volcanoes and storms **merge** every source that answers, because each covers different regions or
basins, and drop duplicates (same name nearby, or for quakes same place, time and magnitude); the first
source wins and later ones add tracks or cones it lacks. A failing source pauses with backoff (1, 2, 4 … up
to 30 minutes) and the next one serves; GEO shows which sources served each type and which were skipped and
why. Caches: quakes 2 min, storms 10 min, volcanoes 30 min. For testing,
`NUZEHUB_HAZARD_FAIL=usgs,jtwc npm run dev` makes those sources fail on purpose.

**Time window:** 1 h / 24 h / 7 d / 30 d filters by event time. Elevated volcanoes and active storms are a
*current status*, so they stay on whatever the window.

**Coordinates:** every parser keeps the source's own numbers (GeoJSON is `[lon, lat]`, GeoRSS is `lat lon`,
JTWC text is `23.0N 140.2E`, west and south negative). `src/lib/desk/hazard-sources.test.ts` checks each
parsed event against the raw source coordinates in recorded fixtures.

**Alerts (AUT):** *Earthquake alert* (magnitude at least X), *Volcano alert* (level at least 1 minor /
2 orange-watch / 3 red-warning), *Storm alert* (max wind at least N kt, 0 = any). Each takes an optional
region (`japan, chile` matched against the place, or `lat,lon,km` for a circle) and an age limit. A seen
list stops repeats; a storm moving up a category or a volcano whose level rises alerts again. Notices land
in the usual Notices list (*Clear all* works) and, if allowed, as browser notifications.

**Brief and model:** SIT shows a *Natural hazards* section after *Geopolitics* (the fixed head order Sources →
From your model → From News is unchanged). When the brief is written, the same hazard summary is added to
the prompt after the news clusters, with an instruction to mention hazards only when significant or
relevant; Chat and the *Write the brief* automation get the same block.

## Host key, access model and where secrets live

- **The host** is the computer running `npm run dev`. Browsers on the host itself (loopback) are always
  allowed in.
- **Other devices** (phone, laptop on the LAN) see a gate and need the **host key**, unless their address is
  in `NUZEHUB_TRUSTED_IPS` (see [Trusted devices](#trusted-devices-no-key-on-your-own-macs)). The key is generated on
  first run, printed in the host's terminal, and shown masked in Settings → *Remote access* (Show / Copy /
  New key, host only). A LAN address that already includes the key can be built there too.
- Remote sessions use an http-only cookie and expire after 12 hours of inactivity. Eight wrong keys lock the
  gate for a minute. **New key** (host only) revokes every remote session.
- Remote browsers do not keep a local copy of the desk.
- **Secrets** (the host key, market API keys, the optional Xweather hazard keys, cloud AI keys) live only in `data/instance.json` on the host.
  They are never returned to the browser (it only learns that a key is *saved*), never logged by the app
  (except the host key in the host's own terminal) and never sent anywhere except a provider key to its own
  provider, from the server.
- `data/` and `.env*` are git-ignored. Never commit `data/instance.json`.
- **Trusted devices** skip the key entirely; see below.

### Trusted devices (no key on your own Macs)

Devices you list in **`NUZEHUB_TRUSTED_IPS`** open NuzeHub without the key and get the same host powers as
the host itself: edit market / hazard / cloud API keys, show / copy / rotate the host key, set the network
address and the model endpoint. Every other address still sees the gate and needs the key.

- **Where to set it**: one line in `.env.local` (or `.env`) in the project root, next to `package.json`.
  Both are git-ignored. An exported shell variable wins over the files.

  ```sh
  # .env.local
  NUZEHUB_TRUSTED_IPS=192.0.2.10,192.0.2.11,198.51.100.1
  ```

  Separate entries with commas or spaces. Exact IPv4 / IPv6 addresses and CIDR ranges (`192.0.2.0/24`,
  `fd00::/8`) work; `[brackets]`, zone ids (`fe80::1%en0`) and IPv4-mapped IPv6 (`::ffff:192.0.2.105`) are
  normalised. `NUZEHUB_TRUSTED_IPS=none` (or an empty value) trusts nothing but the host. When the variable is
  not set anywhere, only loopback is trusted. Put your own LAN or link-local
  addresses in `.env.local` (see `.env.example`). Loopback (`127.0.0.0/8`, `::1`) is
  always trusted.
- **Restart after editing**: stop `npm run dev` (Ctrl+C) and start it again. The list is read once per run,
  and the terminal prints it at startup:
  `[nuzehub] trusted devices (N, from .env.local): <LAN-IP>, … + loopback`. Just above it, a
  *Trusted devices (no key needed)* block lists the links trusted Macs can open without a key: the host's
  main LAN IPv4 (en0 first; link-local `169.254.x` and VPN tunnels are skipped) and `<hostname>.local`, with
  the real port, e.g. `http://<LAN-IP>:8080` and `http://airhub.local:8080`.
- **Only the real connection address counts.** `X-Forwarded-For`, `Forwarded` and `X-Real-IP` are ignored,
  so a client cannot claim to be a trusted address with a header. On Vercel nothing but loopback is trusted.
- **Finding a device's address**: when a device that is not trusted is asked for the key, the host terminal
  prints it once per address per run (no secrets):
  `[nuzehub] key required for <address> — add it to NUZEHUB_TRUSTED_IPS to trust this device`.
- **`.local` names and IPv6**: a Mac often reaches `airhub.local` over IPv6, so the request arrives from an
  IPv6 address (for example `fe80::…` or `fd…`) instead of its IPv4 address and still hits the gate.
  Either add the address from the `key required for …` line, or browse to the IPv4 address instead
  (`http://<LAN-IP>:8080`). An IPv6 link-local or temporary address can change; a reserved IPv4 does not.
- **A trusted device is still a remote browser**: the desk, notes and keys stay on the host and model calls
  go through the host (so `127.0.0.1` in the model endpoint means the host, not the device). Nothing is
  stored on the trusted device.
- **IP trust is weaker than a key.** Anyone on the same network who manually takes a trusted address gets in
  without the key, with full host powers. Keep it to networks you control, reserve the addresses on your
  router, and use `none` on shared Wi-Fi.

![Remote gate on another device](docs/screenshots/gate.png)

## Second Brain vault (Markdown notes)

Set `NUZEHUB_VAULT` (in `.env.local`, `.env` or the shell; restart `npm run dev` after editing) and NuzeHub
keeps its Brain notes and Ideas as Markdown files in that folder instead of `data/instance.json`. Obsidian,
`brain` search and `sb-sync` see new notes as soon as they are saved; there is no export or migrate step.

```sh
NUZEHUB_VAULT=~/SecondBrain
NUZEHUB_VAULT_MODE=all
```

- **PARA folders**: Inbox → `00 Inbox`, Projects → `10 Projects`, Areas → `20 Areas`, Resources →
  `30 Resources`, Archives → `40 Archives`. Changing a note's section in NuzeHub moves its file; subfolders
  you make in Obsidian are kept and read.
- **Ideas** (IDX blog / vlog drafts) are vault notes with `type: idea` (plus `idea_kind`, `rating`, `saved`,
  `url`). New ones go to `00 Inbox/NuzeHub Ideas/`; move them anywhere in the vault and they stay on the Ideas
  page.
- **Switching it on**: on the first load, notes and Ideas still held in `data/instance.json` are written to the
  vault only when their `id` is not in the vault yet (notes already imported with `brain migrate-nuzehub` are
  skipped, never duplicated), then cleared from `instance.json`. A copy of the file is kept first as
  `data/instance.pre-vault.json` (mode 600, holds keys like `instance.json`; delete it once you are happy).
- **Front matter** matches `brainlib` (`id`, `title`, `created`, `updated`, `para`, `tags`, `privacy`,
  `source: nuzehub`, ...). Keys NuzeHub does not own are preserved. New notes start `privacy: local`.
- **Never lost**: deleting a note or idea moves the file to `<vault>/.brain/trash/`; unchanged notes are never
  rewritten (writes are atomic).
- **Conflicts**: edits made in Obsidian or arriving through `sb-sync` change the vault fingerprint and bump
  NuzeHub's revision, so a stale tab gets a conflict instead of overwriting them.
- **Privacy / visibility**: `secret` notes are never shown or touched. `NUZEHUB_VAULT_MODE=all` shows local and
  cloud-ok notes; `cloud-ok` shows only cloud-ok notes. Unset means `cloud-ok` while any cloud model key is
  saved, else `all`, so set `all` if local notes must stay visible after you add a cloud key. Note that with
  `all` and a cloud provider turned on, Brain features that call that provider can send it local notes.
- **Keys** never go into the vault. `NUZEHUB_KEYCHAIN=1` (macOS) keeps API keys in the Keychain instead of
  `data/instance.json`.
- If the notes folder is missing (not mounted, or NUZEHUB_VAULT is wrong) the host sync fails with `Notes folder … is not available (is
  NUZEHUB_VAULT correct, and is the folder mounted?)` instead of treating the vault as empty, so nothing is written or trashed.
- The host terminal prints `[nuzehub] Brain notes and Ideas in the notes folder: <path> (visibility: …)`
  at the first request.

## Optional integrations and their settings

NuzeHub is standalone. Out of the box none of the settings below is set, and NuzeHub needs no Second Brain,
no `brain` command, no vault folder and no macOS Keychain: Brain notes and Ideas are kept in
`data/instance.json`, and API keys are kept there too. Each setting is optional and only turns its
integration on when you set it yourself. The [Second Brain vault](#second-brain-vault-markdown-notes) and
[Transcripts](#transcripts) sections above describe the vault and the Transcripts page in more detail.

| Setting | Default (not set) | Turns on when set | Read from |
| --- | --- | --- | --- |
| `NUZEHUB_VAULT` | Not set: Brain notes and Ideas stay in `data/instance.json`. | The folder of a Second Brain vault (Markdown notes in the PARA folders). | Environment, then `.env.local`, then `.env` |
| `NUZEHUB_VAULT_MODE` | Not set: `cloud-ok` while any cloud model key is saved, else `all`. | `all` (local and cloud-ok notes) or `cloud-ok` (only cloud-ok notes). Any other value counts as not set. | Environment, then `.env.local`, then `.env` |
| `NUZEHUB_KEYCHAIN` | Not set: API keys are kept in `data/instance.json`. | Exactly `1`, on macOS only: API keys are kept in the macOS Keychain instead. | Environment, then `.env.local`, then `.env` |
| `NUZEHUB_KEYCHAIN_SERVICE` | Not set: the Keychain service name `nuzehub`. A key not found there is read, read-only, from the legacy `second-brain` service. Nothing is copied or deleted on its own; Settings → AI model shows which service is in use and offers an explicit copy to `nuzehub` that keeps the `second-brain` entries. | Another Keychain service name (no `second-brain` fallback then). Only used while the Keychain is on. | Environment, then `.env.local`, then `.env` |
| `NUZEHUB_BRAIN` | No longer read (B14): the Transcripts page never runs Second Brain's `brain`. | Nothing. | Not read |
| `NUZEHUB_YT_ENGINE` | Not set: the Transcripts page uses NuzeHub's own YouTube engine, which never starts `brain` (B14 removed the Second Brain engine). | `native`: the same engine, and the host scheduler runs it on its schedules. `brain` or any other value: the same engine, plus one notice line in the server log. | Environment, then `.env.local`, then `.env` |

- **Where settings are read.** "Environment, then `.env.local`, then `.env`" means a variable exported in the
  shell wins, then the line in `.env.local`, then the line in `.env` (project root). These values are read once
  per server run, so restart `npm run dev` (or the preview server) after editing.
- **`NUZEHUB_VAULT`**: an absolute path such as `/Users/<you>/SecondBrain`, or a path starting with `~/` such as
  `~/SecondBrain`. Since B15 a leading `~` or `~/` is expanded to the home folder of the user running NuzeHub,
  for the Brain notes and Ideas as well as for NuzeHub's own YouTube engine's transcript notes. Only a leading `~`
  is expanded: `~otheruser/SecondBrain` is taken as written (a relative path). Absolute paths are used unchanged. If the
  folder is missing, the host reports `Notes folder … is not available (is NUZEHUB_VAULT correct, and is the folder mounted?)` and writes nothing.
  At the first request the host terminal prints where the Brain notes live:
  `[nuzehub] Brain notes in data/instance.json (NUZEHUB_VAULT not set)` when it is not set.
- **`NUZEHUB_VAULT_MODE`** only matters while `NUZEHUB_VAULT` is set. Secret notes are never shown or touched.
- **`NUZEHUB_KEYCHAIN=1`** has no effect outside macOS. While it is on, a key found in the Keychain wins over a
  key left in `data/instance.json`. The Keychain is read and written with `/usr/bin/security`.
- **`NUZEHUB_BRAIN`** is no longer read (B14). Without Second Brain, NuzeHub, the Transcripts page included, works normally.
- **NuzeHub's own YouTube engine** needs no Second Brain. Its transcript notes go to the vault layout under
  `NUZEHUB_VAULT` when that is set, otherwise to `data/youtube/transcripts/`. Only `NUZEHUB_YT_ENGINE=native` lets the
  host scheduler run that engine on its schedules; not set (the default), `brain` or any other value keeps the scheduler in
  its shadow mode, as before.

All of these are off or unset by default; see `.env.example` for commented example lines.

## Data directory

| Path | Contents |
| --- | --- |
| `data/instance.json` | Host key, remote seats, synced desk and brain, LAN host, market and AI keys. Created automatically. **Secret.** |
| `data/blobs/` | Files attached to Brain notes. |
| `data/instance.pre-vault.json` | One-time copy of `instance.json` taken when `NUZEHUB_VAULT` is first used. **Secret.** |
| `data/instance.example.json` | Shape of the file with empty values (reference only). |
| Browser `localStorage` (`nuzehub`, `nuzehub-brain`) | The host browser's working copy of the desk. |
| Browser `localStorage` (`nuzehub-hazards`) | GEO view settings: layers, time window, magnitude floor, hazard source order, refresh interval (no keys). |

Back up with Settings → *Import and export* (profile or settings JSON). Delete `data/instance.json` to start
over with a new host key (the synced desk and saved keys are lost).

## Testing

```sh
npm run typecheck      # tsc --noEmit
npm test               # node:test suites in scripts/ and src/lib (ranking, markets, hazards + coordinates, AI routing, pager, ...)
npm run lint
npm run build
node scripts/repo-hygiene.mjs        # privacy and secret scan of the tracked files (also part of npm test)
node scripts/standalone-smoke.mjs    # after a build: serve on loopback with a throwaway HOME and smoke-check it
```

GitHub Actions runs the same steps on a clean macOS runner (Node 26) for every push and pull request:
[`.github/workflows/fresh-machine.yml`](.github/workflows/fresh-machine.yml) (`npm ci`, `tsc --noEmit`, `npm test`,
`npm run test:yte`, `npm run build`, the privacy scan and the standalone smoke), with no Second Brain, `brain`,
notes folder or `yt-dlp` on the runner.

Unit tests use Node's built-in test runner with `--experimental-strip-types`, so there is no extra test
framework. Browser checks were done with Playwright (`npx playwright install chromium` to get a browser).

## Troubleshooting

- **Model check fails**: make sure Ollama / LM Studio is running on the same computer, `OLLAMA_ORIGINS`
  includes the page origin, and the model name matches one you pulled. A page served over **https** cannot
  call `http://127.0.0.1`; open the desk over http on the host or put both behind an https tunnel.
- **Globe is blank or says "WebGL unavailable"**: enable hardware acceleration in the browser, or use the
  *Flat* render mode (Ops → Layers → Render).
- **Port 8080 in use**: stop the other process, or run `npx vite dev --port 8090` (remote LAN links assume
  8080 unless `PORT` is set).
- **A device keeps hitting the gate**: copy the key again from Settings → *Remote access* on the host. After
  eight wrong tries, wait a minute.
- **A trusted Mac still sees the gate**: look for `[nuzehub] key required for <address>` in the host terminal.
  If the address is IPv6 (common with `airhub.local`), add it to `NUZEHUB_TRUSTED_IPS` or browse to the host's
  IPv4 address (`http://<LAN-IP>:8080`). Check the startup line `[nuzehub] trusted devices (…)` shows
  your list, and restart `npm run dev` after editing `.env.local`. An address set in the shell
  (`export NUZEHUB_TRUSTED_IPS=…`) overrides the files.
- **Markets say "No source could price …"**: every enabled source failed or none covers the symbol; try
  Settings → *Markets data source* → **Test**, enable another source, or add a key.
- **GEO is empty or says a source failed**: open GEO → *Sources in use* (hover shows why a source was
  skipped), or Settings → *Hazard sources (GEO)* → **Test**. A paused source retries by itself; EMSC is
  often slow. NHC shows nothing when no Atlantic/Pacific storm is active, which is normal.
- **npm warnings on install**: a fresh `npm install` should end with `found 0 vulnerabilities` and print no
  `deprecated` or `install-scripts` warnings. The project is on ESLint 10 and Recharts 3; `minimatch` is pinned
  to `^11.0.4` through `overrides` because ESLint 10 and typescript-eslint still ask for minimatch 10 (advisory
  for `<11.0.1`). The only dependency with an install script is `fsevents@2.3.3` (macOS file watching, optional),
  approved in `package.json` → `allowScripts`. If npm later warns about a new version (for example after an
  update moves fsevents), review it with `npm install-scripts ls` and approve it with
  `npm install-scripts approve fsevents`. An `EBADENGINE` warning means Node is older than 22. Use
  `npm ci` to install exactly the locked versions.
- **Lint shows warnings**: `npm run lint` must report 0 errors. The warnings are expected: React Compiler
  diagnostics from `eslint-plugin-react-hooks` 7 (the app does not use the compiler, so they are set to
  `warn`), fast-refresh export hints and unused variables.
- **Reset everything**: stop the server, move `data/instance.json` away, clear site data in the browser.

## Ops Centre (the `nuzehub` command)

From 1.1.0 NuzeHub ships a small standalone command for Ops Centre. It is pure Node (no dependencies), never opens
a listening port and never needs `ops-agent` or `ops-core`: NuzeHub runs exactly the same with Ops Centre absent,
installed or removed. Nothing about the web desk changes.

```zsh
bin/nuzehub --version        # nuzehub 1.1.0
bin/nuzehub health           # one line: status, web, feeds, Ollama
bin/nuzehub health --json    # the ops-health/1 object Ops Centre reads (under 4 KB, typically under 1 s)
```

- **Host id.** `NUZEHUB_OPS_HOST` (`airhub`, `alphapro` or `airclient`), or the same `NUZEHUB_OPS_HOST=` line in
  `~/.config/nuzehub/ops.env` (the paste blocks write it). Unset or anything else: exit code 2 and no output.
- **What it reports (counts and states only).** `feeds_total` / `feeds_enabled` (from the synced desk),
  `web_ok` (the desk answers on this Mac), `listen` (`loopback`, `lan` or `off`), `ollama_ok` (Ollama answers on
  `127.0.0.1:11434`; LM Studio is only the fallback and is never probed, so a missing LM Studio is never an
  error), swap and the desk theme id. It never prints a key, a token, a `?key=` URL, an IP address or a file path,
  and it never reads `.env` files; a last-line guard replaces any payload that looks otherwise with
  `invalid-health`.
- **Manifests.** `ops-app.toml` (`ops-app/2`, version 1.1.0, kind `service`) and `ops-role.toml` (`ops-role/1`,
  role `nuzehub-server`: default host AirHub, assignable to AirHub, AlphaPro and AirClient; launchd stop and start
  as argv lists for `com.nuzehub.server`; ready check `nuzehub health --json`, 90 s).
- **Install on a Mac.** Use the paste blocks in `paste-blocks/` (see `paste-blocks/PASTE-BLOCKS.md`). They add the
  command and the host id only; they never restart NuzeHub, never touch `data/`, `.env` files or LaunchAgents.

### LaunchAgent (`nuzehub service`)

NuzeHub owns its own LaunchAgent, `com.nuzehub.server` (`~/Library/LaunchAgents/com.nuzehub.server.plist`).

```sh
bin/nuzehub service status [--json]                        # which label runs NuzeHub, backups, health
bin/nuzehub service install [--dry-run] [--json]           # fresh install, or migration from net.secondbrain.nuzehub
bin/nuzehub service rollback [--dry-run] [--json]          # back to net.secondbrain.nuzehub (uninstall does the same)
bin/nuzehub service restart [--json]                       # launchctl kickstart -k of com.nuzehub.server only
```

- **Migration.** When `net.secondbrain.nuzehub.plist` is present, `install` copies it byte for byte and changes only
  its `Label`, so `EnvironmentVariables` (`NUZEHUB_VAULT`, `NUZEHUB_KEYCHAIN`, `PATH`, ...), `ProgramArguments`,
  `KeepAlive`, `RunAtLoad` and the log paths carry over unchanged. It backs the old plist up to
  `~/.local/share/nuzehub/service-backup/<stamp>/`, unloads the old label, loads `com.nuzehub.server` and checks
  health (the `nuzehub health --json` web check, and the page must serve the same built `/assets/*.js` as before).
  Only then is the old plist moved out of `~/Library/LaunchAgents` into that backup folder; it is never deleted.
  If anything fails, the old label is loaded again. A re-run changes nothing.
- **Fresh install.** With no old plist, `install` writes a plist that runs `npm run serve` in this folder (the
  desk must be built first), with `HOME`, a `PATH` holding this Node, `RunAtLoad`, `KeepAlive` and
  `~/Library/Logs/nuzehub.log`.
- **Rollback.** `rollback` puts the backed-up `net.secondbrain.nuzehub.plist` back byte for byte (the backup copy
  stays), unloads `com.nuzehub.server`, loads the old label, checks health, then moves `com.nuzehub.server.plist`
  into the backup folder. A re-run changes nothing.
- **Never touched.** `data/`, `.env` files, `store.ts` and every other LaunchAgent. It never prints an
  environment value (names only). `--dry-run` shows the plan and changes nothing.

## Transcripts

The **Transcripts (YTT)** page reads YouTube notes and state from Second Brain (schema documented in
Second Brain 1.4.0 `docs/YOUTUBE.md`) and runs actions through the `brain youtube` CLI. Notes and the
state database are otherwise read-only. The page lives in the existing HUD shell in both HUDdy and GitHub
Dark. Selected rows use dark text on the accent. A `platform` field keeps the UI ready for Rumble later.

From the page you can manage channels (add, remove, Takeout import, Connect Google, pause / resume), see
sync status and health, set retrieval to a last-50-per-channel preset with Whisper off by default, grab a
single video or playlist (first N, languages, optional follow), read a transcript with a Watch button and
clickable timestamped lines, and run advanced or saved searches that deep-link to the hit. The top-bar
quick search also covers transcripts and jumps to the matching `^sNNNN` anchor. Actions stay loopback-only
with CSRF, like the rest of NuzeHub.

## Wikipedia Library

NuzeHub's Wikipedia Library panel searches a **local** full-text library that you build on your own Mac. This
repository does not include it, and you must never commit, push or upload the Wikipedia dataset or anything built
from it to GitHub or any other platform:

- Hugging Face dataset shards (`enwiki_namespace_0_*.jsonl.gz`)
- the built `wikipedia.sqlite` (or its `-journal` / `-wal` / `-shm` files)
- any dump or extract of article text

`.gitignore` guards these (`*.sqlite*`, `*.jsonl.gz`, `wikipedia-markdown/`).

**Source and license.** The dataset is
[marin-community/wikipedia-markdown](https://huggingface.co/datasets/marin-community/wikipedia-markdown) (English
Wikipedia, namespace 0). Article text is licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) by Wikipedia contributors; the Markdown conversion
is by the Marin Community. Cite Wikipedia when you reuse the text.

### Download from Hugging Face and build locally

Keep the download and the database **outside any git repository** (including this one). Each takes tens of
gigabytes.

```zsh
# 1. Download the dataset (Hugging Face CLI: pipx install "huggingface_hub[cli]")
hf download marin-community/wikipedia-markdown --repo-type dataset --local-dir ~/SecondBrain-data/wikipedia-markdown

# 2. Build the SQLite FTS5 library with Second Brain's sb-wiki-build (resumable: run it again after a stop)
sb-wiki-build --src ~/SecondBrain-data/wikipedia-markdown --db ~/SecondBrain-data/wiki/wikipedia.sqlite

# 3. Confirm the library is ready
brain wiki status
```

Then point the desk at it on the Mac that runs NuzeHub and restart NuzeHub: the Wikipedia Library panel (the live
AirHub patch `release/live-airhub-patches/nuzehub-1.4-wiki-library.diff`) reads `NUZEHUB_WIKI_DB`, then
`SB_WIKI_DB`, as the `wikipedia.sqlite` path. The dataset stays on your Macs; upload it nowhere.

## License

[MIT](LICENSE). Copyright (c) 2026 David P. Rush.

## Acknowledgements

NuzeHub was inspired by and derived from [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view) by
[Bilawal Sidhu](https://github.com/bilawalsidhu), a browser-based spatial intelligence view of live open-source data on
a photorealistic 3D globe (official site: [godseyeview.ai](https://godseyeview.ai/)). Many thanks to Bilawal Sidhu for
the original idea and work that NuzeHub's globe-centred desk grew from.
