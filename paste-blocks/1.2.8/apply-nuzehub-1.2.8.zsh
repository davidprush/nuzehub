# NuzeHub 1.2.8 AirHub apply script. Fetched by paste-blocks/1.2.8/AirHub.zsh and run with /bin/zsh -f, not pasted.
# Updates the desk; data, .env and LaunchAgents stay put. After copy, ensures
# allowedHosts: ["airhub.local", ".local"], is present once in vite.config.ts (kept from 1.2.5).
# Contains zero exclamation marks, like the wrapper.
set -e -o pipefail
HOSTID=airhub
LABEL=AirHub
V=1.2.8
ZIP=nuzehub-$V
NAME=nuzehub-$V
SRC=david@botmachine.local:/Users/Shared/GrokProjects/ops-centre/releases
HERE=$(cd "$(dirname "$0")" && pwd)
# 1.2.7: never show a doubled slash in a printed path (a TMPDIR ending in / used to print T//).
HERE=$(/usr/bin/printf '%s' "$HERE" | /usr/bin/sed -e 's#//*#/#g')
cd "$HERE"
not_available() {
  echo "STOP: $ZIP.zip (or its .sha256) is not available from $SRC."
  echo "Hint: check that BotMachine is awake and reachable, and that ops-centre/releases/$ZIP.zip exists there. Nothing was installed."
  exit 1
}
echo "== copy and check"
if /usr/bin/scp -q "$SRC/$ZIP.zip" "$SRC/$ZIP.zip.sha256" .; then :; else not_available; fi
if [ -s "$ZIP.zip" ] && [ -s "$ZIP.zip.sha256" ]; then :; else not_available; fi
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
DEST=$(/usr/bin/printf '%s' "$DEST" | /usr/bin/sed -e 's#//*#/#g' -e 's#\(.\)/$#\1#')
PKGNAME=none
[ -f "$DEST/package.json" ] && PKGNAME=$(/usr/bin/awk -F'"' '/^  "name":/ {print $4; exit}' "$DEST/package.json")
if [ -e "$DEST" ] && [ -n "$(/bin/ls -A "$DEST" 2>/dev/null)" ]; then
  case "$PKGNAME" in
    nuzehub) ;;
    *) echo "STOP: $DEST exists but is not NuzeHub (no package.json named nuzehub). Nothing was installed."; exit 1 ;;
  esac
fi
MODE=fresh; [ "$PKGNAME" = nuzehub ] && MODE=update
echo "NuzeHub folder: $DEST ($MODE)"
FP() { if [ -e "$1" ]; then ( cd "$1" && { /usr/bin/find . -type f -print0 2>/dev/null || true; } | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 2>/dev/null | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}' ); else echo none; fi; }
ENVS() { if [ -d "$DEST" ]; then ( cd "$DEST" && /usr/bin/find . -maxdepth 1 -type f -name '.env*' -print0 | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}' ); else echo none; fi; }
DATA_BEFORE=$(FP "$DEST/data"); ENV_BEFORE=$(ENVS); LA_BEFORE=$(FP "$HOME/Library/LaunchAgents")
[ -f "$CFG" ] && /bin/cp -p "$CFG" "$HERE/ops.env.before"
# store.ts keep rule (from 1.2.4): a stock copy (1.2.4/1.2.5, or 1.2.6/1.2.7/1.2.8 which are identical) is replaced; a local fix is kept.
STORE_REL="src/lib/youtube/store.ts"
KEEP_STORE=0
if [ $MODE = update ] && [ -f "$DEST/$STORE_REL" ]; then
  INSTALLED_SHA=$(/usr/bin/shasum -a 256 "$DEST/$STORE_REL" | /usr/bin/awk '{print $1}')
  case "$INSTALLED_SHA" in
    6351dc627e32cb0fa4da34af1a1310657376ac93f8f49b694c54fe0d725566e8|fefc611b68bcd61b53e3ee551b81162c0c6c7e9e6ff231e9c0b43bca4a41bb5a) echo "store.ts: stock copy, updated to $V" ;;
    *) KEEP_STORE=1; echo "store.ts: kept local fix" ;;
  esac
