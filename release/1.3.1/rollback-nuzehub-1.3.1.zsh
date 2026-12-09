# NuzeHub 1.3.1 -> 1.3.0 rollback for AirHub. Fetched by the rollback paste block and run with /bin/zsh -f, not pasted.
# Puts back .env.local as it was before 1.3.1 (from ~/.config/nuzehub/before-1.3.1), then fetches the released
# 1.3.0 apply script, checks its pinned sha256 and runs it (the unchanged 1.3.0 install steps). Zero exclamation marks.
set -e -o pipefail
PHRASE="APPROVE NUZEHUB 1.3.1 UNDO"
PIN130=cedeaaae969ceac91b1f4bac8f4ff87807ac305b7311a7547928a50aee187917
SRC=david@botmachine.local:/Users/Shared/GrokProjects/ops-centre/releases
BK="$HOME/.config/nuzehub/before-1.3.1"
HERE=$(cd "$(dirname "$0")" && pwd)
HERE=$(/usr/bin/printf '%s' "$HERE" | /usr/bin/sed -e 's#//*#/#g')
cd "$HERE"
echo "== rollback pre-check (read-only)"
echo "swap (info only, never a stop): $( { /usr/sbin/sysctl -n vm.swapusage 2>/dev/null || echo unknown; } )"
CFG="$HOME/.config/nuzehub/ops.env"
DEST=""
if [ -f "$CFG" ]; then
  DEST=$(/usr/bin/awk -F= '/^NUZEHUB_HOME=/ {v = substr($0, 14)} END {print v}' "$CFG")
  DEST=${DEST#\"}; DEST=${DEST%\"}; DEST=${DEST/#\~/$HOME}
fi
[ -n "$DEST" ] || DEST="$HOME/Sites/nuzehub-v1"
DEST=$(/usr/bin/printf '%s' "$DEST" | /usr/bin/sed -e 's#//*#/#g' -e 's#\(.\)/$#\1#')
INSTALLED=$(/usr/bin/awk -F'"' '/^  "version":/ {print $4; exit}' "$DEST/package.json" 2>/dev/null || true)
echo "NuzeHub folder: $DEST (installed version: ${INSTALLED:-unknown})"
if [ -f "$BK/env.local.before" ]; then ENVPLAN="put back the saved .env.local"; elif [ -f "$BK/env.local.absent" ]; then ENVPLAN="remove .env.local (there was none before 1.3.1)"; else echo "STOP: no saved .env.local state in ~/.config/nuzehub/before-1.3.1 (1.3.1 was not installed by its block). Nothing changed."; exit 1; fi
echo "== plan"
echo "  .env.local: $ENVPLAN"
echo "  then: run the released NuzeHub 1.3.0 apply script (sha256 pinned), which reinstalls 1.3.0, rebuilds and restarts the desk"
echo "To go ahead, type exactly:  $PHRASE"
if [ -n "${NUZEHUB_TYPED:-}" ]; then typed=$NUZEHUB_TYPED; elif read -r typed; then :; else typed=""; fi
if [ "$typed" = "$PHRASE" ]; then :; else echo "STOP: the phrase did not match. Nothing changed."; exit 1; fi
echo "== fetch the 1.3.0 apply script"
S=apply-nuzehub-1.3.0.zsh
if /usr/bin/scp -q "$SRC/$S" .; then :; else echo "STOP: could not copy $S from BotMachine. Nothing changed."; exit 1; fi
GOT=$(/usr/bin/shasum -a 256 "$S" | /usr/bin/awk '{print $1}')
if [ "$GOT" = "$PIN130" ]; then echo "$S: sha256 matches the pinned value"; else echo "STOP: $S sha256 is $GOT, expected $PIN130. Nothing changed."; exit 1; fi
echo "== .env.local"
if [ -f "$BK/env.local.before" ]; then /bin/cp -p "$BK/env.local.before" "$DEST/.env.local"; echo ".env.local: put back as it was before 1.3.1"; else /bin/rm -f "$DEST/.env.local"; echo ".env.local: removed (there was none before 1.3.1)"; fi
echo "== reinstall 1.3.0"
/bin/zsh -f "./$S"
echo "rollback to NuzeHub 1.3.0 done. The saved state stays in ~/.config/nuzehub/before-1.3.1."
