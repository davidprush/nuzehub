# NuzeHub 1.2.4 paste blocks (AUT retrieval card)

One block per Mac: `AirHub.zsh`, `AlphaPro.zsh`, `AirClient.zsh`. Open Terminal on that Mac, paste the whole block
(it is one `( set -e -o pipefail … )` subshell, so a failed step stops it without closing the window) and wait for
`NuzeHub 1.2.4 (AUT retrieval card) is ready on <Mac>`. The three blocks are the same apart from the host id
(`airhub`, `alphapro`, `airclient`) and the label. AirHub is the default host of the `nuzehub-server` role.

## What a block does

1. `cd ~`, then the pre-check: docked or not (Thunderbolt Bridge status), whether Ollama answers on
   `localhost:11434` (Ollama first; LM Studio is only the fallback, and a missing LM Studio is never an error),
   and the current swap reading. It STOPs (exit 2, nothing changed) when swap used is 1024 MB or more, and WARNs
   at 512 MB, like the Ops blocks.
2. Stages in `${TMPDIR:-/tmp}/nuzehub-1.2.4` and copies `nuzehub-1.2.4.zip` and its `.sha256` from BotMachine's
   `ops-centre/releases` folder with `/usr/bin/scp` (by host name). If the zip is not there it prints `STOP: …`
   and a hint, and installs nothing.
3. Checks the zip's sha256 and every file against the zip's `MANIFEST.sha256`.
4. Finds NuzeHub: `NUZEHUB_HOME` from `~/.config/nuzehub/ops.env`, otherwise `~/Sites/nuzehub-v1`. It stops if that
   folder exists but is not NuzeHub.
5. **Update** (NuzeHub is there, including a 1.2.3 install): saves the previous tree (no `data/`, no `node_modules/`,
   no `.env` files) to `previous-nuzehub-1.2.4-src.tar.gz` in the working folder, then copies the 1.2.4 desk and ops
   files over the install and checks them against `MANIFEST.sha256`. If the installed `src/lib/youtube/store.ts` is
   not byte-identical to the shipped 1.2.2/1.2.4 file, that file is left in place, excluded from the MANIFEST check,
   and the block prints exactly `store.ts: kept local fix`. `data/`, `.env` files, `node_modules/` and LaunchAgents
   are not touched and NuzeHub is **not** restarted. Rebuild (or `npm ci`) and restart when you want the AUT retrieval
   card wrap to load. **Fresh** (no NuzeHub yet): copies the release there and prints the next step (`npm ci`, then
   INSTALL.md); nothing is started.
6. Writes `NUZEHUB_OPS_HOST=<this Mac>` to `~/.config/nuzehub/ops.env` (adds the one line if the file exists
   without it; every earlier byte is checked unchanged).
7. Links `~/.local/bin/nuzehub` only if nothing is there yet.
8. Checks that `data/`, the `.env` files and every LaunchAgent are byte-identical, that `nuzehub --version` prints
   `nuzehub 1.2.4`, and prints one `nuzehub health` line. Then prints the undo command.

It never prints a key, never loads or unloads a LaunchAgent and never touches the work volume or a desktop folder.
It never switches the active or saved theme: God's Eye HUD stays the default. The AirHub `store.ts` desk fix is not
in the 1.2.4 zip.

## After the block

```zsh
nuzehub --version          # nuzehub 1.2.4
nuzehub health             # nuzehub 1.2.4 on airhub: ok · web answering (lan) · … · Ollama answering
nuzehub health --json      # the ops-health/1 object Ops Centre reads
```

Rebuild and restart the desk when you want the Transcripts AUT retrieval keys to wrap as whole segments in a narrow card.

## Testing the blocks (BotMachine only)

`test-blocks.zsh` runs all three blocks on BotMachine against the release zip, with stand-in `scp` and `curl` and
a throwaway HOME per run:

```zsh
zsh paste-blocks/1.2.4/test-blocks.zsh <folder with nuzehub-1.2.4.zip and .sha256> [log folder]
```

Cases: hygiene (no work-volume path, desktop path or private address in any block or in this file), `cd ~` first,
pre-check before staging, missing zip, fresh install, update over an existing NuzeHub 1.2.3 (data, `.env.local` and
LaunchAgents byte-identical; the desk `src/` is replaced; an existing `ops.env` keeps every byte and gains one
line), a rerun (config byte-identical), a run with `TMPDIR` unset (stages in `/tmp/nuzehub-1.2.4`), a local patched
`store.ts` that is kept (and an unpatched one that is updated), and swap used at 1024 MB (STOP) and 512 MB (WARN).
