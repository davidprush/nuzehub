# NuzeHub 1.3.0 AirHub paste-block harness (BotMachine only, no live network).
# 1.3.0 changes the install path: the stock LaunchAgent (exec npm run dev) is switched to the built bundle (exec npm run
# serve), backed up first, and reloaded only if it was loaded; a custom LaunchAgent is left as it is; every other
# LaunchAgent file stays byte-identical; a dev-served page now STOPs unless the agent is custom. New cases: serve-switch,
# serve-already, la-custom, dev-page-stops. The 1.2.12/1.2.13 cases run again on the 1.3.0 files.
# 1.2.12 adds: no-lm-studio (block, apply script, PASTE-BLOCKS.md and every install output), no-comment-lines (the paste
# block has no line starting with #), page-check cases (TanStack Start dev entry, vite dev client, built page, empty page)
# with the 1.2.11 apply logic run on the same HTML to show it STOPs there, and a full run on the dev-served page.
# 1.2.11 adds: build-restart (npm ci + npm run build in the NuzeHub folder, kickstart -k of net.secondbrain.nuzehub only,
# health poll, served page is the new build), no-agent, health-timeout, page-not-built, npm-ci-fails.
# npm, launchctl, the health command and curl are local stubs; nothing is installed, started or fetched for real.
# Cases: hygiene (zero ! in the wrapper and the apply script, PIN = script sha, zsh -f), cd ~,
# swap-used (info only, proceeds), sha-mismatch, present (from 1.2.9, TMPDIR ending in //), absent (from 1.2.4),
# store-local (a kept 1.2.5 store.ts fix), one-pre-check and no doubled slash in printed paths (since 1.2.7). scp, curl and sysctl are local stand-ins.
# Usage: zsh test-blocks.zsh [folder with nuzehub-1.3.0.zip + .sha256, or omit] [log folder]
set -e -o pipefail
HERE=${0:A:h}
REPO=${NUZEHUB_REPO:-${HERE:h:h}}
REPO=${REPO:A}
V=1.3.0
ZIP=nuzehub-web-$V
SCRIPT=apply-nuzehub-1.3.0.zsh
LINE='allowedHosts: ["airhub.local", ".local"],'
FROM_ZIP=${FROM_ZIP:-/Users/Shared/GrokProjects/ops-centre/releases/nuzehub-1.2.16.zip}
MID_ZIP=${MID_ZIP:-/Users/Shared/GrokProjects/ops-centre/releases/nuzehub-1.2.5.zip}
OLD_ZIP=${OLD_ZIP:-/Users/Shared/GrokProjects/ops-centre/releases/nuzehub-1.2.4.zip}
STORE_NEW=$(/usr/bin/shasum -a 256 "$REPO/src/lib/youtube/store.ts" | /usr/bin/awk '{print $1}')
OUT=
REL=
if [ -n "${1:-}" ] && [ -f "$1/$ZIP.zip" ]; then
  REL=${1:A}
  OUT=${2:-$HERE}
else
  OUT=${1:-$HERE}
