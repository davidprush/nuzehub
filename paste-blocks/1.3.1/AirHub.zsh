( set -e -o pipefail
cd ~
echo "== NuzeHub web 1.3.1 install · AirHub · pre-check"
echo "swap (info only, never a stop): $( { /usr/sbin/sysctl -n vm.swapusage 2>/dev/null || echo unknown; } )"
STAGE=$(/usr/bin/printf '%s/nuzehub-web-1.3.1' "${TMPDIR:-/tmp}" | /usr/bin/sed -e 's#//*#/#g'); /bin/mkdir -p "$STAGE"
echo "working folder: $STAGE"
echo "== fetch the apply script"
cd "$STAGE"
H=david@botmachine
H=$H.local
SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases
SCRIPT=apply-nuzehub-1.3.1.zsh
PIN=69b724229406ee67f0e6cbdd2b27e5350806f5888b3b2a50f81210279a7811f4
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
