# NuzeHub 1.2.16 paste blocks

1.2.16 fixes the Transcripts page crash (Second Brain's last_run is an object, 1.2.15 drew it as text) and keeps one failing page from taking the desk down. The script checks that the new build carries the fix before it says it is ready. No saved state needs clearing; reload the page once in the browser.

One block, for AirHub. Paste it into Terminal on AirHub. It fetches `apply-nuzehub-1.2.16.zsh` from BotMachine with
`/usr/bin/scp`, checks its sha256 against the pinned value (`PIN=` below is the sha256 of the script), and runs it with
`/bin/zsh -f`. The script fetches `nuzehub-1.2.16.zip`, checks the zip and every file in it, and updates the desk.

The script finishes the install itself. In the NuzeHub folder it runs `npm ci` and `npm run build`. Since 1.2.15 it
then switches NuzeHub's own LaunchAgent (`net.secondbrain.nuzehub`, or `nuzehub`) from the dev server (`npm run dev`)
to the built bundle (`npm run serve`, `vite preview` on port 8080 with the same allowedHosts), which is what makes the
globe smooth in NuzeHub.app. It changes the plist only when its command is exactly the stock `exec npm run dev`, saves the
old plist next to the script first (`net.secondbrain.nuzehub.plist.before`; the Undo line puts it back), checks the new one
with `plutil -lint`, and reloads the agent (`launchctl bootout` then `bootstrap`) only if it was loaded. A LaunchAgent with
any other command is left as it is and named. Every other LaunchAgent file stays byte-identical (checked). It then waits
up to 120 s for the web health check (`nuzehub health --json`) and confirms the page on port 8080 is the new build
(`/assets/*.js` files that exist in it); a page still served by the dev server is a STOP, unless the agent is custom.
Your `data/` and `.env` files stay put. Swap is printed for information only. Logs: `npm-ci.log` and `npm-build.log`
in the working folder.

The block has no comment lines (interactive zsh rejects a line starting with #). The host is set in two lines,
`H=david@botmachine` then `H=$H.local`, and `SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases`. The pre-check
heading prints once and the working folder never shows a doubled slash.

Script sha256: `e74e4e50e93fc4add3563491289a8e69d28cb4cf7b3ebd3be0d00f3c3d66f81d`

**Run on AirHub**

```zsh
( set -e -o pipefail
cd ~
echo "== NuzeHub 1.2.16 · AirHub · pre-check"
TB=$( { /sbin/ifconfig bridge0 2>/dev/null || true; } | /usr/bin/awk '/status:/ {print $2}')
if [ "$TB" = "active" ]; then echo "docked: yes (Thunderbolt Bridge up)"; else echo "docked: no (Thunderbolt Bridge ${TB:-absent})"; fi
OV=$(/usr/bin/curl -s -m 2 http://localhost:11434/api/version 2>/dev/null || true)
if [ -n "$OV" ]; then echo "ollama: answering /api/version $OV"; else echo "ollama: no answer on localhost:11434"; fi
echo "swap (info only, never a stop): $( { /usr/sbin/sysctl -n vm.swapusage 2>/dev/null || echo unknown; } )"
STAGE=$(/usr/bin/printf '%s/nuzehub-1.2.16' "${TMPDIR:-/tmp}" | /usr/bin/sed -e 's#//*#/#g'); /bin/mkdir -p "$STAGE"
echo "working folder: $STAGE"
echo "== fetch the apply script"
cd "$STAGE"
H=david@botmachine
H=$H.local
SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases
SCRIPT=apply-nuzehub-1.2.16.zsh
PIN=e74e4e50e93fc4add3563491289a8e69d28cb4cf7b3ebd3be0d00f3c3d66f81d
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
