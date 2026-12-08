# NuzeHub 1.2.6 AirHub paste block

This folder is the AirHub update for NuzeHub Server 1.2.6 (dev server fix, look sync, contrast and no stark white).

Paste only `AirHub.zsh`. It is a short scp-fetch-and-run wrapper:

1. Starts with `cd ~` inside `( set -e -o pipefail ... )`.
2. Pre-checks that the Mac is docked (Thunderbolt Bridge) and that Ollama answers, and reports swap for information only (swap is never a stop).
3. Stages under `${TMPDIR:-/tmp}/nuzehub-1.2.6`.
4. Copies `apply-nuzehub-1.2.6.zsh` (and its `.sha256`) from `david@botmachine.local:/Users/Shared/GrokProjects/ops-centre/releases` using `/usr/bin/scp` by host name.
5. Checks the script sha256 against the pinned value (`PIN=` is the sha256 of the fetched script), then runs it with `/bin/zsh -f`.

The wrapper and the fetched script contain zero `!` characters, so pasting into zsh will not trigger history expansion.

The fetched script installs `nuzehub-1.2.6.zip` the same way as 1.2.5: an update keeps `data/`, `.env` files and LaunchAgents, and keeps a locally patched `src/lib/youtube/store.ts` (stock 1.2.4/1.2.5 and 1.2.6 copies are replaced). A kept local `store.ts` that only imports types or `emptySnapshot` from `./snapshot.ts` is pointed at `./snapshot-core.ts`, so `node:fs` stays out of the browser bundle. It then runs `scripts/ensure-vite-allowed-hosts.py`, so `allowedHosts: ["airhub.local", ".local"],` is present once (the 1.2.5 fix is kept). NuzeHub is not restarted.

Do not paste `apply-nuzehub-1.2.6.zsh` itself.

Harness: `zsh -f test-blocks.zsh [folder with the 1.2.6 zip + sidecar, or omit to build a temp zip] [log folder]`.
It covers hygiene (PIN = script sha = sidecar, zero `!`, `zsh -f`, swap info only), swap-used (proceeds), sha-mismatch, present (seeded from 1.2.5), absent (seeded from 1.2.4) and store-local. scp, curl and sysctl are local stand-ins. No live network.
