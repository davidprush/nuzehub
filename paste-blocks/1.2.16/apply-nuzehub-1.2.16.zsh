# NuzeHub 1.2.16 AirHub apply script. Fetched by paste-blocks/1.2.16/AirHub.zsh and run with /bin/zsh -f, not pasted.
# 1.2.16 fixes the Transcripts page crash (Second Brain's last_run is an object, 1.2.15 drew it as text): the desk is updated,
# rebuilt, restarted, and the new build is checked for the fix before the script says it is ready. No saved state on this Mac
# needs clearing: the desk's saved page lives in the browser and now opens (Back to Ops and Open Ops are the ways out if a page ever fails).
# Updates the desk, runs npm ci and npm run build in the NuzeHub folder, then (new in 1.2.15, built for 1.2.14) switches NuzeHub's own
# LaunchAgent from the TanStack dev server (npm run dev) to the BUILT bundle (npm run serve: vite preview on
# 0.0.0.0:8080 with the same allowedHosts), which is what makes NuzeHub.app smooth. Only the plists of the labels
# net.secondbrain.nuzehub and nuzehub are touched, only when their command is exactly the stock "exec npm run dev",
# and the old plist is saved next to this script first (the Undo line restores it). A LaunchAgent with any other
# command is left as it is and named. The agent is then reloaded (launchctl bootout + bootstrap) or restarted
# (launchctl kickstart -k), the web health check is awaited and the served page must be the new build
# (/assets/*.js that exist in it). data and .env files stay put; every other LaunchAgent file stays byte-identical.
# After copy, ensures allowedHosts: ["airhub.local", ".local"], is present once in vite.config.ts (kept from 1.2.5).
# Contains zero exclamation marks, like the wrapper.
set -e -o pipefail
HOSTID=airhub
LABEL=AirHub
V=1.2.16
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
LAS() { if [ -d "$HOME/Library/LaunchAgents" ]; then ( cd "$HOME/Library/LaunchAgents" && /usr/bin/find . -type f -not -name 'net.secondbrain.nuzehub.plist' -not -name 'nuzehub.plist' -print0 | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 2>/dev/null | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}' ); else echo none; fi; }
DATA_BEFORE=$(FP "$DEST/data"); ENV_BEFORE=$(ENVS); LA_BEFORE=$(FP "$HOME/Library/LaunchAgents"); LAS_BEFORE=$(LAS)
[ -f "$CFG" ] && /bin/cp -p "$CFG" "$HERE/ops.env.before"
# store.ts keep rule (from 1.2.4): a stock copy (1.2.4/1.2.5, or 1.2.6 to 1.2.15 which are identical, or 1.2.16) is replaced; a local fix is kept.
STORE_REL="src/lib/youtube/store.ts"
KEEP_STORE=0
if [ $MODE = update ] && [ -f "$DEST/$STORE_REL" ]; then
  INSTALLED_SHA=$(/usr/bin/shasum -a 256 "$DEST/$STORE_REL" | /usr/bin/awk '{print $1}')
  case "$INSTALLED_SHA" in
    6351dc627e32cb0fa4da34af1a1310657376ac93f8f49b694c54fe0d725566e8|fefc611b68bcd61b53e3ee551b81162c0c6c7e9e6ff231e9c0b43bca4a41bb5a|36b9564227dc6e2dd37c076c031c470141f37c6b42c2d351d901ba332045004d) echo "store.ts: stock copy, updated to $V" ;;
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
  echo "installed NuzeHub $V (files match MANIFEST.sha256)"
fi
/bin/mkdir -p "$HOME/.config/nuzehub"
if [ -f "$CFG" ]; then
  HAS=$(/usr/bin/awk '/^NUZEHUB_OPS_HOST=/ {n++} END {print n+0}' "$CFG")
  if [ "$HAS" -gt 0 ]; then
    echo "config: NUZEHUB_OPS_HOST already set (config unchanged)"
  else
    printf '\n# Ops Centre host id (added by the NuzeHub 1.2.16 paste block)\nNUZEHUB_OPS_HOST=%s\n' "$HOSTID" >> "$CFG"
    echo "config: added NUZEHUB_OPS_HOST=$HOSTID (every other line kept)"
  fi
  N=$(/usr/bin/wc -c < "$HERE/ops.env.before" | /usr/bin/tr -d ' ')
  /usr/bin/head -c "$N" "$CFG" | /usr/bin/cmp -s - "$HERE/ops.env.before" || { echo "STOP: the config changed unexpectedly"; exit 1; }
