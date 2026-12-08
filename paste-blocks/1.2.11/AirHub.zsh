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