fi
OUT=${OUT:A}
/bin/mkdir -p "$OUT"
cd ~
T=$(/usr/bin/mktemp -d "$(/usr/bin/printf '%s' "${TMPDIR:-/tmp}" | /usr/bin/sed -e 's#//*#/#g' -e 's#/$##')/nuze-1214-blocks.XXXXXX")
summary=()
fp() {
  local p=$1
  if [ -d $p ]; then (cd $p && /usr/bin/find . -type f -print0 | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}')
  elif [ -f $p ]; then /usr/bin/shasum -a 256 $p | /usr/bin/awk '{print $1}'
  else echo none; fi
}
laothers() { (cd $1/Library/LaunchAgents && /usr/bin/find . -type f -not -name net.secondbrain.nuzehub.plist -not -name nuzehub.plist -print0 | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}'); }
SEED_LA=dev
count() { /usr/bin/awk -v s="$1" 'index($0, s) { n++ } END { print n+0 }' $2; }
prefix() { /usr/bin/awk -v s="$1" 'index($0, s) == 1 {n++} END {print n+0}' $2; }

# Build a 1.3.0 product zip if the official one was not passed (suite runs before the release zip).
if [ -z "${REL:-}" ]; then
  REL=$T/rel-built
  /bin/mkdir -p "$REL"
  python3 - "$REPO" "$REL" "$V" <<'PY'
import hashlib, shutil, sys, zipfile
from pathlib import Path
repo, outdir, ver = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
stage = outdir / "_stage"
root = stage / f"nuzehub-{ver}"
if stage.exists():
    shutil.rmtree(stage)
shutil.copytree(repo, root, ignore=shutil.ignore_patterns("node_modules", ".git", "tests", "qa", "evidence", ".DS_Store"), dirs_exist_ok=False)
inst = root / "data" / "instance.json"
if inst.exists():
    inst.unlink()
files = sorted(p for p in root.rglob("*") if p.is_file() and p.name != "MANIFEST.sha256")
def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()
manifest = "".join(f"{sha(p)}  {p.relative_to(root).as_posix()}\n" for p in files)
(root / "MANIFEST.sha256").write_text(manifest)
zip_path = outdir / f"nuzehub-{ver}.zip"
with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as z:
    for p in files:
        z.write(p, f"nuzehub-{ver}/{p.relative_to(root).as_posix()}")
    z.writestr(f"nuzehub-{ver}/MANIFEST.sha256", manifest)
(outdir / f"nuzehub-{ver}.zip.sha256").write_text(f"{sha(zip_path)}  nuzehub-{ver}.zip\n")
print(sha(zip_path), zip_path.name, len(files) + 1)
PY
fi

# Official pin in the paste wrapper must match the official fetched script.
OFF_PIN=$(/usr/bin/awk -F= '/^PIN=/ {print $2; exit}' "$HERE/AirHub.zsh")
OFF_SHA=$(/usr/bin/shasum -a 256 "$HERE/$SCRIPT" | /usr/bin/awk '{print $1}')
SIDE=$(/usr/bin/awk '{print $1; exit}' "$HERE/$SCRIPT.sha256")
if [ "$OFF_PIN" = "$OFF_SHA" ] && [ "$SIDE" = "$OFF_SHA" ]; then
  summary+=("PASS  hygiene: wrapper PIN and $SCRIPT.sha256 match $SCRIPT")
else
  summary+=("FAIL  hygiene: PIN=$OFF_PIN sidecar=$SIDE file=$OFF_SHA")
fi

# 1. hygiene
bangs=$(/usr/bin/python3 -c 'import pathlib,sys; t="".join(pathlib.Path(a).read_text() for a in sys.argv[1:]); sys.exit(0 if t.count(chr(33))==0 else 1)' "$HERE/AirHub.zsh" "$HERE/$SCRIPT"; echo $?)
if [ "$bangs" = 0 ]; then summary+=("PASS  no-!: AirHub.zsh (the paste wrapper) and $SCRIPT contain zero ! characters"); else summary+=("FAIL  no-!: AirHub.zsh or $SCRIPT contains a ! character"); fi
zf=$(count '/bin/zsh -f "./$SCRIPT"' $HERE/AirHub.zsh); zany=$(/usr/bin/awk '/zsh/ && /SCRIPT"/ {n++} END {print n+0}' $HERE/AirHub.zsh)
if [ "$zf" = 1 ] && [ "$zany" = 1 ]; then summary+=("PASS  hygiene: the wrapper runs the script once, with /bin/zsh -f"); else summary+=("FAIL  hygiene: zsh -f runs $zf, zsh runs $zany"); fi
sw=$(/usr/bin/awk '/swap/ && /STOP|exit/ {n++} END {print n+0}' $HERE/AirHub.zsh); si=$(count 'swap (info only, never a stop)' $HERE/AirHub.zsh)
if [ "$sw" = 0 ] && [ "$si" = 1 ]; then summary+=("PASS  hygiene: swap is reported only (no STOP or exit on swap)"); else summary+=("FAIL  hygiene: swap stop lines $sw, info lines $si"); fi
files=($HERE/AirHub.zsh $HERE/$SCRIPT $HERE/PASTE-BLOCKS.md)
VOLW='/Volumes/W''ork'; DESK='Desk''top'
hits=$(/usr/bin/grep -n -e "$VOLW" -e "$DESK" $files || true)
if [ -z "$hits" ]; then summary+=("PASS  hygiene: no block nor PASTE-BLOCKS.md mentions the work volume or a desktop folder"); else summary+=("FAIL  hygiene: $hits"); fi
ips=$(/usr/bin/grep -nE '\b(10\.[0-9]+|192\.168|169\.254|172\.(1[6-9]|2[0-9]|3[01]))\.[0-9]+\.[0-9]+' $files || true)
if [ -z "$ips" ]; then summary+=("PASS  hygiene: no private address (scp source is botmachine.local)"); else summary+=("FAIL  hygiene ips: $ips"); fi
h1=$(/usr/bin/awk '$0=="H=david@botmachine" {print NR; exit}' $HERE/AirHub.zsh)
h2=$(/usr/bin/grep -n -F 'H=$H.local' $HERE/AirHub.zsh | /usr/bin/head -1 | /usr/bin/awk -F: '{print $1}')
hs=$(/usr/bin/grep -n -F 'SRC=$H:/Users/Shared/GrokProjects/ops-centre/releases' $HERE/AirHub.zsh | /usr/bin/head -1 | /usr/bin/awk -F: '{print $1}')
oneline=$(/usr/bin/grep -c -F 'SRC=david@botmachine.local:' $HERE/AirHub.zsh || true)
if [ "$h1" -ge 1 ] && [ "$h2" = $((h1 + 1)) ] && [ "$hs" = $((h1 + 2)) ] && [ "${oneline:-0}" = 0 ]; then
  summary+=('PASS  hygiene: host is set in two lines (H=david@botmachine then H=$H.local)')
else
  summary+=("FAIL  hygiene: two-line host form missing (H1=$h1 H2=$h2 SRC=$hs oneline=${oneline:-0})")
fi
bad=$(/usr/bin/grep -nE 'grep -q|(^|[^/])\bssh |(^|[^/])\bscp ' $HERE/AirHub.zsh || true)
if [ -z "$bad" ]; then summary+=("PASS  hygiene: no grep -q; scp only as /usr/bin/scp"); else summary+=("FAIL  hygiene: $bad"); fi

# 2. cd ~ first, pre-check before staging, closes with )
first=$(/usr/bin/awk '/^\( set -e -o pipefail/ {getline; print; exit}' $HERE/AirHub.zsh)
pre=$(/usr/bin/awk '/pre-check"/ {p=NR} /^STAGE=/ {s=NR} END {print (p && s && p < s) ? "yes" : "no"}' $HERE/AirHub.zsh)
last=$(/usr/bin/tail -1 $HERE/AirHub.zsh)
if [ "$first" = "cd ~" ] && [ $pre = yes ] && [ "$last" = ")" ]; then
  summary+=("PASS  AirHub: ( set -e -o pipefail, cd ~ first, pre-check before staging")
else
  summary+=("FAIL  AirHub: first '$first' pre $pre last '$last'")
fi

mkdir -p $T/fake $T/rel
# fake scp copies by basename from $T/rel
cat > $T/fake/scp <<EOS
#!/bin/zsh
set -e
args=(); for a in "\$@"; do [ "\$a" = "-q" ] || args+=("\$a"); done
dest=\${args[-1]}
for s in "\${args[@]:0:-1}"; do /bin/cp "$T/rel/\${s##*/}" "\$dest"; done
EOS
chmod 755 $T/fake/scp
cat > $T/fake/curl <<'EOS'
#!/bin/zsh
url=""; wfmt=no
for a in "$@"; do case "$a" in http*) url=$a ;; -w) wfmt=yes ;; esac; done
case "$url" in *:11434/*) if [ "${OLLAMA_UP:-0}" = 1 ]; then printf '{"version":"0.0.0"}'; exit 0; fi; exit 7 ;; esac
if [ $wfmt = yes ]; then printf '200'; exit 0; fi
case "$url" in
  */) case "${PAGE_MODE:-built}" in
       empty) printf '<html><body></body></html>' ;;
       tanstack) printf '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>NuzeHub</title><script type="module" src="/@id/virtual:tanstack-start-dev-client-entry"></script></head><body><div id="root"></div></body></html>' ;;
       vite) printf '<html><head><script type="module" src="/@vite/client"></script></head><body><div id="root"></div></body></html>' ;;
       *) printf '<html><head><script type="module" src="/assets/index-HARNESS.js"></script></head><body><div id="root">NuzeHub</div></body></html>' ;;
     esac; exit 0 ;;
