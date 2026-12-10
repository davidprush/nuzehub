# NuzeHub 1.3.3 -> 1.3.2 rollback for AirHub. Fetched by the rollback paste block and run with /bin/zsh -f, not pasted.
# Reinstalls the released NuzeHub web 1.3.2 from its zip (sha256 pinned below) with the same install steps and data/ guard as the install,
# then puts back .env.local from ~/.config/nuzehub/before-1.3.3 byte for byte (when the 1.3.3 install saved one). Zero exclamation marks.
set -e -o pipefail
HOSTID=airhub
LABEL=AirHub
V=1.3.2
PINZIP=c59314b9a1b2bcd0721451623ef8abf1a1d7c769cb41d2cd84eebe0a869ebd5d
BK="$HOME/.config/nuzehub/before-1.3.3"
PHRASE="APPROVE NUZEHUB 1.3.3 UNDO"
ZIP=nuzehub-web-$V
NAME=nuzehub-web-$V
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
echo "swap (info only, never a stop): $( { /usr/sbin/sysctl -n vm.swapusage 2>/dev/null || echo unknown; } )"
if /usr/bin/scp -q "$SRC/$ZIP.zip" "$SRC/$ZIP.zip.sha256" .; then :; else not_available; fi
if [ -s "$ZIP.zip" ] && [ -s "$ZIP.zip.sha256" ]; then :; else not_available; fi
/usr/bin/shasum -a 256 -c "$ZIP.zip.sha256"
GOTZ=$(/usr/bin/shasum -a 256 "$ZIP.zip" | /usr/bin/awk '{print $1}')
if [ "$GOTZ" = "$PINZIP" ]; then echo "$ZIP.zip: sha256 matches the pinned released 1.3.2"; else echo "STOP: $ZIP.zip sha256 is $GOTZ, expected the released 1.3.2 ($PINZIP). Nothing was changed."; exit 1; fi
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
ENVS() { if [ -d "$DEST" ]; then ( cd "$DEST" && /usr/bin/find . -maxdepth 1 -type f -name '.env*' -not -name '.env.local' -print0 | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}' ); else echo none; fi; }
LAS() { if [ -d "$HOME/Library/LaunchAgents" ]; then ( cd "$HOME/Library/LaunchAgents" && /usr/bin/find . -type f -not -name 'net.secondbrain.nuzehub.plist' -not -name 'nuzehub.plist' -print0 | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 2>/dev/null | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}' ); else echo none; fi; }
DATA_GUARD="$HERE/data-guard-1.3.3-undo"
/bin/rm -rf "$DATA_GUARD"; /bin/mkdir -p "$DATA_GUARD/before"
/usr/bin/python3 - "$DEST" "$DATA_GUARD" <<'PYEOF'
import os, sys, time
dest, g = sys.argv[1], sys.argv[2]
t0 = time.time_ns()
data = os.path.join(dest, "data")
n = 0
if os.path.isdir(data):
    for dp, dn, fn in os.walk(data):
        for f in fn:
            p = os.path.join(dp, f)
            if os.path.islink(p) or (not os.path.isfile(p)):
                continue
            st = os.stat(p)
            try:
                with open(p, "rb") as fh:
                    b = fh.read()
            except OSError:
                continue
            rel = os.path.relpath(p, dest)
            q = os.path.join(g, "before", rel)
            os.makedirs(os.path.dirname(q), exist_ok=True)
            with open(q, "wb") as fh:
                fh.write(b)
            os.utime(q, ns=(st.st_atime_ns, st.st_mtime_ns))
            n += 1
with open(os.path.join(g, "t0"), "w") as fh:
    fh.write(str(t0) + "\n")
print("data/ guard (r2): recorded %d data/ file(s) before the install" % n)
PYEOF
ENV_BEFORE=$(ENVS); LA_BEFORE=$(FP "$HOME/Library/LaunchAgents"); LAS_BEFORE=$(LAS)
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

echo "== pre-check (read-only)"
echo "this Mac: $LABEL"
ENVL="$DEST/.env.local"
if [ -f "$BK/env.local.before" ]; then ENVPLAN="put back the saved .env.local byte for byte"; else ENVPLAN="leave .env.local as it is (the 1.3.3 install saved no copy, so it changed nothing there)"; fi
echo "== plan"
echo "  reinstall the released NuzeHub $V over the installed desk in $DEST (data/, .env files other than .env.local, and other LaunchAgents unchanged)"
echo "  back: the accepted 1.3.2 desk (the 1.3.3 trusted-devices code goes away); nothing else in the look or the functions changes"
echo "  .env.local: $ENVPLAN"
echo "  not touched: data/, the other .env files, the other LaunchAgents"
echo "  then: npm ci, npm run build, restart the NuzeHub LaunchAgent, health and page checks"
echo "To go ahead, type exactly:  $PHRASE"
if [ -n "${NUZEHUB_TYPED:-}" ]; then typed=$NUZEHUB_TYPED; elif read -r typed; then :; else typed=""; fi
if [ "$typed" = "$PHRASE" ]; then :; else echo "STOP: the phrase did not match. Nothing was installed."; exit 1; fi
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
  for f in src/components/hud/globe-still.ts src/components/hud/globe-tags.ts src/lib/desk/color-matrix.ts src/lib/desk/color-matrix.test.ts src/lib/desk/globe-fps.ts src/lib/desk/globe-fps.test.ts public/globe/earth-day-4k.jpg public/globe/earth-night-4k.jpg; do
    if [ -f "$DEST/$f" ]; then /bin/rm -f "$DEST/$f"; echo "removed (not shipped since 1.3.0; kept in the saved tree): $f"; fi
  done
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
    printf '\n# Ops Centre host id (added by the NuzeHub 1.3.3 rollback block)\nNUZEHUB_OPS_HOST=%s\n' "$HOSTID" >> "$CFG"
    echo "config: added NUZEHUB_OPS_HOST=$HOSTID (every other line kept)"
  fi
  N=$(/usr/bin/wc -c < "$HERE/ops.env.before" | /usr/bin/tr -d ' ')
  /usr/bin/head -c "$N" "$CFG" | /usr/bin/cmp -s - "$HERE/ops.env.before" || { echo "STOP: the config changed unexpectedly"; exit 1; }
else
  printf '# NuzeHub Ops Centre settings (written by the NuzeHub 1.3.3 rollback block)\nNUZEHUB_OPS_HOST=%s\n' "$HOSTID" > "$CFG"
  echo "config: wrote $CFG with NUZEHUB_OPS_HOST=$HOSTID"
fi
LB="$HOME/.local/bin/nuzehub"
if [ -e "$LB" ] || [ -L "$LB" ]; then echo "nuzehub command: $LB (kept)"; else /bin/mkdir -p "$HOME/.local/bin"; /bin/ln -s "$DEST/bin/nuzehub" "$LB"; echo "nuzehub command: linked $LB"; fi
if [ $MODE = update ]; then
/usr/bin/python3 - "$DEST" "$HERE/$NAME" "$DATA_GUARD" "install" <<'PYEOF'
import filecmp, os, shutil, sys, time
dest, src, g, phase = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
t0 = int(open(os.path.join(g, "t0")).read().strip())
B = os.path.join(g, "before")
now = time.time_ns()
def live_tmp(rel):
    base = os.path.basename(rel)
    return base.startswith("instance.json.") and base.endswith(".tmp")
def live_runtime(rel):
    # Files the running NuzeHub server writes under data/ (data/README): instance.json (atomic tmp + rename),
    # blobs/ and youtube-searches.json. Everything else in data/ is not written by the desk.
    return rel.startswith("data/blobs/") or rel in ("data/instance.json", "data/youtube-searches.json", "data/instance.pre-vault.json")
def shipped(rel):
    return os.path.isfile(os.path.join(src, rel))
def walk_files(root):
    out = set()
    if os.path.isdir(root):
        for dp, dn, fn in os.walk(root):
            for f in fn:
                p = os.path.join(dp, f)
                if os.path.isfile(p) and (not os.path.islink(p)):
                    out.add(os.path.relpath(p, root))
    return out
before = walk_files(B)
current = set("data/" + r for r in walk_files(os.path.join(dest, "data")))
flag = []
live = 0
for rel in sorted(before):
    b = os.path.join(B, rel)
    c = os.path.join(dest, rel)
    if rel not in current:
        if live_tmp(rel):
            continue
        bm = os.stat(b).st_mtime_ns
        dd = os.path.dirname(c)
        dc = os.stat(dd).st_ctime_ns if os.path.isdir(dd) else now
        if live_runtime(rel):
            live += 1
        else:
            flag.append("removed: " + rel)
        continue
    if filecmp.cmp(b, c, shallow=False):
        continue
    cs = os.stat(c)
    if cs.st_mtime_ns < t0:
        flag.append("content changed, mtime before the install start: " + rel)
    elif shipped(rel):
        flag.append("shipped file content changed: " + rel)
    else:
        live += 1
for rel in sorted(current - before):
    if live_tmp(rel):
        live += 1
        continue
    c = os.path.join(dest, rel)
    cs = os.stat(c)
    if shipped(rel):
        s = os.stat(os.path.join(src, rel))
        if s.st_mtime_ns == cs.st_mtime_ns and filecmp.cmp(os.path.join(src, rel), c, shallow=False):
            flag.append("added from the released 1.3.2 zip: " + rel)
        else:
            live += 1
    elif live_runtime(rel):
        live += 1
    else:
        flag.append("added: " + rel)
if flag:
    print("STOP: data/ changed during the %s (an installer write into data/ was detected):" % phase)
    for x in flag:
        print("  " + x)
    sys.exit(1)
shutil.rmtree(os.path.join(g, "before"))
os.makedirs(B)
for rel in sorted(current):
    c = os.path.join(dest, rel)
    st = os.stat(c)
    q = os.path.join(B, rel)
    os.makedirs(os.path.dirname(q), exist_ok=True)
    shutil.copyfile(c, q)
    os.utime(q, ns=(st.st_atime_ns, st.st_mtime_ns))
with open(os.path.join(g, "t0"), "w") as fh:
    fh.write(str(now) + "\n")
print("data/ guard (r2): no installer write into data/ during the %s; %d data/ file(s) changed by the running desk since the last check (allowed)" % (phase, live))
PYEOF
  [ "$(ENVS)" = "$ENV_BEFORE" ] || { echo "STOP: a .env file changed during the install"; exit 1; }
fi
[ "$(FP "$HOME/Library/LaunchAgents")" = "$LA_BEFORE" ] || { echo "STOP: LaunchAgents changed during the install"; exit 1; }
echo "kept: data/, .env files and LaunchAgents unchanged (.env.local is put back in the step below)"
echo "== check"
VER=$("$DEST/bin/nuzehub" --version) || { echo "STOP: nuzehub did not run (it needs Node 22 or newer on this Mac)"; exit 1; }
echo "$VER"
[ "$VER" = "nuzehub $V" ] || { echo "STOP: expected nuzehub $V"; exit 1; }
if [ $MODE = update ]; then UNDO="To go forward again, run the NuzeHub 1.3.3 install block"; else UNDO="Undo (only if needed): remove $DEST (it was a fresh install)"; fi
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
NDAY=$( { /usr/bin/grep -l "data-day-more" "$BUILT"/*.js 2>/dev/null || true; } | /usr/bin/awk 'END {print NR+0}')
[ "$NDAY" -gt 0 ] || { echo "STOP: the new build does not contain the slim Day row. NuzeHub was not restarted."; echo "$UNDO"; exit 1; }
NSTILL=$( { /usr/bin/grep -l "globe-still" "$BUILT"/*.css "$BUILT"/*.js 2>/dev/null || true; } | /usr/bin/awk 'END {print NR+0}')
[ "$NSTILL" = 0 ] || { echo "STOP: the new build still carries the 1.2.14 still-globe panels. NuzeHub was not restarted."; echo "$UNDO"; exit 1; }
NMAX=$( { /usr/bin/grep -l "data-hud-max" "$BUILT"/*.js 2>/dev/null || true; } | /usr/bin/awk 'END {print NR+0}')
[ "$NMAX" -gt 0 ] || { echo "STOP: the new build does not contain the 1.3.2 maximise button. NuzeHub was not restarted."; echo "$UNDO"; exit 1; }
echo "build check: Transcripts fix, slim Day row and maximise button present, 1.2.14 still-globe panels absent"
if [ $MODE = update ]; then
/usr/bin/python3 - "$DEST" "$HERE/$NAME" "$DATA_GUARD" "build" <<'PYEOF'
import filecmp, os, shutil, sys, time
dest, src, g, phase = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
t0 = int(open(os.path.join(g, "t0")).read().strip())
B = os.path.join(g, "before")
now = time.time_ns()
def live_tmp(rel):
    base = os.path.basename(rel)
    return base.startswith("instance.json.") and base.endswith(".tmp")
def live_runtime(rel):
    # Files the running NuzeHub server writes under data/ (data/README): instance.json (atomic tmp + rename),
    # blobs/ and youtube-searches.json. Everything else in data/ is not written by the desk.
    return rel.startswith("data/blobs/") or rel in ("data/instance.json", "data/youtube-searches.json", "data/instance.pre-vault.json")
def shipped(rel):
    return os.path.isfile(os.path.join(src, rel))
def walk_files(root):
    out = set()
    if os.path.isdir(root):
        for dp, dn, fn in os.walk(root):
            for f in fn:
                p = os.path.join(dp, f)
                if os.path.isfile(p) and (not os.path.islink(p)):
                    out.add(os.path.relpath(p, root))
    return out
before = walk_files(B)
current = set("data/" + r for r in walk_files(os.path.join(dest, "data")))
flag = []
live = 0
for rel in sorted(before):
    b = os.path.join(B, rel)
    c = os.path.join(dest, rel)
    if rel not in current:
        if live_tmp(rel):
            continue
        bm = os.stat(b).st_mtime_ns
        dd = os.path.dirname(c)
        dc = os.stat(dd).st_ctime_ns if os.path.isdir(dd) else now
        if live_runtime(rel):
            live += 1
        else:
            flag.append("removed: " + rel)
        continue
    if filecmp.cmp(b, c, shallow=False):
        continue
    cs = os.stat(c)
    if cs.st_mtime_ns < t0:
        flag.append("content changed, mtime before the install start: " + rel)
    elif shipped(rel):
        flag.append("shipped file content changed: " + rel)
    else:
        live += 1
for rel in sorted(current - before):
    if live_tmp(rel):
        live += 1
        continue
    c = os.path.join(dest, rel)
    cs = os.stat(c)
    if shipped(rel):
        s = os.stat(os.path.join(src, rel))
        if s.st_mtime_ns == cs.st_mtime_ns and filecmp.cmp(os.path.join(src, rel), c, shallow=False):
            flag.append("added from the released 1.3.2 zip: " + rel)
        else:
            live += 1
    elif live_runtime(rel):
        live += 1
    else:
        flag.append("added: " + rel)
if flag:
    print("STOP: data/ changed during the %s (an installer write into data/ was detected):" % phase)
    for x in flag:
        print("  " + x)
    sys.exit(1)
shutil.rmtree(os.path.join(g, "before"))
os.makedirs(B)
for rel in sorted(current):
    c = os.path.join(dest, rel)
    st = os.stat(c)
    q = os.path.join(B, rel)
    os.makedirs(os.path.dirname(q), exist_ok=True)
    shutil.copyfile(c, q)
    os.utime(q, ns=(st.st_atime_ns, st.st_mtime_ns))
with open(os.path.join(g, "t0"), "w") as fh:
    fh.write(str(now) + "\n")
print("data/ guard (r2): no installer write into data/ during the %s; %d data/ file(s) changed by the running desk since the last check (allowed)" % (phase, live))
PYEOF
  [ "$(ENVS)" = "$ENV_BEFORE" ] || { echo "STOP: a .env file changed during the build"; exit 1; }
fi
[ "$(FP "$HOME/Library/LaunchAgents")" = "$LA_BEFORE" ] || { echo "STOP: LaunchAgents changed during the build"; exit 1; }
echo "== .env.local"
if [ -f "$BK/env.local.before" ]; then
  /bin/cp -p "$BK/env.local.before" "$DEST/.env.local.restore-tmp"
  /bin/mv -f "$DEST/.env.local.restore-tmp" "$ENVL"
  /usr/bin/cmp -s "$BK/env.local.before" "$ENVL" || { echo "STOP: .env.local does not match the saved copy after the restore. The saved copy stays in ~/.config/nuzehub/before-1.3.3. NuzeHub was not restarted."; exit 1; }
  /bin/mv "$BK" "$BK.used-$(/bin/date +%s)"
  echo ".env.local: put back byte for byte from the copy saved before 1.3.3 (that copy is kept as ~/.config/nuzehub/before-1.3.3.used-...)"
else
  echo ".env.local: left as it is (no copy was saved by a 1.3.3 install)"
fi
CHK=""
NODEB=""
for c in "$(command -v node 2>/dev/null || true)" /opt/homebrew/bin/node /usr/local/bin/node; do if [ -n "$c" ] && [ -x "$c" ]; then NODEB=$c; break; fi; done
if [ -n "$NODEB" ]; then
  CHK=$(cd "$DEST" && "$NODEB" --experimental-strip-types --no-warnings -e 'import("./src/lib/host/trusted.ts").then((m) => { const l = m.loadTrustList(process.cwd(), {}); console.log(l.rules.length + " " + l.invalid.length + " " + l.source); })' 2>/dev/null || true)
fi
set -- ${=CHK}
if [ -n "$CHK" ]; then echo ".env.local: NuzeHub's own loader reads $1 trusted entries ($2 invalid)"; fi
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
  echo "STOP: the page on port $PORT has no built script (/assets/*.js) and no dev entry, so the browser would show an empty page"
  exit 1
fi
echo "$UNDO"
echo "NuzeHub web $V (the accepted 1.3.2 desk, reinstalled from the released zip) is ready on $LABEL. Ops Centre reads: nuzehub health --json"
echo "In the browser: reload the page once (Cmd+R). No saved state needs clearing."
