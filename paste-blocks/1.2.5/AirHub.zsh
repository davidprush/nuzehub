# ---- AirHub: NuzeHub 1.2.5 Vite allowedHosts update (data, .env and LaunchAgents stay put) ----
( set -e -o pipefail
cd ~
echo "== NuzeHub 1.2.5 · AirHub · pre-check"
TB=$( { /sbin/ifconfig bridge0 2>/dev/null || true; } | /usr/bin/awk '/status:/ {print $2}')
if [ "$TB" = "active" ]; then echo "docked: yes (Thunderbolt Bridge up)"; else echo "docked: no (Thunderbolt Bridge ${TB:-absent})"; fi
OV=$(/usr/bin/curl -s -m 2 http://localhost:11434/api/version 2>/dev/null || true)
if [ -n "$OV" ]; then echo "ollama: answering /api/version $OV (Ollama first; LM Studio only as a fallback)"; else echo "ollama: no answer on localhost:11434 (NuzeHub falls back to LM Studio only if it answers)"; fi
echo "swap: $(/usr/sbin/sysctl -n vm.swapusage)"
USED=$(/usr/sbin/sysctl -n vm.swapusage | /usr/bin/awk '{print $6}')
case "$USED" in
  0.00M) echo "swap used is 0.00M" ;;
  *) echo "STOP: swap used is ${USED} (must be 0.00M). Close something heavy, then paste again. Nothing changed."; exit 2 ;;
esac
STAGE="${TMPDIR:-/tmp}"; STAGE="${STAGE%/}/nuzehub-1.2.5"; /bin/mkdir -p "$STAGE"
echo "working folder: $STAGE"
echo "== fetch the apply script"
cd "$STAGE"
SRC=david@botmachine.local:/Users/Shared/GrokProjects/ops-centre/releases
SCRIPT=apply-nuzehub-1.2.5.zsh
PIN=8c45ab9cc2bb3415af14ee4ea1311f9164b532fb7ea95ad9323f756fd3a4b92e
if /usr/bin/scp -q "$SRC/$SCRIPT" "$SRC/${SCRIPT}.sha256" .; then
  :
else
  echo "STOP: $SCRIPT (or its .sha256) is not available from $SRC."
  echo "Hint: check that BotMachine is awake and reachable, and that ops-centre/releases/$SCRIPT exists there. Nothing was installed."
  exit 1
fi
if [ -s "$SCRIPT" ]; then
  if [ -s "${SCRIPT}.sha256" ]; then
    :
  else
    echo "STOP: $SCRIPT (or its .sha256) is not available from $SRC."
    echo "Hint: check that BotMachine is awake and reachable, and that ops-centre/releases/$SCRIPT exists there. Nothing was installed."
    exit 1
  fi
else
  echo "STOP: $SCRIPT (or its .sha256) is not available from $SRC."
  echo "Hint: check that BotMachine is awake and reachable, and that ops-centre/releases/$SCRIPT exists there. Nothing was installed."
  exit 1
fi
GOT=$(/usr/bin/shasum -a 256 "$SCRIPT" | /usr/bin/awk '{print $1}')
if [ "$GOT" = "$PIN" ]; then
  echo "$SCRIPT: sha256 matches the pinned value"
else
  echo "STOP: $SCRIPT sha256 is $GOT, expected $PIN. Nothing was installed."
  exit 1
fi
/usr/bin/shasum -a 256 -c "${SCRIPT}.sha256"
/bin/zsh "./$SCRIPT"
)