else
  printf '# NuzeHub Ops Centre settings (written by the NuzeHub 1.2.16 paste block)\nNUZEHUB_OPS_HOST=%s\n' "$HOSTID" > "$CFG"
  echo "config: wrote $CFG with NUZEHUB_OPS_HOST=$HOSTID"
fi
LB="$HOME/.local/bin/nuzehub"
if [ -e "$LB" ] || [ -L "$LB" ]; then echo "nuzehub command: $LB (kept)"; else /bin/mkdir -p "$HOME/.local/bin"; /bin/ln -s "$DEST/bin/nuzehub" "$LB"; echo "nuzehub command: linked $LB"; fi
if [ $MODE = update ]; then
  [ "$(FP "$DEST/data")" = "$DATA_BEFORE" ] || { echo "STOP: data/ changed during the install"; exit 1; }
  [ "$(ENVS)" = "$ENV_BEFORE" ] || { echo "STOP: a .env file changed during the install"; exit 1; }
fi
[ "$(FP "$HOME/Library/LaunchAgents")" = "$LA_BEFORE" ] || { echo "STOP: LaunchAgents changed during the install"; exit 1; }
echo "kept: data/, .env files and LaunchAgents unchanged"
echo "== check"
VER=$("$DEST/bin/nuzehub" --version) || { echo "STOP: nuzehub did not run (it needs Node 22 or newer on this Mac)"; exit 1; }
echo "$VER"
[ "$VER" = "nuzehub $V" ] || { echo "STOP: expected nuzehub $V"; exit 1; }
if [ $MODE = update ]; then UNDO="Undo (only if needed): cd \"$DEST\" && /usr/bin/tar -xzf \"$HERE/previous-nuzehub-src.tar.gz\" && npm ci && npm run build, then restart NuzeHub"; else UNDO="Undo (only if needed): remove $DEST (it was a fresh install)"; fi
echo "== build"
NPM=""
for c in "$(command -v npm 2>/dev/null || true)" /opt/homebrew/bin/npm /usr/local/bin/npm; do
  if [ -n "$c" ] && [ -x "$c" ]; then NPM=$c; break; fi
done
[ -n "$NPM" ] || { echo "STOP: npm not found (install Node 22 or newer). The $V files are in place; run npm ci and npm run build in $DEST, then restart NuzeHub."; exit 1; }
PATH="$(/usr/bin/dirname "$NPM"):$PATH"; export PATH
if ( cd "$DEST" && "$NPM" ci --no-audit --no-fund ) > "$HERE/npm-ci.log" 2>&1; then
  echo "npm ci: done (log: $HERE/npm-ci.log)"
else
  /usr/bin/tail -n 15 "$HERE/npm-ci.log"
  echo "STOP: npm ci failed in $DEST (log: $HERE/npm-ci.log). data/, .env files and LaunchAgents are unchanged; NuzeHub was not restarted."
  echo "$UNDO"
  exit 1
fi
if ( cd "$DEST" && "$NPM" run build ) > "$HERE/npm-build.log" 2>&1; then
  echo "npm run build: done (log: $HERE/npm-build.log)"
else
  /usr/bin/tail -n 15 "$HERE/npm-build.log"
  echo "STOP: npm run build failed in $DEST (log: $HERE/npm-build.log). NuzeHub was not restarted."
  echo "$UNDO"
  exit 1
