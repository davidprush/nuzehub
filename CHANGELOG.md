# Changelog

## 1.2.2

Opt-in **HUDdy Slate** (tokens from `huddy-theme` 0.2.0 / HUDdy Themes 1.2; accent `#78c8dc`, text-on-accent `#090e18`). God's Eye HUD stays the default dark theme and is visually unchanged, as is GitHub Dark. A saved theme is never overwritten.


## 1.2.1 (YT-E nits: open reader evidence, S7 archive runner, path hygiene)

- Official `docs/screenshots/transcripts-reader-{hud,github}.png` at 1440×900 now show the open transcript (Watch button and `&t=` lines). The capture harness waits for those controls instead of clicking list chrome. The reader UI itself is unchanged.
- `tests/s7/run-s7.zsh` and `npm run test:s7` run only `tests/s7/cli.test.mjs` (18 cases) so a clean git archive of the tag exits 0. `zero-visual.test.mjs` stays in the tree but is not invoked.
- There are no `/Volumes/Work` or `~/Desktop` paths in the tree, zip or export (allowed prohibition / zero sentences only). Vault examples use `~/SecondBrain`.
- `package.json`, `ops-app.toml` and `nuzehub --version` report 1.2.1. Paste blocks in `paste-blocks/1.2.1/` update from the 1.2.0 zip. Wikipedia Library README and `.gitignore` guards are unchanged.

## 1.2.0 (YouTube Transcripts YT-E: Transcripts page)

- New **Transcripts (YTT)** page in the existing HUD shell: channel list and management (add / remove,
  Takeout import, Connect Google, pause / resume), sync status and health, retrieval controls (AUT / CFG,
  last-50-per-channel preset, Whisper off by default), a one-off Get transcript box also reachable from
  the top bar, a reader with Watch (`watch_url`) and clickable timestamped lines, top-bar search that
  jumps to `^sNNNN` anchors, and Advanced search (channel, date, duration, source, language, tags,
  phrase / boolean / field, saved searches, deep links). The UI is platform-pluggable via the `platform`
  field (Rumble later). Actions are loopback-only with CSRF.
- Matches the HUD in HUDdy and GitHub Dark. No global accent-foreground change; selected rows use dark
  text on the accent. No `#ffffff` on the eight new 1440×900 screenshots. The 13 existing gallery shots
  are unchanged (content right of the rail is pixel-identical to 1.1.0; the new YTT rail item is expected).
- `package.json`, `ops-app.toml` and `nuzehub --version` report 1.2.0. Paste blocks in `paste-blocks/1.2.0/`.
- Wikipedia Library README and `.gitignore` guards are unchanged.

## 1.1.0 (Ops Centre S7: NuzeHub Server onboarding, zero visual change)

- New standalone `nuzehub` command (`bin/nuzehub`, pure Node, no dependencies): `nuzehub --version` and
  `nuzehub health [--json]` (`ops-health/1`, counts and states only, under 4 KB, typically under 1 s). Host id
  from `NUZEHUB_OPS_HOST` or `~/.config/nuzehub/ops.env`; unset or invalid exits 2 with no output.
- `ops-app.toml` (`ops-app/2`, version 1.1.0, kind `service`) and `ops-role.toml` (`ops-role/1`, the
  `nuzehub-server` role with launchd argv lists for `net.secondbrain.nuzehub`).
- Works standalone with Ops Centre's `ops-agent` absent, present or removed; no runtime dependency on `ops-core`
  or `ops-agent`.
- README: Ops Centre section and Wikipedia Library (Hugging Face download, local `sb-wiki-build`, CC BY-SA 4.0,
  never upload the dataset). `.gitignore` guards `*.sqlite*`, `*.jsonl.gz`, `wikipedia-markdown/`.
- Paste blocks for AirHub, AlphaPro and AirClient (`paste-blocks/`) with `test-blocks.zsh`.
- **Zero visual change:** no UI, CSS, layout, globe, theme, font or public asset file changed; the built output is
  byte-identical to 1.0.0 apart from Nitro's build timestamp, and masked headless screenshots are pixel-identical.

## 1.0.0

- The NuzeHub desk as of the live AirHub patch series through the Wikipedia Library panel (see CHANGES.md).