fi
ENSURE="$HERE/$NAME/scripts/ensure-vite-allowed-hosts.py"
[ -f "$ENSURE" ] || { echo "STOP: $ENSURE is missing from the zip. Nothing was installed."; exit 1; }
echo "== install"
if [ $MODE = update ]; then
  ( cd "$DEST" && /usr/bin/tar -czf "$HERE/previous-nuzehub-src.tar.gz" --exclude='./data' --exclude='./node_modules' --exclude='./.git' --exclude='./.env' --exclude='./.env.*' . )
  echo "saved the previous tree (no data/, no node_modules, no .env): $HERE/previous-nuzehub-src.tar.gz"
  ( cd "$HERE/$NAME" && /usr/bin/find . -type f -not -path './data/*' -not -path './node_modules/*' -not -name '.env' -not -name '.env.*' -print0 | while IFS= read -r -d '' f; do
      [ "$KEEP_STORE" = 1 ] && [ "${f#./}" = "$STORE_REL" ] && continue
      /bin/mkdir -p "$DEST/$(/usr/bin/dirname "$f")"
      /bin/cp "$HERE/$NAME/$f" "$DEST/$f"
    done )
  if [ "$KEEP_STORE" = 1 ]; then
    # 1.2.6 keeps node:fs out of the browser: the client-safe snapshot helpers moved to snapshot-core.ts.
    # A kept store.ts that only takes types/emptySnapshot from ./snapshot.ts is pointed at snapshot-core.ts.
    LOADERS=$(/usr/bin/awk '/loadNotesFromVault|loadFixtureSnapshot/ {n++} END {print n+0}' "$DEST/$STORE_REL")
    OLDIMP=$(/usr/bin/awk 'index($0, "from \"./snapshot.ts\"") {n++} END {print n+0}' "$DEST/$STORE_REL")
    if [ "$LOADERS" = 0 ] && [ "$OLDIMP" -gt 0 ]; then
      /usr/bin/sed -i '' -e 's#from "\./snapshot\.ts"#from "./snapshot-core.ts"#' "$DEST/$STORE_REL"
      echo "store.ts: local fix kept; its $OLDIMP snapshot import(s) now point at snapshot-core.ts (keeps node:fs out of the browser)"
    else
      echo "store.ts: local fix kept as is (snapshot imports: $OLDIMP, fs loaders: $LOADERS)"
    fi
  fi
  /usr/bin/python3 "$DEST/scripts/ensure-vite-allowed-hosts.py" "$DEST/vite.config.ts"
  AHN=$(/usr/bin/awk -v s='allowedHosts: ["airhub.local", ".local"],' 'index($0, s) { n++ } END { print n+0 }' "$DEST/vite.config.ts")
  [ "$AHN" = 1 ] || { echo "STOP: allowedHosts line count is $AHN (want 1)"; exit 1; }
  ( cd "$DEST" && /usr/bin/awk -v keep="$KEEP_STORE" 'length($2) > 0 && ($2 ~ /^(data\/|node_modules\/)/) == 0 && ($2 ~ /(^|\/)\.env($|\.)/) == 0 && (keep == 0 || ($2 == "src/lib/youtube/store.ts") == 0)' "$HERE/$NAME/MANIFEST.sha256" | /usr/bin/shasum -a 256 -c --quiet - )
  echo "updated the desk and ops files to $V (they match MANIFEST.sha256); data/, .env files and node_modules were left in place"
else
  /bin/mkdir -p "$DEST"
  /usr/bin/ditto "$HERE/$NAME" "$DEST"
  /usr/bin/python3 "$DEST/scripts/ensure-vite-allowed-hosts.py" "$DEST/vite.config.ts"
  AHN=$(/usr/bin/awk -v s='allowedHosts: ["airhub.local", ".local"],' 'index($0, s) { n++ } END { print n+0 }' "$DEST/vite.config.ts")
  [ "$AHN" = 1 ] || { echo "STOP: allowedHosts line count is $AHN (want 1)"; exit 1; }
  ( cd "$DEST" && /usr/bin/shasum -a 256 -c --quiet MANIFEST.sha256 )
  echo "installed NuzeHub $V (files match MANIFEST.sha256). Next, only when you want the desk here: cd \"$DEST\" && npm ci, then see INSTALL.md"
fi
/bin/mkdir -p "$HOME/.config/nuzehub"
if [ -f "$CFG" ]; then
  HAS=$(/usr/bin/awk '/^NUZEHUB_OPS_HOST=/ {n++} END {print n+0}' "$CFG")
  if [ "$HAS" -gt 0 ]; then
    echo "config: NUZEHUB_OPS_HOST already set (config unchanged)"
  else
    printf '\n# Ops Centre host id (added by the NuzeHub 1.2.8 paste block)\nNUZEHUB_OPS_HOST=%s\n' "$HOSTID" >> "$CFG"
    echo "config: added NUZEHUB_OPS_HOST=$HOSTID (every other line kept)"
  fi
  N=$(/usr/bin/wc -c < "$HERE/ops.env.before" | /usr/bin/tr -d ' ')
  /usr/bin/head -c "$N" "$CFG" | /usr/bin/cmp -s - "$HERE/ops.env.before" || { echo "STOP: the config changed unexpectedly"; exit 1; }
else
  printf '# NuzeHub Ops Centre settings (written by the NuzeHub 1.2.8 paste block)\nNUZEHUB_OPS_HOST=%s\n' "$HOSTID" > "$CFG"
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
if [ $MODE = update ]; then echo "Undo (only if needed): cd \"$DEST\" && /usr/bin/tar -xzf \"$HERE/previous-nuzehub-src.tar.gz\""; else echo "Undo (only if needed): remove $DEST (it was a fresh install)"; fi
echo "NuzeHub $V (CFG fields fully visible, Settings modal with Appearance first, whole hazards line, Day dock tasks) is ready on $LABEL."
echo "Next: cd \"$DEST\" && npm ci && npm run build, then restart NuzeHub so the new page loads. Ops Centre reads: nuzehub health --json"
