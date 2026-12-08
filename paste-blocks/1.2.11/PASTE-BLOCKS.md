# NuzeHub 1.2.11 paste blocks

One block, for AirHub. Paste it into Terminal on AirHub. It fetches `apply-nuzehub-1.2.11.zsh` from BotMachine with
`/usr/bin/scp`, checks its sha256 against the pinned value (`PIN=` below is the sha256 of the script), and runs it with
`/bin/zsh -f`. The script fetches `nuzehub-1.2.11.zip`, checks the zip and every file in it, and updates the desk.

New in 1.2.11: the script finishes the install itself. In the NuzeHub folder it runs `npm ci` and `npm run build`,
restarts NuzeHub's own LaunchAgent (`launchctl kickstart -k`, labels `net.secondbrain.nuzehub` and `nuzehub` only),
waits up to 120 s for the web health check (`nuzehub health --json`), and confirms the page on port 8080 is the new
build, so NuzeHub.app shows content. Your `data/`, `.env` files and LaunchAgent files stay put (checked before the
restart). Swap is printed for information only. Logs: `npm-ci.log` and `npm-build.log` in the working folder.

The host is set in two lines, `H=david@botmachine` then `H=$H.local`, and `SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases`.
The pre-check heading prints once and the working folder never shows a doubled slash.

Script sha256: `02385dbce5c79aaeec70c0e28f86aec549c0e9783e298cf17e3282a8c583a8e2`

**Run on AirHub**

```zsh
# ---- AirHub: NuzeHub 1.2.11 update, build and restart (data, .env and LaunchAgent files stay put) ----
( set -e -o pipefail
cd ~
echo "== NuzeHub 1.2.11 · AirHub · pre-check"
TB=$( { /sbin/ifconfig bridge0 2>/dev/null || true; } | /usr/bin/awk '/status:/ {print $2}')
if [ "$TB" = "active" ]; then echo "docked: yes (Thunderbolt Bridge up)"; else echo "docked: no (Thunderbolt Bridge ${TB:-absent})"; fi
OV=$(/usr/bin/curl -s -m 2 http://localhost:11434/api/version 2>/dev/null || true)
if [ -n "$OV" ]; then echo "ollama: answering /api/version $OV (Ollama first; LM Studio only as a fallback)"; else echo "ollama: no answer on localhost:11434 (NuzeHub falls back to LM Studio only if it answers)"; fi
echo "swap (info only, never a stop): $( { /usr/sbin/sysctl -n vm.swapusage 2>/dev/null || echo unknown; } )"
STAGE=$(/usr/bin/printf '%s/nuzehub-1.2.11' "${TMPDIR:-/tmp}" | /usr/bin/sed -e 's#//*#/#g'); /bin/mkdir -p "$STAGE"
echo "working folder: $STAGE"
echo "== fetch the apply script"
cd "$STAGE"
H=david@botmachine
H=$H.local
SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases
SCRIPT=apply-nuzehub-1.2.11.zsh
PIN=02385dbce5c79aaeec70c0e28f86aec549c0e9783e298cf17e3282a8c583a8e2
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
