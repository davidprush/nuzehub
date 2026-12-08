# NuzeHub 1.2.10 AirHub paste-block harness (BotMachine only, no live network).
# Cases: hygiene (zero ! in the wrapper and the apply script, PIN = script sha, zsh -f), cd ~,
# swap-used (info only, proceeds), sha-mismatch, present (from 1.2.9, TMPDIR ending in //), absent (from 1.2.4),
# store-local (a kept 1.2.5 store.ts fix), one-pre-check and no doubled slash in printed paths (since 1.2.7). scp, curl and sysctl are local stand-ins.
# Usage: zsh test-blocks.zsh [folder with nuzehub-1.2.10.zip + .sha256, or omit] [log folder]
set -e -o pipefail
HERE=${0:A:h}
REPO=${NUZEHUB_REPO:-${HERE:h:h}}
REPO=${REPO:A}
V=1.2.10
ZIP=nuzehub-$V
SCRIPT=apply-nuzehub-1.2.10.zsh
LINE='allowedHosts: ["airhub.local", ".local"],'
FROM_ZIP=${FROM_ZIP:-/Users/Shared/GrokProjects/ops-centre/releases/nuzehub-1.2.9.zip}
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
T=$(/usr/bin/mktemp -d "$(/usr/bin/printf '%s' "${TMPDIR:-/tmp}" | /usr/bin/sed -e 's#//*#/#g' -e 's#/$##')/nuze-1210-blocks.XXXXXX")
summary=()
fp() {
  local p=$1
  if [ -d $p ]; then (cd $p && /usr/bin/find . -type f -print0 | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}')
  elif [ -f $p ]; then /usr/bin/shasum -a 256 $p | /usr/bin/awk '{print $1}'
  else echo none; fi
}
count() { /usr/bin/awk -v s="$1" 'index($0, s) { n++ } END { print n+0 }' $2; }
prefix() { /usr/bin/awk -v s="$1" 'index($0, s) == 1 {n++} END {print n+0}' $2; }

# Build a 1.2.10 product zip if the official one was not passed (suite runs before the release zip).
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
print -r -- '#!/bin/zsh
exit 7' > $T/fake/curl
chmod 755 $T/fake/curl
print -r -- '#!/bin/zsh
if [ "$1" = "-n" ] && [ "$2" = "vm.swapusage" ]; then echo "total = 1024.00M  used = 0.00M  free = 1024.00M"; exit 0; fi
exec /usr/sbin/sysctl "$@"' > $T/fake/sysctl-zero
chmod 755 $T/fake/sysctl-zero
print -r -- '#!/bin/zsh
if [ "$1" = "-n" ] && [ "$2" = "vm.swapusage" ]; then echo "total = 1024.00M  used = 16.00M  free = 1008.00M"; exit 0; fi
exec /usr/sbin/sysctl "$@"' > $T/fake/sysctl-used
chmod 755 $T/fake/sysctl-used

# Patched apply + wrapper used at runtime (scp/curl/sysctl rewritten; PIN retargeted).
/usr/bin/sed -e "s|/usr/bin/scp|$T/fake/scp|g" -e "s|/usr/bin/curl|$T/fake/curl|g" $HERE/$SCRIPT > $T/rel/$SCRIPT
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
  print -r -- '<?xml version="1.0"?><plist><dict><key>Label</key><string>net.secondbrain.nuzehub</string></dict></plist>' > $h/Library/LaunchAgents/net.secondbrain.nuzehub.plist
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
( cd /; env HOME=$H TMPDIR=$R/tmp /bin/zsh -f $T/AirHub.swap.zsh ) > $T/swap-used.log 2>&1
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
( cd /; env HOME=$R/home TMPDIR=$R/tmp /bin/zsh -f $T/AirHub.sham.zsh ) > $T/sha-mismatch.log 2>&1
rc=$?
set -e
hint=$(prefix "STOP: $SCRIPT sha256 is" $T/sha-mismatch.log)
inst=no; [ -e $R/home/Sites ] || [ -e $R/home/.config ] && inst=yes
ok=FAIL; [ $rc -ne 0 ] && [ $hint -ge 1 ] && [ $inst = no ] && ok=PASS
summary+=("$ok  sha-mismatch  exit $rc  hint $hint  installed $inst")

# 5-6. present (AirHub today: 1.2.9 with the line) and absent (old 1.2.4 stock config) update runs
patch_wrapper $T/fake/sysctl-zero $PIN_RT $T/AirHub.run.zsh
for kind in present absent; do
  R=$T/$kind; H=$R/home; DEST=$H/Sites/nuzehub-v1
  mkdir -p $R/tmp $H
  if [ $kind = present ]; then seed $H $kind $FROM_ZIP; else seed $H $kind $OLD_ZIP; fi
  d_before=$(fp $DEST/data); e_before=$(fp $DEST/.env.local); la_before=$(fp $H/Library/LaunchAgents)
  set +e
  TD=$R/tmp; [ $kind = present ] && TD=$R/tmp//
  ( cd /; env HOME=$H TMPDIR=$TD /bin/zsh -f $T/AirHub.run.zsh ) > $T/$kind.log 2>&1
  rc=$?
  set -e
  n=$(count "$LINE" $DEST/vite.config.ts)
  ver=$($DEST/bin/nuzehub --version 2>/dev/null || true)
  d_after=$(fp $DEST/data); e_after=$(fp $DEST/.env.local); la_after=$(fp $H/Library/LaunchAgents)
  pinok=$(prefix "$SCRIPT: sha256 matches the pinned value" $T/$kind.log)
  once=$(/usr/bin/awk '/allowedHosts line present once/ {n++} END {print n+0}' $T/$kind.log)
  st=$(fp $DEST/src/lib/youtube/store.ts); stock=$(prefix "store.ts: stock copy, updated to $V" $T/$kind.log)
  ok=FAIL
  if [ $rc -eq 0 ] && [ "$n" = 1 ] && [ "$ver" = "nuzehub $V" ] && [ "$d_before" = "$d_after" ] && [ "$e_before" = "$e_after" ] && [ "$la_before" = "$la_after" ] && [ $pinok -ge 1 ] && [ $once -ge 1 ] && [ "$st" = "$STORE_NEW" ] && [ $stock -ge 1 ]; then
    ok=PASS
  fi
  summary+=("$ok  $kind  exit $rc  line-count $n  ver '$ver'  pin $pinok  ensure $once  store-stock $stock  data $d_before/$d_after")
done

# 7. store-local: a locally patched store.ts is kept, and its snapshot imports move to snapshot-core.ts
R=$T/store-local; H=$R/home; DEST=$H/Sites/nuzehub-v1; mkdir -p $R/tmp $H
seed $H store $MID_ZIP
print -r -- '// synthetic local fix (harness)' >> $DEST/src/lib/youtube/store.ts
set +e
( cd /; env HOME=$H TMPDIR=$R/tmp /bin/zsh -f $T/AirHub.run.zsh ) > $T/store-local.log 2>&1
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

print -r -- "-- NuzeHub 1.2.10 paste-block harness --" | tee $OUT/test-blocks-summary.txt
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