fi
BUILT="$DEST/.vercel/output/static/assets"
NJS=$( { /bin/ls "$BUILT" 2>/dev/null || true; } | /usr/bin/awk '/[.]js$/ {n++} END {print n+0}')
[ "$NJS" -gt 0 ] || { echo "STOP: the build left no page scripts in $BUILT. NuzeHub was not restarted."; exit 1; }
echo "built page: $NJS scripts in .vercel/output/static/assets"
NFIX=$( { /usr/bin/grep -l "data-ytt-last-run" "$BUILT"/*.js 2>/dev/null || true; } | /usr/bin/awk 'END {print NR+0}')
[ "$NFIX" -gt 0 ] || { echo "STOP: the new build does not contain the 1.2.16 Transcripts fix. NuzeHub was not restarted."; echo "$UNDO"; exit 1; }
echo "fix check: the Transcripts run summary is in the new build ($NFIX script)"
if [ $MODE = update ]; then
  [ "$(FP "$DEST/data")" = "$DATA_BEFORE" ] || { echo "STOP: data/ changed during the build"; exit 1; }
  [ "$(ENVS)" = "$ENV_BEFORE" ] || { echo "STOP: a .env file changed during the build"; exit 1; }
fi
[ "$(FP "$HOME/Library/LaunchAgents")" = "$LA_BEFORE" ] || { echo "STOP: LaunchAgents changed during the build"; exit 1; }
echo "== serve the built bundle"
UIDN=$(/usr/bin/id -u)
LADIR="$HOME/Library/LaunchAgents"
SWITCHED=""
KEPT=""
for L in net.secondbrain.nuzehub nuzehub; do
  P="$LADIR/$L.plist"
  [ -f "$P" ] || continue
  NDEV=$(/usr/bin/awk 'index($0, "exec npm run dev") {n++} END {print n+0}' "$P")
  NSRV=$(/usr/bin/awk 'index($0, "exec npm run serve") {n++} END {print n+0}' "$P")
  if [ "$NSRV" -gt 0 ] && [ "$NDEV" = 0 ]; then
    echo "LaunchAgent $L: already serves the built bundle (npm run serve)"
  elif [ "$NDEV" = 1 ] && [ "$NSRV" = 0 ]; then
    /bin/cp -p "$P" "$HERE/$L.plist.before"
    /usr/bin/sed -e 's#exec npm run dev#exec npm run serve#' "$HERE/$L.plist.before" > "$HERE/$L.plist.new"
    /usr/bin/plutil -lint -s "$HERE/$L.plist.new" || { echo "STOP: the new $L plist did not pass plutil -lint; the LaunchAgent was not changed"; echo "$UNDO"; exit 1; }
    /bin/cp "$HERE/$L.plist.new" "$P"
    SWITCHED="$SWITCHED $L"
    echo "LaunchAgent $L: npm run dev -> npm run serve (the previous plist is saved as $HERE/$L.plist.before)"
  else
    KEPT="$KEPT $L"
    echo "LaunchAgent $L: its command is not the stock npm run dev, so it was left as it is"
  fi
done
[ "$(LAS)" = "$LAS_BEFORE" ] || { echo "STOP: a LaunchAgent other than NuzeHub's changed during the install"; exit 1; }
if [ -n "$SWITCHED" ]; then
  RESTORE=""
  for L in $SWITCHED; do RESTORE="$RESTORE /bin/cp -p \"$HERE/$L.plist.before\" \"$LADIR/$L.plist\" && /bin/launchctl bootout gui/$UIDN/$L; /bin/launchctl bootstrap gui/$UIDN \"$LADIR/$L.plist\";"; done
  UNDO="$UNDO; to go back to the dev server too:$RESTORE"
fi
echo "kept: every other LaunchAgent file is unchanged"
echo "== restart"
FOUND=""
for L in net.secondbrain.nuzehub nuzehub; do
  case " $SWITCHED " in
    *" $L "*)
      if /bin/launchctl print "gui/$UIDN/$L" >/dev/null 2>&1; then
        /bin/launchctl bootout "gui/$UIDN/$L" 2>/dev/null || true
        /bin/sleep 1
        /bin/launchctl bootstrap "gui/$UIDN" "$LADIR/$L.plist"
        echo "restarted NuzeHub LaunchAgent $L (reloaded with launchctl bootout + bootstrap, now npm run serve)"
        FOUND="$FOUND $L"
      else
        echo "LaunchAgent $L: switched on disk; it was not loaded, so it was not started"
      fi
      continue ;;
  esac
  if /bin/launchctl print "gui/$UIDN/$L" >/dev/null 2>&1; then
    /bin/launchctl kickstart -k "gui/$UIDN/$L"
    echo "restarted NuzeHub LaunchAgent $L (launchctl kickstart -k)"
    FOUND="$FOUND $L"
  fi
done
if [ -z "$FOUND" ]; then
  if [ $MODE = fresh ]; then
    echo "no NuzeHub LaunchAgent is loaded (fresh install): start the desk as INSTALL.md shows (npm run serve); nothing else was started"
    echo "$UNDO"
    echo "NuzeHub $V is installed and built on $LABEL."
    exit 0
  fi
  echo "STOP: no NuzeHub LaunchAgent is loaded (looked for net.secondbrain.nuzehub and nuzehub). The build is done; start it with: launchctl bootstrap gui/$UIDN ~/Library/LaunchAgents/net.secondbrain.nuzehub.plist"
  exit 1
fi
echo "== health"
HEALTHCMD="$DEST/bin/nuzehub"
HEALTH_WAIT=120
WAITED=0
WEB=no
while [ $WAITED -lt $HEALTH_WAIT ]; do
  HJ=$("$HEALTHCMD" health --json 2>/dev/null || true)
  case "$HJ" in *'"id":"web","status":"ok"'*) WEB=yes; break ;; esac
  /bin/sleep 2
  WAITED=$((WAITED + 2))
done
if [ $WEB = yes ]; then
  echo "health: web check ok after ${WAITED}s"
else
  echo "STOP: the web health check was not ok within ${HEALTH_WAIT}s after the restart. Check: nuzehub health --json"
  echo "$UNDO"
  exit 1
fi
echo "== page"
PORT=${NUZEHUB_OPS_PORT:-8080}
BASE="http://127.0.0.1:$PORT"
PAGE=$(/usr/bin/curl -s -m 15 "$BASE/" || true)
DEVKIND=""
case "$PAGE" in
  *'/@id/virtual:tanstack-start-dev-client-entry'*) DEVKIND="TanStack Start dev entry" ;;
  *'/@vite/client'*) DEVKIND="vite dev client" ;;
esac
ASSET=$( { /usr/bin/printf '%s' "$PAGE" | /usr/bin/grep -o '/assets/[A-Za-z0-9._-]*[.]js' || true; } | /usr/bin/head -n 1)
if [ -n "$DEVKIND" ] && [ -n "${KEPT:-}" ]; then
  echo "page: still served by the dev server ($DEVKIND) because the LaunchAgent${KEPT:-} has a custom command; change it to npm run serve for the smooth built desk"
elif [ -n "$DEVKIND" ]; then
  echo "STOP: the page on port $PORT is still the dev server ($DEVKIND), not the built bundle. Check: tail -n 30 ~/Library/Logs/nuzehub.log"
  echo "$UNDO"
  exit 1
elif [ -n "$ASSET" ]; then
  CODE=$(/usr/bin/curl -s -o /dev/null -w '%{http_code}' -m 15 "$BASE$ASSET" || true)
  [ "$CODE" = 200 ] || { echo "STOP: the page script $ASSET answered HTTP ${CODE:-none}"; exit 1; }
  [ -f "$DEST/.vercel/output/static$ASSET" ] || { echo "STOP: the served page uses $ASSET, which is not in the new build (an old server may still be running on port $PORT)"; exit 1; }
  echo "page: the served desk is the new build ($ASSET, HTTP 200)"
else
  echo "STOP: the page on port $PORT has no built script (/assets/*.js) and no dev entry, so NuzeHub.app would show an empty window"
  exit 1
fi
echo "$UNDO"
echo "NuzeHub $V (Transcripts run records fixed, one failing page can no longer take the desk down) is ready on $LABEL. Ops Centre reads: nuzehub health --json"
echo "In the browser: reload the page once (Cmd+R). No saved state needs clearing."
