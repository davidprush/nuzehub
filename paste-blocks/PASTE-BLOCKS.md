# NuzeHub 1.1.0 — paste blocks (Ops Centre S7)

One block per Mac: `AirHub.zsh`, `AlphaPro.zsh`, `AirClient.zsh`. Open Terminal on that Mac, paste the whole block
(it is one `( set -e -o pipefail … )` subshell, so a failed step stops it without closing the window) and wait for
`NuzeHub 1.1.0 Ops Centre onboarding is ready on <Mac>`. The three blocks are the same apart from the host id
(`airhub`, `alphapro`, `airclient`) and the label. AirHub is the default host of the `nuzehub-server` role.

## What a block does

1. `cd ~`, then the pre-check: docked or not (Thunderbolt Bridge status), whether Ollama answers on
   `localhost:11434` (Ollama first; LM Studio is only the fallback, and a missing LM Studio is never an error),
   and the current swap reading.
2. Stages in `${TMPDIR:-/tmp}/nuzehub-1.1.0` and copies `nuzehub-s7-1.1.0.zip` and its `.sha256` from BotMachine's
   `ops-centre/releases` folder with `/usr/bin/scp` (by host name). If the zip is not there it prints `STOP: …`
   and a hint, and installs nothing.
3. Checks the zip's sha256 and every file against the zip's `MANIFEST.sha256`.
4. Finds NuzeHub: `NUZEHUB_HOME` from `~/.config/nuzehub/ops.env`, otherwise `~/Sites/nuzehub-v1`. It stops if that
   folder exists but is not NuzeHub.
5. **Update** (NuzeHub is there): saves the previous ops files to `previous-nuzehub-ops-files.tar.gz` in the
   working folder, then adds only `bin/nuzehub`, `bin/nuzehub.mjs`, `ops-app.toml` and `ops-role.toml` and checks
   them against `MANIFEST.sha256`. The desk code, `data/`, `.env` files and `node_modules/` are not touched and
   NuzeHub is **not** restarted (1.1.0 changes nothing visual). **Fresh** (no NuzeHub yet): copies the release
   there and prints the next step (`npm ci`, then INSTALL.md); nothing is started.
6. Writes `NUZEHUB_OPS_HOST=<this Mac>` to `~/.config/nuzehub/ops.env` (adds the one line if the file exists
   without it; every earlier byte is checked unchanged).
7. Links `~/.local/bin/nuzehub` only if nothing is there yet.
8. Checks that `data/`, the `.env` files and every LaunchAgent are byte-identical, that `nuzehub --version` prints
   `nuzehub 1.1.0`, and prints one `nuzehub health` line. Then prints the undo command.

It never prints a key, never loads or unloads a LaunchAgent and never touches the work volume or a desktop folder.

## After the block

```zsh
nuzehub --version          # nuzehub 1.1.0
nuzehub health             # nuzehub 1.1.0 on airhub: ok · web answering (lan) · 19 feeds (19 on) · Ollama answering
nuzehub health --json      # the ops-health/1 object Ops Centre reads
```

## Testing the blocks (BotMachine only)

`test-blocks.zsh` runs all three blocks on BotMachine against the release zip, with stand-in `scp` and `curl` and
a throwaway HOME per run:

```zsh
zsh paste-blocks/test-blocks.zsh <folder with nuzehub-s7-1.1.0.zip and .sha256> [log folder]
```

Cases: hygiene (no work-volume path, desktop path or private address in any block or in this file), `cd ~` first,
pre-check before staging, missing zip, fresh install, update over an existing NuzeHub (data, `.env.local`, desk
code and LaunchAgents byte-identical; an existing `ops.env` keeps every byte and gains one line), a rerun (config
byte-identical) and a run with `TMPDIR` unset (stages in `/tmp/nuzehub-1.1.0`).
