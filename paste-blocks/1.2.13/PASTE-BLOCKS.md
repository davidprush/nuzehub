# NuzeHub 1.2.13 paste blocks

One block, for AirHub. Paste it into Terminal on AirHub. It fetches `apply-nuzehub-1.2.13.zsh` from BotMachine with
`/usr/bin/scp`, checks its sha256 against the pinned value (`PIN=` below is the sha256 of the script), and runs it with
`/bin/zsh -f`. The script fetches `nuzehub-1.2.13.zip`, checks the zip and every file in it, and updates the desk.

The script finishes the install itself. In the NuzeHub folder it runs `npm ci` and `npm run build`, restarts NuzeHub's
own LaunchAgent (`launchctl kickstart -k`, labels `net.secondbrain.nuzehub` and `nuzehub` only), waits up to 120 s for
the web health check (`nuzehub health --json`), and confirms the page on port 8080. The page check recognises the
TanStack Start dev server (`src="/@id/virtual:tanstack-start-dev-client-entry"`, what `npm run dev` serves) and
`/@vite/client` as a dev-served page and passes; a built page still has to use `/assets/*.js` files that exist in the
new build. Your `data/`, `.env` files and LaunchAgent files stay put (checked before the restart). Swap is printed for
information only. Logs: `npm-ci.log` and `npm-build.log` in the working folder.

The block has no comment lines (interactive zsh rejects a line starting with #). The host is set in two lines,
`H=david@botmachine` then `H=$H.local`, and `SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases`. The pre-check
heading prints once and the working folder never shows a doubled slash.

Script sha256: `02b39f1f66e975ab33cc729ee028f7a3f321c92cfb9f27372fda43e364028162`

**Run on AirHub**

```zsh
( set -e -o pipefail
cd ~
echo "== NuzeHub 1.2.13 · AirHub · pre-check"
TB=$( { /sbin/ifconfig bridge0 2>/dev/null || true; } | /usr/bin/awk '/status:/ {print $2}')
if [ "$TB" = "active" ]; then echo "docked: yes (Thunderbolt Bridge up)"; else echo "docked: no (Thunderbolt Bridge ${TB:-absent})"; fi
OV=$(/usr/bin/curl -s -m 2 http://localhost:11434/api/version 2>/dev/null || true)
if [ -n "$OV" ]; then echo "ollama: answering /api/version $OV"; else echo "ollama: no answer on localhost:11434"; fi
echo "swap (info only, never a stop): $( { /usr/sbin/sysctl -n vm.swapusage 2>/dev/null || echo unknown; } )"
STAGE=$(/usr/bin/printf '%s/nuzehub-1.2.13' "${TMPDIR:-/tmp}" | /usr/bin/sed -e 's#//*#/#g'); /bin/mkdir -p "$STAGE"
echo "working folder: $STAGE"
echo "== fetch the apply script"
cd "$STAGE"
H=david@botmachine
H=$H.local
SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases
SCRIPT=apply-nuzehub-1.2.13.zsh
PIN=02b39f1f66e975ab33cc729ee028f7a3f321c92cfb9f27372fda43e364028162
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
