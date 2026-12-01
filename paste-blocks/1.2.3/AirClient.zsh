# ---- AirClient: NuzeHub 1.2.3 Transcripts settings-row wrap (updates the desk; data, .env and LaunchAgents stay put) ----
( set -e -o pipefail
cd ~
HOSTID=airclient
LABEL=AirClient
V=1.2.3
ZIP=nuzehub-$V
NAME=nuzehub-$V
SRC=david@botmachine.local:/Users/Shared/GrokProjects/ops-centre/releases
echo "== NuzeHub $V · $LABEL · pre-check"
TB=$( { /sbin/ifconfig bridge0 2>/dev/null || true; } | /usr/bin/awk '/status:/ {print $2}')
if [ "$TB" = "active" ]; then echo "docked: yes (Thunderbolt Bridge up)"; else echo "docked: no (Thunderbolt Bridge ${TB:-absent})"; fi
OV=$(/usr/bin/curl -s -m 2 http://localhost:11434/api/version 2>/dev/null || true)
if [ -n "$OV" ]; then echo "ollama: answering /api/version $OV (Ollama first; LM Studio only as a fallback)"; else echo "ollama: no answer on localhost:11434 (NuzeHub falls back to LM Studio only if it answers)"; fi
echo "swap: $(/usr/sbin/sysctl -n vm.swapusage)"
STAGE="${TMPDIR:-/tmp}"; STAGE="${STAGE%/}/$NAME"; /bin/mkdir -p "$STAGE"
echo "working folder: $STAGE"
echo "== copy and check"
cd "$STAGE"
if ! /usr/bin/scp -q "$SRC/$ZIP.zip" "$SRC/$ZIP.zip.sha256" . || [ ! -s "$ZIP.zip" ] || [ ! -s "$ZIP.zip.sha256" ]; then
  echo "STOP: $ZIP.zip (or its .sha256) is not available from $SRC."
  echo "Hint: check that BotMachine is awake and reachable, and that ops-centre/releases/$ZIP.zip exists there. Nothing was installed."
  exit 1
fi
/usr/bin/shasum -a 256 -c "$ZIP.zip.sha256"
/bin/rm -rf "$NAME"
/usr/bin/unzip -q -o "$ZIP.zip"
( cd "$NAME" && /usr/bin/shasum -a 256 -c --quiet MANIFEST.sha256 )
echo "MANIFEST.sha256: every file in the zip checks out"
echo "== where NuzeHub lives"
CFG="$HOME/.config/nuzehub/ops.env"
DEST=""
if [ -f "$CFG" ]; then
  DEST=$(/usr/bin/awk -F= '/^NUZEHUB_HOME=/ {v = substr($0, 14)} END {print v}' "$CFG")
  DEST=${DEST#\"}; DEST=${DEST%\"}; DEST=${DEST/#\~/$HOME}
fi
[ -n "$DEST" ] || DEST="$HOME/Sites/nuzehub-v1"
PKGNAME=none
[ -f "$DEST/package.json" ] && PKGNAME=$(/usr/bin/awk -F'"' '/^  "name":/ {print $4; exit}' "$DEST/package.json")
if [ -e "$DEST" ] && [ "$PKGNAME" != nuzehub ] && [ -n "$(/bin/ls -A "$DEST" 2>/dev/null)" ]; then
  echo "STOP: $DEST exists but is not NuzeHub (no package.json named nuzehub). Nothing was installed."
  exit 1
fi
MODE=fresh; [ "$PKGNAME" = nuzehub ] && MODE=update
echo "NuzeHub folder: $DEST ($MODE)"
FP() { if [ -e "$1" ]; then ( cd "$1" && { /usr/bin/find . -type f -print0 2>/dev/null || true; } | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 2>/dev/null | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}' ); else echo none; fi; }
ENVS() { if [ -d "$DEST" ]; then ( cd "$DEST" && /usr/bin/find . -maxdepth 1 -type f -name '.env*' -print0 | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}' ); else echo none; fi; }
DATA_BEFORE=$(FP "$DEST/data"); ENV_BEFORE=$(ENVS); LA_BEFORE=$(FP "$HOME/Library/LaunchAgents")
[ -f "$CFG" ] && /bin/cp -p "$CFG" "$STAGE/ops.env.before"
echo "== install"
if [ $MODE = update ]; then
  ( cd "$DEST" && /usr/bin/tar -czf "$STAGE/previous-nuzehub-1.2.3-src.tar.gz" --exclude='./data' --exclude='./node_modules' --exclude='./.git' --exclude='./.env' --exclude='./.env.*' . )
  echo "saved the previous tree (no data/, no node_modules, no .env): $STAGE/previous-nuzehub-1.2.3-src.tar.gz"
  ( cd "$STAGE/$NAME" && /usr/bin/find . -type f ! -path './data/*' ! -path './node_modules/*' ! -name '.env' ! -name '.env.*' -print0 | while IFS= read -r -d '' f; do
      /bin/mkdir -p "$DEST/$(/usr/bin/dirname "$f")"
      /bin/cp "$STAGE/$NAME/$f" "$DEST/$f"
    done )
  ( cd "$DEST" && /usr/bin/awk '!!$2 && $2 !~ /^(data\/|node_modules\/)/ && $2 !~ /(^|\/)\.env($|\.)/' "$STAGE/$NAME/MANIFEST.sha256" | /usr/bin/shasum -a 256 -c --quiet - )
  echo "updated the desk and ops files to $V (they match MANIFEST.sha256); data/, .env files and node_modules were left in place"
else
  /bin/mkdir -p "$DEST"
  /usr/bin/ditto "$STAGE/$NAME" "$DEST"
  ( cd "$DEST" && /usr/bin/shasum -a 256 -c --quiet MANIFEST.sha256 )
  echo "installed NuzeHub $V (files match MANIFEST.sha256). Next, only when you want the desk here: cd \"$DEST\" && npm ci, then see INSTALL.md"
fi
/bin/mkdir -p "$HOME/.config/nuzehub"
if [ -f "$CFG" ]; then
  HAS=$(/usr/bin/awk '/^NUZEHUB_OPS_HOST=/ {n++} END {print n+0}' "$CFG")
  if [ "$HAS" -gt 0 ]; then
    echo "config: NUZEHUB_OPS_HOST already set (config unchanged)"
  else
    printf '\n# Ops Centre host id (added by the NuzeHub 1.2.3 paste block)\nNUZEHUB_OPS_HOST=%s\n' "$HOSTID" >> "$CFG"
    echo "config: added NUZEHUB_OPS_HOST=$HOSTID (every other line kept)"
  fi
  N=$(/usr/bin/wc -c < "$STAGE/ops.env.before" | /usr/bin/tr -d ' ')
  /usr/bin/head -c "$N" "$CFG" | /usr/bin/cmp -s - "$STAGE/ops.env.before" || { echo "STOP: the config changed unexpectedly"; exit 1; }
else
  printf '# NuzeHub Ops Centre settings (written by the NuzeHub 1.2.3 paste block)\nNUZEHUB_OPS_HOST=%s\n' "$HOSTID" > "$CFG"
  echo "config: wrote $CFG with NUZEHUB_OPS_HOST=$HOSTID"
fi
LB="$HOME/.local/bin/nuzehub"
if [ -e "$LB" ] || [ -L "$LB" ]; then echo "nuzehub command: $LB (kept)"; else /bin/mkdir -p "$HOME/.local/bin"; /bin/ln -s "$DEST/bin/nuzehub" "$LB"; echo "nuzehub command: linked $LB"; fi
if [ $MODE = update ]; then
  [ "$(FP "$DEST/data")" = "$DATA_BEFORE" ] || { echo "STOP: data/ changed during the install"; exit 1; }
  [ "$(ENVS)" = "$ENV_BEFORE" ] || { echo "STOP: a .env file changed during the install"; exit 1; }
fi
[ "$(FP "$HOME/Library/LaunchAgents")" = "$LA_BEFORE" ] || { echo "STOP: LaunchAgents changed during the install"; exit 1; }
echo "kept: data/, .env files and LaunchAgents unchanged (NuzeHub was not restarted)"
echo "== check"
VER=$("$DEST/bin/nuzehub" --version) || { echo "STOP: nuzehub did not run (it needs Node 22 or newer on this Mac)"; exit 1; }
echo "$VER"
[ "$VER" = "nuzehub $V" ] || { echo "STOP: expected nuzehub $V"; exit 1; }
HL=$("$DEST/bin/nuzehub" health || true)
echo "health: ${HL:-no answer (check NUZEHUB_OPS_HOST in $CFG)}"
if [ $MODE = update ]; then echo "Undo (only if needed): cd \"$DEST\" && /usr/bin/tar -xzf \"$STAGE/previous-nuzehub-1.2.3-src.tar.gz\""; else echo "Undo (only if needed): remove $DEST (it was a fresh install)"; fi
echo "NuzeHub $V (Transcripts settings-row wrap) is ready on $LABEL. After npm ci (or a rebuild), restart NuzeHub when you want the new page to load. Ops Centre reads: nuzehub health --json"
)
