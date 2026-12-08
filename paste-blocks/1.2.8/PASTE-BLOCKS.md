# NuzeHub 1.2.8 paste blocks

One block, for AirHub. Paste it into Terminal on AirHub. It fetches `apply-nuzehub-1.2.8.zsh` from BotMachine with
`/usr/bin/scp`, checks its sha256 against the pinned value (`PIN=` below is the sha256 of the script), and runs it with
`/bin/zsh -f`. The script fetches `nuzehub-1.2.8.zip`, checks the zip and every file in it, and updates the desk. Your
`data/`, `.env` files and LaunchAgents stay put; NuzeHub is not restarted. Swap is printed for information only.

The block itself is unchanged from 1.2.7 apart from the version and the pin: the pre-check heading prints once and the
working folder never shows a doubled slash (a `TMPDIR` that ends in `/` used to print `T//`).

After it finishes: `cd` into the NuzeHub folder it prints, run `npm ci && npm run build`, then restart NuzeHub.

Script sha256: `d684d045e896b8674d40dbe6266412dff94d1960d6bd1361fec0a6d4d929b859`

```zsh
# ---- AirHub: NuzeHub 1.2.8 update (data, .env and LaunchAgents stay put) ----
( set -e -o pipefail
cd ~
echo "== NuzeHub 1.2.8 · AirHub · pre-check"
TB=$( { /sbin/ifconfig bridge0 2>/dev/null || true; } | /usr/bin/awk '/status:/ {print $2}')
if [ "$TB" = "active" ]; then echo "docked: yes (Thunderbolt Bridge up)"; else echo "docked: no (Thunderbolt Bridge ${TB:-absent})"; fi
OV=$(/usr/bin/curl -s -m 2 http://localhost:11434/api/version 2>/dev/null || true)
if [ -n "$OV" ]; then echo "ollama: answering /api/version $OV (Ollama first; LM Studio only as a fallback)"; else echo "ollama: no answer on localhost:11434 (NuzeHub falls back to LM Studio only if it answers)"; fi
echo "swap (info only, never a stop): $( { /usr/sbin/sysctl -n vm.swapusage 2>/dev/null || echo unknown; } )"
STAGE=$(/usr/bin/printf '%s/nuzehub-1.2.8' "${TMPDIR:-/tmp}" | /usr/bin/sed -e 's#//*#/#g'); /bin/mkdir -p "$STAGE"
echo "working folder: $STAGE"
echo "== fetch the apply script"
cd "$STAGE"
SRC=david@botmachine.local:/Users/Shared/GrokProjects/ops-centre/releases
SCRIPT=apply-nuzehub-1.2.8.zsh
PIN=d684d045e896b8674d40dbe6266412dff94d1960d6bd1361fec0a6d4d929b859
MISS="STOP: $SCRIPT (or its .sha256) is not available from $SRC. Hint: check that BotMachine is awake and reachable, and that ops-centre/releases/$SCRIPT exists there. Nothing was installed."
if /usr/bin/scp -q "$SRC/$SCRIPT" "$SRC/${SCRIPT}.sha256" .; then :; else echo "$MISS"; exit 1; fi
if [ -s "$SCRIPT" ] && [ -s "${SCRIPT}.sha256" ]; then :; else echo "$MISS"; exit 1; fi
GOT=$(/usr/bin/shasum -a 256 "$SCRIPT" | /usr/bin/awk '{print $1}')
if [ "$GOT" = "$PIN" ]; then
  echo "$SCRIPT: sha256 matches the pinned value"
else
  echo "STOP: $SCRIPT sha256 is $GOT, expected $PIN. Nothing was installed."
  exit 1
fi
/usr/bin/shasum -a 256 -c "${SCRIPT}.sha256"
/bin/zsh -f "./$SCRIPT"
)
```
