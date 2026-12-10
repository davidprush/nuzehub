( set -e -o pipefail
cd ~
echo "== NuzeHub web 1.3.4 rollback to 1.3.3 · AirHub · pre-check"
echo "swap (info only, never a stop): $( { /usr/sbin/sysctl -n vm.swapusage 2>/dev/null || echo unknown; } )"
STAGE=$(/usr/bin/printf '%s/nuzehub-web-1.3.4' "${TMPDIR:-/tmp}" | /usr/bin/sed -e 's#//*#/#g'); /bin/mkdir -p "$STAGE"
echo "working folder: $STAGE"
echo "== fetch the rollback script"
cd "$STAGE"
H=david@botmachine
H=$H.local
SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases
SCRIPT=rollback-nuzehub-1.3.4.zsh
PIN=b275298009a07f26a0e84384da731d99b84e96e42373920584c70e8d19f1252b
MISS="STOP: $SCRIPT is not available from $SRC. Hint: check that BotMachine is awake and reachable. Nothing was changed."
if /usr/bin/scp -q "$SRC/$SCRIPT" .; then :; else echo "$MISS"; exit 1; fi
if [ -s "$SCRIPT" ]; then :; else echo "$MISS"; exit 1; fi
GOT=$(/usr/bin/shasum -a 256 "$SCRIPT" | /usr/bin/awk '{print $1}')
if [ "$GOT" = "$PIN" ]; then
  echo "$SCRIPT: sha256 matches the pinned value"
else
  echo "STOP: $SCRIPT sha256 is $GOT, expected $PIN. Nothing was changed."
  exit 1
fi
/bin/zsh -f "./$SCRIPT"
)