esac
exit 7
EOS
chmod 755 $T/fake/curl
cat > $T/fake/npm <<EOS
#!/bin/zsh
print -r -- "\$PWD :: \$*" >> $T/npm.log
if [ "\$1" = ci ]; then [ "\${NPM_FAIL:-}" = ci ] && { echo 'npm ERR synthetic ci failure'; exit 1; }; /bin/mkdir -p node_modules; : > node_modules/.harness-ci; exit 0; fi
if [ "\$1" = run ] && [ "\$2" = build ]; then /bin/mkdir -p .vercel/output/static/assets; print -r -- 'export {}; const k = "data-ytt-last-run"; const d = "data-day-more";' > .vercel/output/static/assets/index-HARNESS.js; exit 0; fi
exit 0
EOS
chmod 755 $T/fake/npm
cat > $T/fake/launchctl <<EOS
#!/bin/zsh
print -r -- "\$*" >> $T/launchctl.log
if [ "\$1" = print ]; then
  lab=\${2##*/}
  for l in \${=LA_LOADED:-net.secondbrain.nuzehub}; do [ "\$l" = "\$lab" ] && exit 0; done
  exit 113
fi
exit 0
EOS
chmod 755 $T/fake/launchctl
cat > $T/fake/nuzehub-health <<'EOS'
#!/bin/zsh
if [ "${HEALTH_DOWN:-0}" = 1 ]; then print -r -- '{"schema":"ops-health/1","status":"down","checks":[{"id":"web","status":"down","detail":"not answering"}]}'; else print -r -- '{"schema":"ops-health/1","status":"warn","checks":[{"id":"web","status":"ok","detail":"answering on loopback"},{"id":"ollama","status":"warn"}]}'; fi
EOS
chmod 755 $T/fake/nuzehub-health
print -r -- '#!/bin/zsh
if [ "$1" = "-n" ] && [ "$2" = "vm.swapusage" ]; then echo "total = 1024.00M  used = 0.00M  free = 1024.00M"; exit 0; fi
exec /usr/sbin/sysctl "$@"' > $T/fake/sysctl-zero
chmod 755 $T/fake/sysctl-zero
print -r -- '#!/bin/zsh
if [ "$1" = "-n" ] && [ "$2" = "vm.swapusage" ]; then echo "total = 1024.00M  used = 16.00M  free = 1008.00M"; exit 0; fi
exec /usr/sbin/sysctl "$@"' > $T/fake/sysctl-used
chmod 755 $T/fake/sysctl-used

# Patched apply + wrapper used at runtime (scp/curl/sysctl rewritten; PIN retargeted).
/usr/bin/sed -e "s|/usr/bin/scp|$T/fake/scp|g" -e "s|/usr/bin/curl|$T/fake/curl|g" -e "s|/bin/launchctl|$T/fake/launchctl|g" -e "s|^HEALTHCMD=.*|HEALTHCMD=$T/fake/nuzehub-health|" -e "s|^HEALTH_WAIT=.*|HEALTH_WAIT=${HEALTH_WAIT_TEST:-4}|" -e "s|/opt/homebrew/bin/npm /usr/local/bin/npm|$T/fake/npm|" $HERE/$SCRIPT > $T/rel/$SCRIPT
PIN_RT=$(/usr/bin/shasum -a 256 $T/rel/$SCRIPT | /usr/bin/awk '{print $1}')
printf '%s  %s\n' "$PIN_RT" "$SCRIPT" > $T/rel/$SCRIPT.sha256
/bin/cp $REL/$ZIP.zip $T/rel/$ZIP.zip
/bin/cp $REL/$ZIP.zip.sha256 $T/rel/$ZIP.zip.sha256
# Keep official apply + sidecar in $T/rel-official for the sha-mismatch case? sha-mismatch uses a bad PIN on a good-enough wrapper.

patch_wrapper() {  # $1 = sysctl fake, $2 = pin to embed, $3 = outfile
  /usr/bin/sed -e "s|/usr/bin/scp|$T/fake/scp|g" -e "s|/usr/bin/curl|$T/fake/curl|g" -e "s|/usr/sbin/sysctl|$1|g" -e "s|^PIN=.*|PIN=$2|" $HERE/AirHub.zsh > $3
}

seed() {  # $1=HOME  $2=present|absent  $3=zip to seed from
  local h=$1 d=$1/Sites/nuzehub-v1 kind=$2 zip=$3
  mkdir -p $d $h/Library/LaunchAgents $h/.config/nuzehub
  [[ -f $zip ]] || { echo "missing seed zip at $zip"; exit 1; }
  local u=$T/seed-$kind
  /bin/rm -rf $u; mkdir -p $u
  /usr/bin/unzip -q -o $zip -d $u
  /usr/bin/ditto $u/nuzehub-1.2.* $d
  mkdir -p $d/data $d/src
  print -r -- '{"key":"synthetic-host-key","desk":{"prefs":{"theme":"hud"}}}' > $d/data/instance.json
  print -r -- 'NUZEHUB_TRUSTED_IPS=none' > $d/.env.local
  local cmd="cd '$d' && exec npm run dev"
  [ "$SEED_LA" = serve ] && cmd="cd '$d' && exec npm run serve"
  [ "$SEED_LA" = custom ] && cmd="cd '$d' && exec node my-own-server.mjs"
  { print -r -- '<?xml version="1.0" encoding="UTF-8"?>'
    print -r -- '<plist version="1.0"><dict><key>Label</key><string>net.secondbrain.nuzehub</string>'
    print -r -- "<key>ProgramArguments</key><array><string>/bin/zsh</string><string>-c</string><string>${cmd//&/&amp;}</string></array>"
    print -r -- '<key>RunAtLoad</key><true/></dict></plist>'; } > $h/Library/LaunchAgents/net.secondbrain.nuzehub.plist
  print -r -- '<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>com.example.unrelated</string></dict></plist>' > $h/Library/LaunchAgents/com.example.unrelated.plist
  print -r -- '# my NuzeHub settings
NUZEHUB_HOME=~/Sites/nuzehub-v1' > $h/.config/nuzehub/ops.env
  if [ $kind = present ] || [ $kind = swap ] || [ $kind = store ]; then
    /usr/bin/python3 "$REPO/scripts/ensure-vite-allowed-hosts.py" "$d/vite.config.ts" >/dev/null
    local n=$(count "$LINE" $d/vite.config.ts)
    [ "$n" = 1 ] || { echo "seed present failed: line count $n"; exit 1; }
  else
    local n=$(count "$LINE" $d/vite.config.ts)
    [ "$n" = 0 ] || { echo "seed absent failed: line already present"; exit 1; }
  fi
}

# 3. swap-used: info only, never a stop; the update proceeds
R=$T/swap-used; H=$R/home; DEST=$H/Sites/nuzehub-v1; mkdir -p $R/tmp $H
seed $H swap $FROM_ZIP
patch_wrapper $T/fake/sysctl-used $PIN_RT $T/AirHub.swap.zsh
set +e
( cd /; env PATH=$T/fake:$PATH HOME=$H TMPDIR=$R/tmp /bin/zsh -f $T/AirHub.swap.zsh ) > $T/swap-used.log 2>&1
rc=$?
set -e
info=$(prefix "swap (info only, never a stop): total = 1024.00M  used = 16.00M" $T/swap-used.log)
stops=$(/usr/bin/awk '/STOP/ {n++} END {print n+0}' $T/swap-used.log)
ver=$($DEST/bin/nuzehub --version 2>/dev/null || true)
ok=FAIL; [ $rc -eq 0 ] && [ $info -ge 1 ] && [ $stops = 0 ] && [ "$ver" = "nuzehub $V" ] && ok=PASS
summary+=("$ok  swap-used-info  exit $rc  info $info  stops $stops  ver '$ver'")

# 4. sha-mismatch: PIN does not match the fetched script; STOP, nothing installed
R=$T/sha-bad; mkdir -p $R/tmp $R/home
patch_wrapper $T/fake/sysctl-zero 0000000000000000000000000000000000000000000000000000000000000000 $T/AirHub.sham.zsh
set +e
( cd /; env PATH=$T/fake:$PATH HOME=$R/home TMPDIR=$R/tmp /bin/zsh -f $T/AirHub.sham.zsh ) > $T/sha-mismatch.log 2>&1
rc=$?
set -e
hint=$(prefix "STOP: $SCRIPT sha256 is" $T/sha-mismatch.log)
inst=no; [ -e $R/home/Sites ] || [ -e $R/home/.config ] && inst=yes
ok=FAIL; [ $rc -ne 0 ] && [ $hint -ge 1 ] && [ $inst = no ] && ok=PASS
summary+=("$ok  sha-mismatch  exit $rc  hint $hint  installed $inst")

# 5-6. present (AirHub today: 1.2.12 with the line) and absent (old 1.2.4 stock config) update runs
patch_wrapper $T/fake/sysctl-zero $PIN_RT $T/AirHub.run.zsh
for kind in present absent; do
  R=$T/$kind; H=$R/home; DEST=$H/Sites/nuzehub-v1
  mkdir -p $R/tmp $H
  if [ $kind = present ]; then seed $H $kind $FROM_ZIP; else seed $H $kind $OLD_ZIP; fi
  d_before=$(fp $DEST/data); e_before=$(fp $DEST/.env.local); la_before=$(laothers $H)
  set +e
  TD=$R/tmp; [ $kind = present ] && TD=$R/tmp//
  ( cd /; env PATH=$T/fake:$PATH HOME=$H TMPDIR=$TD /bin/zsh -f $T/AirHub.run.zsh ) > $T/$kind.log 2>&1
  rc=$?
  set -e
  n=$(count "$LINE" $DEST/vite.config.ts)
  ver=$($DEST/bin/nuzehub --version 2>/dev/null || true)
  d_after=$(fp $DEST/data); e_after=$(fp $DEST/.env.local); la_after=$(laothers $H)
  srv=$(count 'exec npm run serve' $H/Library/LaunchAgents/net.secondbrain.nuzehub.plist); dev=$(count 'exec npm run dev' $H/Library/LaunchAgents/net.secondbrain.nuzehub.plist)
  bak=$(/usr/bin/find $R/tmp -name net.secondbrain.nuzehub.plist.before 2>/dev/null | /usr/bin/head -1)
  bakdev=0; [ -n "$bak" ] && bakdev=$(count 'exec npm run dev' $bak)
  pinok=$(prefix "$SCRIPT: sha256 matches the pinned value" $T/$kind.log)
  once=$(/usr/bin/awk '/allowedHosts line present once/ {n++} END {print n+0}' $T/$kind.log)
  st=$(fp $DEST/src/lib/youtube/store.ts); stock=$(prefix "store.ts: stock copy, updated to $V" $T/$kind.log)
  ok=FAIL
  if [ $rc -eq 0 ] && [ "$n" = 1 ] && [ "$ver" = "nuzehub $V" ] && [ "$d_before" = "$d_after" ] && [ "$e_before" = "$e_after" ] && [ "$la_before" = "$la_after" ] && [ "$srv" = 1 ] && [ "$dev" = 0 ] && [ "$bakdev" = 1 ] && [ $pinok -ge 1 ] && [ $once -ge 1 ] && [ "$st" = "$STORE_NEW" ] && [ $stock -ge 1 ]; then
    ok=PASS
  fi
  summary+=("$ok  $kind  exit $rc  line-count $n  ver '$ver'  pin $pinok  ensure $once  store-stock $stock  serve $srv  dev $dev  backup-dev $bakdev  other-agents $([ "$la_before" = "$la_after" ] && echo same || echo CHANGED)  data $d_before/$d_after")
done

# 7. store-local: a locally patched store.ts is kept, and its snapshot imports move to snapshot-core.ts
R=$T/store-local; H=$R/home; DEST=$H/Sites/nuzehub-v1; mkdir -p $R/tmp $H
seed $H store $MID_ZIP
print -r -- '// synthetic local fix (harness)' >> $DEST/src/lib/youtube/store.ts
set +e
( cd /; env PATH=$T/fake:$PATH HOME=$H TMPDIR=$R/tmp /bin/zsh -f $T/AirHub.run.zsh ) > $T/store-local.log 2>&1
rc=$?
set -e
kept=$(prefix "store.ts: kept local fix" $T/store-local.log)
moved=$(prefix "store.ts: local fix kept; its 2 snapshot import(s) now point at snapshot-core.ts" $T/store-local.log)
mark=$(count '// synthetic local fix (harness)' $DEST/src/lib/youtube/store.ts)
old=$(count 'from "./snapshot.ts"' $DEST/src/lib/youtube/store.ts); core=$(count 'from "./snapshot-core.ts"' $DEST/src/lib/youtube/store.ts)
ver=$($DEST/bin/nuzehub --version 2>/dev/null || true)
ok=FAIL; [ $rc -eq 0 ] && [ $kept -ge 1 ] && [ $moved -ge 1 ] && [ $mark = 1 ] && [ $old = 0 ] && [ $core = 2 ] && [ "$ver" = "nuzehub $V" ] && ok=PASS
summary+=("$ok  store-local  exit $rc  kept $kept  retargeted $moved  marker $mark  old-imports $old  core-imports $core")

# 8. shared fix (since 1.2.7): the pre-check heading prints exactly once per run, and no printed path has a doubled slash
for kind in present absent swap-used store-local; do
  pc=$(/usr/bin/awk '/pre-check/ {n++} END {print n+0}' $T/$kind.log)
  dbl=$(/usr/bin/awk '{ s = $0; gsub(/[a-z]+:\/\//, "", s); if (index(s, "//")) n++ } END {print n+0}' $T/$kind.log)
  wf=$(/usr/bin/awk '/^working folder: / {print substr($0, 17); exit}' $T/$kind.log)
  ok=FAIL; [ "$pc" = 1 ] && [ "$dbl" = 0 ] && [ -n "$wf" ] && ok=PASS
  summary+=("$ok  one-pre-check+no-double-slash  $kind  pre-check lines $pc  doubled-slash lines $dbl  working folder '$wf'")
done

# 9. build-restart (1.2.11): the present run built in the NuzeHub folder, restarted only NuzeHub's own agent,
#    waited for health and confirmed the served page is the new build
DEST=$T/present/home/Sites/nuzehub-v1
ci=$(/usr/bin/awk -v d="$DEST :: ci" 'index($0, d) == 1 {n++} END {print n+0}' $T/npm.log)
build=$(/usr/bin/awk -v d="$DEST :: run build" 'index($0, d) == 1 {n++} END {print n+0}' $T/npm.log)
ks=$(/usr/bin/awk '/^bootout gui\/[0-9]+\/net.secondbrain.nuzehub$/ {a++} /^bootstrap gui\/[0-9]+ .*\/net.secondbrain.nuzehub.plist$/ {b++} END {print ((a && b) ? b : 0)}' $T/launchctl.log)
other=$(/usr/bin/awk '/^kickstart/ && $0 !~ /\/(net.secondbrain.nuzehub|nuzehub)$/ {n++} END {print n+0}' $T/launchctl.log)
hl=$(prefix "health: web check ok" $T/present.log)
pg=$(prefix "page: the served desk is the new build (/assets/index-HARNESS.js, HTTP 200)" $T/present.log)
ord=$(/usr/bin/awk '/^npm ci: done/ {a=NR} /^npm run build: done/ {b=NR} /^restarted NuzeHub LaunchAgent/ {c=NR} /^health: web check ok/ {d=NR} /^page: / {e=NR} END {print (a && a < b && b < c && c < d && d < e) ? "yes" : "no"}' $T/present.log)
ok=FAIL; [ $ci -ge 1 ] && [ $build -ge 1 ] && [ $ks -ge 1 ] && [ $other = 0 ] && [ $hl = 1 ] && [ $pg = 1 ] && [ $ord = yes ] && ok=PASS
summary+=("$ok  build-restart  npm-ci $ci  build $build  reload-own $ks  kickstart-other $other  health $hl  page $pg  order $ord")
labels=$(/usr/bin/awk '/^[[:space:]]*\/bin\/launchctl kickstart/ {n++} END {print n+0}' $HERE/$SCRIPT)
list=$(count 'for L in net.secondbrain.nuzehub nuzehub; do' $HERE/$SCRIPT)
lcall=$(/usr/bin/awk '/^[[:space:]]*\/bin\/launchctl (bootout|bootstrap|kickstart|print)/ && !/\$L/ {n++} END {print n+0}' $HERE/$SCRIPT)
ok=FAIL; [ "$labels" = 1 ] && [ "$list" = 2 ] && [ "$lcall" = 0 ] && ok=PASS
summary+=("$ok  hygiene: one kickstart line; the switch and restart loops run over NuzeHub's own labels only (net.secondbrain.nuzehub, nuzehub); every launchctl call names \$L (loops $list, other calls $lcall)")

run_case() {  # $1 = case name, then env assignments
  local name=$1; shift
  local R=$T/$name H=$T/$name/home
  mkdir -p $R/tmp $H
  seed $H present $FROM_ZIP
  : > $T/launchctl.log
  set +e
  ( cd /; env PATH=$T/fake:$PATH "$@" HOME=$H TMPDIR=$R/tmp /bin/zsh -f $T/AirHub.run.zsh ) > $T/$name.log 2>&1
  CASE_RC=$?
  set -e
  CASE_DEST=$H/Sites/nuzehub-v1
}

# 10. no-agent: nothing to restart in update mode -> STOP with the bootstrap hint, data kept
run_case no-agent LA_LOADED=none
d0=$(fp $T/no-agent/home/Sites/nuzehub-v1/data)
hint=$(prefix "STOP: no NuzeHub LaunchAgent is loaded" $T/no-agent.log)
ks=$(/usr/bin/awk '/^kickstart/ {n++} END {print n+0}' $T/launchctl.log)
ok=FAIL; [ $CASE_RC -ne 0 ] && [ $hint = 1 ] && [ $ks = 0 ] && ok=PASS
summary+=("$ok  no-agent  exit $CASE_RC  hint $hint  kickstarts $ks")

# 11. health-timeout: the web check never turns ok -> STOP after HEALTH_WAIT
run_case health-timeout HEALTH_DOWN=1
hint=$(prefix "STOP: the web health check was not ok within 4s" $T/health-timeout.log)
undo=$(prefix "Undo (only if needed)" $T/health-timeout.log)
ok=FAIL; [ $CASE_RC -ne 0 ] && [ $hint = 1 ] && [ $undo -ge 1 ] && ok=PASS
summary+=("$ok  health-timeout  exit $CASE_RC  hint $hint  undo $undo")

# 12. page-not-built: the desk answers but its page has no built script -> STOP (NuzeHub.app would be empty)
run_case page-not-built PAGE_MODE=empty
hint=$(/usr/bin/awk '/^STOP: the page on port [0-9]+ has no built script/ {n++} END {print n+0}' $T/page-not-built.log)
ok=FAIL; [ $CASE_RC -ne 0 ] && [ $hint = 1 ] && ok=PASS
summary+=("$ok  page-not-built  exit $CASE_RC  hint $hint")

# 13. npm-ci-fails: STOP before any restart; data/ and .env untouched
R=$T/npm-ci-fails; H=$R/home; mkdir -p $R/tmp $H; seed $H present $FROM_ZIP
d_before=$(fp $H/Sites/nuzehub-v1/data); e_before=$(fp $H/Sites/nuzehub-v1/.env.local)
: > $T/launchctl.log
set +e
( cd /; env PATH=$T/fake:$PATH NPM_FAIL=ci HOME=$H TMPDIR=$R/tmp /bin/zsh -f $T/AirHub.run.zsh ) > $T/npm-ci-fails.log 2>&1
rc=$?
set -e
hint=$(prefix "STOP: npm ci failed in" $T/npm-ci-fails.log)
ks=$(/usr/bin/awk '/^kickstart/ {n++} END {print n+0}' $T/launchctl.log)
d_after=$(fp $H/Sites/nuzehub-v1/data); e_after=$(fp $H/Sites/nuzehub-v1/.env.local)
ok=FAIL; [ $rc -ne 0 ] && [ $hint = 1 ] && [ $ks = 0 ] && [ "$d_before" = "$d_after" ] && [ "$e_before" = "$e_after" ] && ok=PASS
summary+=("$ok  npm-ci-fails  exit $rc  hint $hint  kickstarts $ks  data-kept $([ "$d_before" = "$d_after" ] && echo yes || echo no)")

# 14. no-lm-studio (1.2.12): LM Studio is a silent fallback, so neither block, the apply script, PASTE-BLOCKS.md nor any
#     install output names it. The Ollama-answering and no-answer branches of the pre-check are both exercised.
run_case ollama-up OLLAMA_UP=1
olh=$(prefix "ollama: answering /api/version" $T/ollama-up.log)
onh=$(prefix "ollama: no answer on localhost:11434" $T/present.log)
lm_src=$( { /usr/bin/grep -il -e 'lm studio' -e 'lmstudio' $HERE/AirHub.zsh $HERE/$SCRIPT $HERE/PASTE-BLOCKS.md 2>/dev/null || true; } | /usr/bin/wc -l | /usr/bin/tr -d ' ')
lm_out=$( { /usr/bin/grep -il -e 'lm studio' -e 'lmstudio' $T/*.log 2>/dev/null || true; } | /usr/bin/wc -l | /usr/bin/tr -d ' ')
ok=FAIL; [ $CASE_RC -eq 0 ] && [ $olh = 1 ] && [ $onh = 1 ] && [ "$lm_src" = 0 ] && [ "$lm_out" = 0 ] && ok=PASS
summary+=("$ok  no-lm-studio  files naming it $lm_src  output logs naming it $lm_out  ollama-answering line $olh  no-answer line $onh")

# 15. no-comment-lines (1.2.12): interactive zsh rejects a # line, so the pasted block has none (also inside the fence of PASTE-BLOCKS.md)
cm=$(/usr/bin/awk '/^[[:space:]]*#/ {n++} END {print n+0}' $HERE/AirHub.zsh)
fence=$(/usr/bin/awk '/^```zsh$/ {on=1; next} /^```$/ {on=0} on && /^[[:space:]]*#/ {n++} END {print n+0}' $HERE/PASTE-BLOCKS.md)
same=$(/usr/bin/awk '/^```zsh$/ {on=1; next} /^```$/ {on=0} on' $HERE/PASTE-BLOCKS.md | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}')
wsha=$(/usr/bin/shasum -a 256 $HERE/AirHub.zsh | /usr/bin/awk '{print $1}')
firstline=$(/usr/bin/head -n 1 $HERE/AirHub.zsh)
ok=FAIL; [ "$cm" = 0 ] && [ "$fence" = 0 ] && [ "$same" = "$wsha" ] && [ "$firstline" = '( set -e -o pipefail' ] && ok=PASS
summary+=("$ok  no-comment-lines  # lines in AirHub.zsh $cm  in the md fence $fence  md fence = AirHub.zsh $([ "$same" = "$wsha" ] && echo yes || echo no)  first line '$firstline'")

# 16. page-check (1.2.12): the page step of the apply script alone, on synthetic HTML (curl is a stub). The same HTML is run
#     through the 1.2.11 apply logic, which has to STOP on the TanStack dev page (the AirHub failure) so the test fails on 1.2.11.
OLD_APPLY=$HERE/../1.2.11/apply-nuzehub-1.2.11.zsh
pagecheck() {  # $1 = apply script, $2 = PAGE_MODE, $3 = case name, [$4 = KEPT labels]; sets PC_RC, PC_OUT
  local sc=$1 mode=$2 name=$3 kept=${4:-} D=$T/pc-$3
  mkdir -p $D/dest/.vercel/output/static/assets
  : > $D/dest/.vercel/output/static/assets/index-HARNESS.js
  { print -r -- 'set -e -o pipefail'; print -r -- 'UNDO=undo-text'; print -r -- 'LABEL=AirHub'; print -r -- 'V=1.3.0'; print -r -- "DEST=$D/dest"; print -r -- "KEPT='$kept'"
    /usr/bin/awk '/^echo "== page"$/ {on=1} on' $sc | /usr/bin/sed -e "s|/usr/bin/curl|$T/fake/curl|g"; } > $D/page.zsh
  set +e
  ( cd /; env PAGE_MODE=$mode /bin/zsh -f $D/page.zsh ) > $D/out.log 2>&1
  PC_RC=$?
  set -e
  PC_OUT=$D/out.log
}
[ -f $OLD_APPLY ] || { echo "missing the 1.2.11 apply script at $OLD_APPLY"; exit 1; }
pagecheck $HERE/$SCRIPT tanstack new-tanstack; nt0=$PC_RC; nt0msg=$(/usr/bin/awk '/^STOP: the page on port [0-9]+ is still the dev server \(TanStack Start dev entry\)/ {n++} END {print n+0}' $PC_OUT)
ok=FAIL; [ $nt0 -ne 0 ] && [ "$nt0msg" = 1 ] && ok=PASS
summary+=("$ok  dev-page-stops: a TanStack dev page after the switch STOPs (exit $nt0, message $nt0msg)")
pagecheck $HERE/$SCRIPT vite new-vite-stock; nv0=$PC_RC; nv0msg=$(/usr/bin/awk '/^STOP: the page on port [0-9]+ is still the dev server \(vite dev client\)/ {n++} END {print n+0}' $PC_OUT)
ok=FAIL; [ $nv0 -ne 0 ] && [ "$nv0msg" = 1 ] && ok=PASS
summary+=("$ok  dev-page-stops: a vite dev page after the switch STOPs (exit $nv0, message $nv0msg)")
pagecheck $HERE/$SCRIPT tanstack new-tanstack-custom " net.secondbrain.nuzehub"; nt=$PC_RC; ntmsg=$(prefix "page: still served by the dev server (TanStack Start dev entry" $PC_OUT)
pagecheck $OLD_APPLY tanstack old-tanstack; ot=$PC_RC; otmsg=$(/usr/bin/awk '/^STOP: the page on port [0-9]+ has no built script/ {n++} END {print n+0}' $PC_OUT)
ok=FAIL; [ $nt -eq 0 ] && [ $ntmsg = 1 ] && [ $ot -ne 0 ] && [ $otmsg = 1 ] && ok=PASS
summary+=("$ok  page-check TanStack dev entry with a custom LaunchAgent  1.3.0 exit $nt  1.2.11 logic exit $ot (STOPs as on AirHub)")
pagecheck $HERE/$SCRIPT vite new-vite " net.secondbrain.nuzehub"; nv=$PC_RC; nvmsg=$(prefix "page: still served by the dev server (vite dev client" $PC_OUT)
pagecheck $OLD_APPLY vite old-vite; ov=$PC_RC
ok=FAIL; [ $nv -eq 0 ] && [ $nvmsg = 1 ] && [ $ov -eq 0 ] && ok=PASS
summary+=("$ok  page-check vite dev client with a custom LaunchAgent  1.3.0 exit $nv  1.2.11 exit $ov")
pagecheck $HERE/$SCRIPT built new-built; nb=$PC_RC; nbmsg=$(prefix "page: the served desk is the new build (/assets/index-HARNESS.js, HTTP 200)" $PC_OUT)
ok=FAIL; [ $nb -eq 0 ] && [ $nbmsg = 1 ] && ok=PASS
summary+=("$ok  page-check built page keeps the /assets check  exit $nb  message $nbmsg")
rm -f $T/pc-new-built/dest/.vercel/output/static/assets/index-HARNESS.js
pagecheck $HERE/$SCRIPT built new-built-missing; nm=$PC_RC
rm -f $T/pc-new-built-missing/dest/.vercel/output/static/assets/index-HARNESS.js
set +e; ( cd /; env PAGE_MODE=built /bin/zsh -f $T/pc-new-built-missing/page.zsh ) > $T/pc-new-built-missing/out2.log 2>&1; nm2=$?; set -e
nmmsg=$(/usr/bin/awk '/^STOP: the served page uses/ {n++} END {print n+0}' $T/pc-new-built-missing/out2.log)
pagecheck $HERE/$SCRIPT empty new-empty; ne=$PC_RC; nemsg=$(/usr/bin/awk '/^STOP: the page on port [0-9]+ has no built script/ {n++} END {print n+0}' $PC_OUT)
ok=FAIL; [ $nm2 -ne 0 ] && [ "$nmmsg" = 1 ] && [ $ne -ne 0 ] && [ $nemsg = 1 ] && ok=PASS
summary+=("$ok  page-check STOPs on a built page whose script is not in the build (exit $nm2) and on an empty page (exit $ne)")

# 17. full run where the page is still dev-served after the switch: STOP with the log hint and the Undo line
run_case page-tanstack-dev PAGE_MODE=tanstack
pd=$(/usr/bin/awk '/^STOP: the page on port [0-9]+ is still the dev server/ {n++} END {print n+0}' $T/page-tanstack-dev.log)
undo=$(/usr/bin/awk '/Undo/ && /to go back to the dev server too/ {n++} END {print n+0}' $T/page-tanstack-dev.log)
ok=FAIL; [ $CASE_RC -ne 0 ] && [ $pd = 1 ] && [ $undo -ge 1 ] && ok=PASS
summary+=("$ok  page-tanstack-dev (stock agent switched, page still dev)  exit $CASE_RC  stop $pd  undo-with-restore $undo")

# 18. serve-switch details: plutil-valid new plist, backup next to the apply script, only NuzeHub's plist changed
R=$T/present; H=$R/home
lint=$(/usr/bin/plutil -lint -s $H/Library/LaunchAgents/net.secondbrain.nuzehub.plist >/dev/null 2>&1 && echo ok || echo bad)
sw=$(prefix "LaunchAgent net.secondbrain.nuzehub: npm run dev -> npm run serve" $T/present.log)
ok=FAIL; [ $lint = ok ] && [ $sw = 1 ] && ok=PASS
summary+=("$ok  serve-switch  plutil $lint  switch line $sw")

# 19. serve-already: a LaunchAgent that already runs npm run serve is not touched and is restarted with kickstart -k
SEED_LA=serve
run_case serve-already
SEED_LA=dev
la=$(count 'exec npm run serve' $T/serve-already/home/Library/LaunchAgents/net.secondbrain.nuzehub.plist)
al=$(prefix "LaunchAgent net.secondbrain.nuzehub: already serves the built bundle" $T/serve-already.log)
ks=$(/usr/bin/awk '/^kickstart -k gui\/[0-9]+\/net.secondbrain.nuzehub$/ {n++} END {print n+0}' $T/launchctl.log)
bo=$(/usr/bin/awk '/^bootout/ {n++} END {print n+0}' $T/launchctl.log)
bak=$(/usr/bin/find $T/serve-already/tmp -name '*.plist.before' | /usr/bin/wc -l | /usr/bin/tr -d ' ')
ok=FAIL; [ $CASE_RC -eq 0 ] && [ $la = 1 ] && [ $al = 1 ] && [ $ks = 1 ] && [ $bo = 0 ] && [ "$bak" = 0 ] && ok=PASS
summary+=("$ok  serve-already  exit $CASE_RC  line $al  kickstart $ks  bootout $bo  backups $bak")

# 20. la-custom: a LaunchAgent with its own command is left byte-identical; a dev page is then accepted with a note
SEED_LA=custom
R=$T/la-custom; H=$R/home; mkdir -p $R/tmp $H; seed $H present $FROM_ZIP
SEED_LA=dev
before=$(fp $H/Library/LaunchAgents)
: > $T/launchctl.log
set +e
( cd /; env PATH=$T/fake:$PATH PAGE_MODE=tanstack HOME=$H TMPDIR=$R/tmp /bin/zsh -f $T/AirHub.run.zsh ) > $T/la-custom.log 2>&1
rc=$?
set -e
after=$(fp $H/Library/LaunchAgents)
left=$(prefix "LaunchAgent net.secondbrain.nuzehub: its command is not the stock npm run dev, so it was left as it is" $T/la-custom.log)
note=$(prefix "page: still served by the dev server (TanStack Start dev entry) because the LaunchAgent net.secondbrain.nuzehub has a custom command" $T/la-custom.log)
ok=FAIL; [ $rc -eq 0 ] && [ "$before" = "$after" ] && [ $left = 1 ] && [ $note = 1 ] && ok=PASS
summary+=("$ok  la-custom  exit $rc  plists $([ "$before" = "$after" ] && echo unchanged || echo CHANGED)  left $left  note $note")

print -r -- "-- NuzeHub 1.3.0 paste-block harness --" | tee $OUT/test-blocks-summary.txt
fail=0
for s in "${summary[@]}"; do
  print -r -- "$s" | tee -a $OUT/test-blocks-summary.txt
  [[ $s == FAIL* ]] && fail=$((fail+1))
done
pass=0
for s in "${summary[@]}"; do [[ $s == PASS* ]] && pass=$((pass+1)); done
print -r -- "RESULT  $pass passed, $fail failed, ${#summary} checks" | tee -a $OUT/test-blocks-summary.txt
/bin/cp -f $T/*.log $OUT/ 2>/dev/null || true
[ $fail -eq 0 ] || { echo "see $T and $OUT"; exit 1; }
echo "logs: $T"
exit 0
