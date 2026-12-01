# NuzeHub 1.2.5 AirHub paste block

This folder is the AirHub update for NuzeHub Server 1.2.5 (Vite `allowedHosts` for `*.local` names).

Paste only `AirHub.zsh`. It is a short scp-fetch-and-run wrapper:

1. Starts with `cd ~` inside `( set -e -o pipefail ... )`.
2. Pre-checks that the Mac is docked (Thunderbolt Bridge) and that Ollama answers, then STOPs unless swap used is `0.00M`.
3. Stages under `${TMPDIR:-/tmp}/nuzehub-1.2.5`.
4. Copies `apply-nuzehub-1.2.5.zsh` (and its `.sha256`) from `david@botmachine.local:/Users/Shared/GrokProjects/ops-centre/releases` using `/usr/bin/scp` by host name.
5. Checks the script sha256 against the pinned value in the wrapper, then runs the script.

The wrapper contains zero `!` characters, so pasting it into zsh will not trigger history expansion.

The fetched script installs `nuzehub-1.2.5.zip` the same way as 1.2.4 (update keeps `data/`, `.env` files, LaunchAgents, and a locally patched `src/lib/youtube/store.ts`), then runs `scripts/ensure-vite-allowed-hosts.py` so `allowedHosts: ["airhub.local", ".local"],` is present once. AirHub already has that line; a re-run is idempotent and will not duplicate it. Old stock configs that lack the line get it inserted once.

Do not paste `apply-nuzehub-1.2.5.zsh` itself.

Harness: `zsh test-blocks.zsh [folder with the 1.2.5 zip + sidecar, or omit to build a temp zip] [log folder]`.
It covers present, absent, no-`!`, sha-mismatch and swap-not-zero. scp and curl are local stand-ins. No live network.
