# NuzeHub web 1.3.0 paste blocks (AirHub)

1.3.0 restores the Dec 4 web look (the 1.2.10 theme, glass and live globe) on top of every 1.2.16 function, keeps the slim single
Day row, and moves the NuzeHub.app code to ops-centre/nuzehub-desktop-standalone. The install steps are the 1.2.16 steps; on an
update the script also removes the files 1.3.0 no longer ships (they stay in the saved previous tree). No saved state needs
clearing; reload the page once in the browser.

The block fetches `apply-nuzehub-1.3.0.zsh` from BotMachine with `/usr/bin/scp`, checks its sha256 against the pinned value
(`PIN=` below is the sha256 of the script), and runs it with `/bin/zsh -f`. The script fetches `nuzehub-web-1.3.0.zip`, checks
the zip and every file in it, and updates the desk.

Script sha256: `cedeaaae969ceac91b1f4bac8f4ff87807ac305b7311a7547928a50aee187917`

**Run on AirHub: install 1.3.0**

```zsh
( set -e -o pipefail
cd ~
echo "== NuzeHub web 1.3.0 · AirHub · pre-check"
TB=$( { /sbin/ifconfig bridge0 2>/dev/null || true; } | /usr/bin/awk '/status:/ {print $2}')
if [ "$TB" = "active" ]; then echo "docked: yes (Thunderbolt Bridge up)"; else echo "docked: no (Thunderbolt Bridge ${TB:-absent})"; fi
OV=$(/usr/bin/curl -s -m 2 http://localhost:11434/api/version 2>/dev/null || true)
if [ -n "$OV" ]; then echo "ollama: answering /api/version $OV"; else echo "ollama: no answer on localhost:11434"; fi
echo "swap (info only, never a stop): $( { /usr/sbin/sysctl -n vm.swapusage 2>/dev/null || echo unknown; } )"
STAGE=$(/usr/bin/printf '%s/nuzehub-web-1.3.0' "${TMPDIR:-/tmp}" | /usr/bin/sed -e 's#//*#/#g'); /bin/mkdir -p "$STAGE"
echo "working folder: $STAGE"
echo "== fetch the apply script"
cd "$STAGE"
H=david@botmachine
H=$H.local
SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases
SCRIPT=apply-nuzehub-1.3.0.zsh
PIN=cedeaaae969ceac91b1f4bac8f4ff87807ac305b7311a7547928a50aee187917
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

Rollback to 1.2.16: see ROLLBACK.md in this folder (the unchanged 1.2.16 AirHub block, PIN e74e4e50e93fc4add3563491289a8e69d28cb4cf7b3ebd3be0d00f3c3d66f81d).
