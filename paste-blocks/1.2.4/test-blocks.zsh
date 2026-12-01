#!/bin/zsh
# NuzeHub 1.2.4 (AUT retrieval card): runs every 1.2.4 paste block on BotMachine only, against nuzehub-1.2.4.zip.
#   hygiene   no block (nor PASTE-BLOCKS.md) names the work volume, a desktop folder or a private address
#   cd ~      every block's first step inside ( set -e -o pipefail ... ) is cd ~; the pre-check comes before staging
#   missing   the zip is not on the source: the block stops with its hint and installs nothing
#   fresh     TMPDIR set, empty HOME: full copy in ~/Sites/nuzehub-v1, ops.env written, ~/.local/bin/nuzehub linked
#   update    TMPDIR unset (stages in /tmp), an existing NuzeHub 1.2.3 tree (from nuzehub-1.2.3.zip) with data/, .env.local, src/ and a
#             LaunchAgent, plus an ops.env without a host line: desk and ops files replaced; data, .env.local
#             and LaunchAgents byte-identical; src changes; ops.env is the old bytes plus exactly the host lines
#   rerun     over the update: ops.env byte-identical, installed files unchanged
# Every install run must print "nuzehub 1.2.4", the zip sha256 OK, the MANIFEST line and a health line for its host.
# scp and curl are local stand-ins (scp copies from the releases folder; curl never reaches Ollama). Each run has
# its own throwaway HOME, so nothing touches AirHub, AlphaPro or AirClient or the real ~/Sites, ~/.config, ~/.local.
# Usage: zsh test-blocks.zsh <folder with nuzehub-1.2.4.zip + .sha256> [log folder]
# FROM_ZIP defaults to the 1.2.3 release zip used as the update-mode seed.
set -e -o pipefail
HERE=${0:A:h}
V=1.2.4
ZIP=nuzehub-$V
REL=${1:?folder with nuzehub-1.2.4.zip and .sha256}
REL=${REL:A}
OUT=${2:-$HERE}
OUT=${OUT:A}
cd ~
T=$(/usr/bin/mktemp -d /tmp/nuze-124-blocks.XXXXXX)
SHARED=/tmp/nuzehub-$V
if [ -e $SHARED ]; then echo "$SHARED already exists; stopping (it is not this test's)"; exit 1; fi
real_before=$(for p in ~/Sites/nuzehub-v1 ~/.config/nuzehub ~/.local/bin/nuzehub; do [ -e $p ] && echo "$p yes" || echo "$p no"; done)
mkdir -p $T/fake
cat > $T/fake/scp <<EOS
#!/bin/zsh
set -e
args=(); for a in "\$@"; do [ "\$a" = "-q" ] || args+=("\$a"); done
dest=\${args[-1]}
for s in "\${args[@]:0:-1}"; do /bin/cp "$REL/\${s##*/}" "\$dest"; done
EOS
chmod 755 $T/fake/scp
print -r -- '#!/bin/zsh
echo "scp: No such file or directory" >&2
exit 1' > $T/fake/scp-missing
chmod 755 $T/fake/scp-missing
print -r -- '#!/bin/zsh
exit 7' > $T/fake/curl
chmod 755 $T/fake/curl
summary=()
fp() {
  local p=$1
  if [ -d $p ]; then (cd $p && /usr/bin/find . -type f -print0 | /usr/bin/sort -z | /usr/bin/xargs -0 /usr/bin/shasum -a 256 | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}')
  elif [ -f $p ]; then /usr/bin/shasum -a 256 $p | /usr/bin/awk '{print $1}'
  else echo none; fi
}
count() { /usr/bin/awk -v s="$1" '$0 == s {n++} END {print n+0}' $2; }
prefix() { /usr/bin/awk -v s="$1" 'index($0, s) == 1 {n++} END {print n+0}' $2; }
FROM_ZIP=${FROM_ZIP:-/Users/Shared/GrokProjects/ops-centre/releases/nuzehub-1.2.3.zip}
seed_nuzehub() {  # an existing NuzeHub 1.2.3 install unpacked from the 1.2.3 zip, plus synthetic data/.env.local/LaunchAgent
  local h=$1 d=$1/Sites/nuzehub-v1
  mkdir -p $d $h/Library/LaunchAgents $h/.config/nuzehub
  [[ -f $FROM_ZIP ]] || { echo "missing 1.2.3 zip at $FROM_ZIP"; exit 1; }
  local u=$T/seed-120
  mkdir -p $u
  /usr/bin/unzip -q -o $FROM_ZIP -d $u
  /usr/bin/ditto $u/nuzehub-1.2.3 $d
  mkdir -p $d/data $d/src
  print -r -- '{"key":"synthetic-host-key","desk":{"prefs":{"theme":"hud","sources":[{"id":"a","enabled":true},{"id":"b","enabled":false}]}}}' > $d/data/instance.json
  print -r -- 'NUZEHUB_TRUSTED_IPS=none' > $d/.env.local
  print -r -- '<?xml version="1.0"?><plist><dict><key>Label</key><string>net.secondbrain.nuzehub</string></dict></plist>' > $h/Library/LaunchAgents/net.secondbrain.nuzehub.plist
  print -r -- '# my NuzeHub settings
NUZEHUB_HOME=~/Sites/nuzehub-v1' > $h/.config/nuzehub/ops.env
}

# 1. hygiene (output captured and must be empty; no grep -q under pipefail)
files=($HERE/AirHub.zsh $HERE/AlphaPro.zsh $HERE/AirClient.zsh $HERE/PASTE-BLOCKS.md)
VOLW='/Volumes/W''ork'; DESK='Desk''top'  # split so this file itself has neither string
hits=$(/usr/bin/grep -n -e "$VOLW" -e "$DESK" $files || true)
if [ -z "$hits" ]; then summary+=("PASS  hygiene: no block nor PASTE-BLOCKS.md mentions the work volume or a desktop folder"); else summary+=("FAIL  hygiene: $hits"); fi
ips=$(/usr/bin/grep -nE '\b(10\.[0-9]+|192\.168|169\.254|172\.(1[6-9]|2[0-9]|3[01]))\.[0-9]+\.[0-9]+' $files || true)
if [ -z "$ips" ]; then summary+=("PASS  hygiene: no private address in any block or PASTE-BLOCKS.md (scp source is botmachine.local)"); else summary+=("FAIL  hygiene ips: $ips"); fi
bad=$(/usr/bin/grep -nE 'grep -q|(^|[^/])\bssh |(^|[^/])\bscp ' $HERE/AirHub.zsh $HERE/AlphaPro.zsh $HERE/AirClient.zsh || true)
if [ -z "$bad" ]; then summary+=("PASS  hygiene: no grep -q; ssh/scp only as /usr/bin/ssh, /usr/bin/scp"); else summary+=("FAIL  hygiene: $bad"); fi

# 2. cd ~ first, pre-check before staging
for block in AirHub AlphaPro AirClient; do
  first=$(/usr/bin/awk '/^\( set -e -o pipefail/ {getline; print; exit}' $HERE/$block.zsh)
  pre=$(/usr/bin/awk '/pre-check"/ {p=NR} /^STAGE=/ {s=NR} END {print (p && s && p < s) ? "yes" : "no"}' $HERE/$block.zsh)
  last=$(/usr/bin/tail -1 $HERE/$block.zsh)
  if [ "$first" = "cd ~" ] && [ $pre = yes ] && [ "$last" = ")" ]; then summary+=("PASS  $block: ( set -e -o pipefail, cd ~ first, pre-check before staging"); else summary+=("FAIL  $block: first '$first' pre $pre last '$last'"); fi
done

# 3. missing zip
for block in AirHub AlphaPro AirClient; do
  R=$T/$block-missing; mkdir -p $R/tmp $R/home
  /usr/bin/sed -e "s|/usr/bin/scp|$T/fake/scp-missing|g" -e "s|/usr/bin/curl|$T/fake/curl|g" $HERE/$block.zsh > $T/$block.missing.zsh
  set +e
  ( cd /; env HOME=$R/home TMPDIR=$R/tmp/ /bin/zsh $T/$block.missing.zsh ) > $T/missing-$block.log 2>&1
  rc=$?
  set -e
  hint=$(prefix "STOP: $ZIP.zip" $T/missing-$block.log)
  inst=no; [ -e $R/home/Sites ] || [ -e $R/home/.config ] && inst=yes
  ok=FAIL; [ $rc -ne 0 ] && [ $hint -eq 1 ] && [ $inst = no ] && ok=PASS
  summary+=("$ok  $block  missing-zip  exit $rc  hint line $hint  installed $inst")
done

mkdir -p $T/unz; /usr/bin/unzip -q -o $REL/$ZIP.zip -d $T/unz
for run in fresh update rerun; do
  for block in AirHub AlphaPro AirClient; do
    host=${(L)block}
    R=$T/$block; [ $run = fresh ] || R=$T/$block-update
    H=$R/home; DEST=$H/Sites/nuzehub-v1
    mkdir -p $R/tmp $H
    /usr/bin/sed -e "s|/usr/bin/scp|$T/fake/scp|g" -e "s|/usr/bin/curl|$T/fake/curl|g" $HERE/$block.zsh > $T/$block.block.zsh
    want=$R/tmp/nuzehub-$V; mode_want=fresh; cfg_want="config: wrote "
    [ $run = update ] && { seed_nuzehub $H; want=$SHARED; mode_want=update; cfg_want="config: added NUZEHUB_OPS_HOST=$host (every other line kept)"; }
    [ $run = rerun ] && { mode_want=update; cfg_want="config: NUZEHUB_OPS_HOST already set (config unchanged)"; }
    cfg=$H/.config/nuzehub/ops.env
    [ -f $cfg ] && /bin/cp -p $cfg $T/$run-$block.cfg.before
    d_before=$(fp $DEST/data); e_before=$(fp $DEST/.env.local); s_before=$(fp $DEST/src); la_before=$(fp $H/Library/LaunchAgents)
    o_before=$(for f in bin/nuzehub bin/nuzehub.mjs ops-app.toml ops-role.toml; do fp $DEST/$f; done)
    set +e
    if [ $run = update ]; then
      ( cd /; env -u TMPDIR HOME=$H /bin/zsh $T/$block.block.zsh ) > $T/$run-$block.log 2>&1
    else
      ( cd /; env HOME=$H TMPDIR=$R/tmp/ /bin/zsh $T/$block.block.zsh ) > $T/$run-$block.log 2>&1
    fi
    rc=$?
    set -e
    log=$T/$run-$block.log
    got=$(/usr/bin/awk -F': ' '/^working folder:/ {print $2}' $log)
    mode=$(/usr/bin/sed -n 's/^NuzeHub folder: .* (\(.*\))$/\1/p' $log)
    ver=$(count "nuzehub $V" $log)
    zipok=$(count "$ZIP.zip: OK" $log)
    man=$(count "MANIFEST.sha256: every file in the zip checks out" $log)
    cfgl=$(prefix "$cfg_want" $log)
    health=$(/usr/bin/awk -v h="health: nuzehub $V on $host: " 'index($0, h) == 1 {n++} END {print n+0}' $log)
    kept=$(count "kept: data/, .env files and LaunchAgents unchanged (NuzeHub was not restarted)" $log)
    linked=0; [ -L $H/.local/bin/nuzehub ] && [ "${H}/.local/bin/nuzehub"(:A) = "$DEST/bin/nuzehub"(:A) ] && linked=1
    same=yes
    if [ $run = fresh ]; then  # a fresh install brings the release's data/ (README + example only), no .env.local
      [ "$(fp $DEST/data)" = "$(fp $T/unz/nuzehub-$V/data)" ] || same="no(data)"
      [ ! -e $DEST/.env.local ] && [ ! -e $DEST/data/instance.json ] || same="no(fresh secrets)"
    else
      [ "$(fp $DEST/data)" = "$d_before" ] || same="no(data)"
      [ "$(fp $DEST/.env.local)" = "$e_before" ] || same="no(.env.local)"
    fi
    [ "$(fp $H/Library/LaunchAgents)" = "$la_before" ] || same="no(LaunchAgents)"
    if [ $run = update ]; then
      if [ "$(fp $DEST/src)" = "$s_before" ]; then same="no(src-unchanged)"; fi
    elif [ $run = rerun ]; then
      if [ "$(fp $DEST/src)" != "$s_before" ]; then same="no(src-changed)"; fi
    fi
    if [ $run = rerun ]; then
      o_after=$(for f in bin/nuzehub bin/nuzehub.mjs ops-app.toml ops-role.toml; do fp $DEST/$f; done)
      [ "$o_after" = "$o_before" ] || same="no(ops files)"
    fi
    files_ok=yes
    for f in bin/nuzehub bin/nuzehub.mjs ops-app.toml ops-role.toml; do
      [ "$(fp $DEST/$f)" = "$(fp $T/unz/nuzehub-$V/$f 2>/dev/null)" ] || files_ok=no
    done
    cfgok=yes
    if [ $run = update ]; then
      extra=$(/usr/bin/tail -c +$(( $(/usr/bin/wc -c < $T/$run-$block.cfg.before) + 1 )) $cfg)
      /usr/bin/head -c $(/usr/bin/wc -c < $T/$run-$block.cfg.before) $cfg | /usr/bin/cmp -s - $T/$run-$block.cfg.before || cfgok="no(prefix)"
      [ "$extra" = $'\n# Ops Centre host id (added by the NuzeHub 1.2.4 paste block)\nNUZEHUB_OPS_HOST='$host ] || cfgok="no(extra)"
    elif [ $run = rerun ]; then
      /usr/bin/cmp -s $cfg $T/$run-$block.cfg.before || cfgok="no(changed)"
    else
      [ "$(/usr/bin/tail -1 $cfg)" = "NUZEHUB_OPS_HOST=$host" ] || cfgok="no(fresh)"
    fi
    vinst=$("$DEST/bin/nuzehub" --version 2>/dev/null || echo none)
    ok=FAIL
    [ $rc -eq 0 ] && [ "$got" = "$want" ] && [ "$mode" = "$mode_want" ] && [ $ver -eq 1 ] && [ $zipok -eq 1 ] \
      && [ $man -eq 1 ] && [ $cfgl -eq 1 ] && [ $health -eq 1 ] && [ $kept -eq 1 ] && [ $linked -eq 1 ] \
      && [ $same = yes ] && [ $files_ok = yes ] && [ $cfgok = yes ] && [ "$vinst" = "nuzehub $V" ] && ok=PASS
    summary+=("$ok  $block  $run  mode $mode  exit $rc  folder ${got/#$T/<T>}  version $ver  zip sha $zipok  manifest $man  config $cfgl/$cfgok  health $health  kept $kept/$same  ops files $files_ok  link $linked")
  done
done
# 4. store.ts keep / unpatched, and swap STOP / WARN (AirHub only)
FIXED_STORE=${FIXED_STORE:-/tmp/nuze-124-handover/nuzehub-1.2.1-store.ts.fixed}
STORE_REL=src/lib/youtube/store.ts
SHIPPED_SHA=6351dc627e32cb0fa4da34af1a1310657376ac93f8f49b694c54fe0d725566e8
FIXED_SHA=929864912c40ccf23c271a427d43dcb0988f5b2c0853576abfdeb5a9036eb758
[[ -f $FIXED_STORE ]] || { echo "missing fixed store.ts at $FIXED_STORE"; exit 1; }
print -r -- '#!/bin/zsh
if [ "$1" = "-n" ] && [ "$2" = "vm.swapusage" ]; then
  echo "total = 2048.00M  used = 1024.00M  free = 1024.00M"
  exit 0
fi
exec /usr/sbin/sysctl "$@"' > $T/fake/sysctl-stop
chmod 755 $T/fake/sysctl-stop
print -r -- '#!/bin/zsh
if [ "$1" = "-n" ] && [ "$2" = "vm.swapusage" ]; then
  echo "total = 2048.00M  used = 512.00M  free = 1536.00M"
  exit 0
fi
exec /usr/sbin/sysctl "$@"' > $T/fake/sysctl-warn
chmod 755 $T/fake/sysctl-warn

# store-keep: local patched store.ts is left in place and the exact line is printed
R=$T/AirHub-store-keep; H=$R/home; DEST=$H/Sites/nuzehub-v1
mkdir -p $R/tmp $H
seed_nuzehub $H
/bin/cp $FIXED_STORE $DEST/$STORE_REL
gotsha=$(/usr/bin/shasum -a 256 $DEST/$STORE_REL | /usr/bin/awk '{print $1}')
[ "$gotsha" = "$FIXED_SHA" ] || { echo "fixed store sha mismatch: $gotsha"; exit 1; }
/usr/bin/sed -e "s|/usr/bin/scp|$T/fake/scp|g" -e "s|/usr/bin/curl|$T/fake/curl|g" $HERE/AirHub.zsh > $T/AirHub.storekeep.zsh
set +e
( cd /; env HOME=$H TMPDIR=$R/tmp/ /bin/zsh $T/AirHub.storekeep.zsh ) > $T/store-keep-AirHub.log 2>&1
rc=$?
set -e
log=$T/store-keep-AirHub.log
keepn=$(count "store.ts: kept local fix" $log)
aftersha=$(/usr/bin/shasum -a 256 $DEST/$STORE_REL | /usr/bin/awk '{print $1}')
vinst=$("$DEST/bin/nuzehub" --version 2>/dev/null || echo none)
ver=$(count "nuzehub $V" $log)
ok=FAIL
[ $rc -eq 0 ] && [ $keepn -eq 1 ] && [ "$aftersha" = "$FIXED_SHA" ] && [ "$vinst" = "nuzehub $V" ] && [ $ver -eq 1 ] && ok=PASS
summary+=("$ok  AirHub  store-keep  exit $rc  keep-line $keepn  store $aftersha  version $vinst")

# store-unpatched: official store.ts is updated, no keep line
R=$T/AirHub-store-unpatched; H=$R/home; DEST=$H/Sites/nuzehub-v1
mkdir -p $R/tmp $H
seed_nuzehub $H
beforesha=$(/usr/bin/shasum -a 256 $DEST/$STORE_REL | /usr/bin/awk '{print $1}')
[ "$beforesha" = "$SHIPPED_SHA" ] || { echo "seed store sha mismatch: $beforesha"; exit 1; }
/usr/bin/sed -e "s|/usr/bin/scp|$T/fake/scp|g" -e "s|/usr/bin/curl|$T/fake/curl|g" $HERE/AirHub.zsh > $T/AirHub.storeun.zsh
set +e
( cd /; env HOME=$H TMPDIR=$R/tmp/ /bin/zsh $T/AirHub.storeun.zsh ) > $T/store-unpatched-AirHub.log 2>&1
rc=$?
set -e
log=$T/store-unpatched-AirHub.log
keepn=$(count "store.ts: kept local fix" $log)
aftersha=$(/usr/bin/shasum -a 256 $DEST/$STORE_REL | /usr/bin/awk '{print $1}')
vinst=$("$DEST/bin/nuzehub" --version 2>/dev/null || echo none)
ok=FAIL
[ $rc -eq 0 ] && [ $keepn -eq 0 ] && [ "$aftersha" = "$SHIPPED_SHA" ] && [ "$vinst" = "nuzehub $V" ] && ok=PASS
summary+=("$ok  AirHub  store-unpatched  exit $rc  keep-line $keepn  store $aftersha  version $vinst")

# swap-stop: used 1024 MB, exit 2, nothing installed
R=$T/AirHub-swap-stop; H=$R/home; DEST=$H/Sites/nuzehub-v1
mkdir -p $R/tmp $H
seed_nuzehub $H
s_before=$(fp $DEST/src)
/usr/bin/sed -e "s|/usr/bin/scp|$T/fake/scp|g" -e "s|/usr/bin/curl|$T/fake/curl|g" -e "s|/usr/sbin/sysctl|$T/fake/sysctl-stop|g" $HERE/AirHub.zsh > $T/AirHub.swapstop.zsh
set +e
( cd /; env HOME=$H TMPDIR=$R/tmp/ /bin/zsh $T/AirHub.swapstop.zsh ) > $T/swap-stop-AirHub.log 2>&1
rc=$?
set -e
log=$T/swap-stop-AirHub.log
stopn=$(count "STOP: swap in use is 1024 MB (1024 MB or more). Close something heavy, then paste again. Nothing changed." $log)
s_after=$(fp $DEST/src)
vinst=$("$DEST/bin/nuzehub" --version 2>/dev/null || echo none)
ok=FAIL
[ $rc -eq 2 ] && [ $stopn -eq 1 ] && [ "$s_after" = "$s_before" ] && [ "$vinst" = "nuzehub 1.2.3" ] && ok=PASS
summary+=("$ok  AirHub  swap-stop  exit $rc  stop-line $stopn  src-unchanged $([ "$s_after" = "$s_before" ] && echo yes || echo no)  version $vinst")

# swap-warn: used 512 MB, WARNING, continue and install 1.2.4
R=$T/AirHub-swap-warn; H=$R/home; DEST=$H/Sites/nuzehub-v1
mkdir -p $R/tmp $H
seed_nuzehub $H
/usr/bin/sed -e "s|/usr/bin/scp|$T/fake/scp|g" -e "s|/usr/bin/curl|$T/fake/curl|g" -e "s|/usr/sbin/sysctl|$T/fake/sysctl-warn|g" $HERE/AirHub.zsh > $T/AirHub.swapwarn.zsh
set +e
( cd /; env HOME=$H TMPDIR=$R/tmp/ /bin/zsh $T/AirHub.swapwarn.zsh ) > $T/swap-warn-AirHub.log 2>&1
rc=$?
set -e
log=$T/swap-warn-AirHub.log
warnn=$(count "WARNING: swap in use is 512 MB (512 MB or more); continuing." $log)
vinst=$("$DEST/bin/nuzehub" --version 2>/dev/null || echo none)
ok=FAIL
[ $rc -eq 0 ] && [ $warnn -eq 1 ] && [ "$vinst" = "nuzehub $V" ] && ok=PASS
summary+=("$ok  AirHub  swap-warn  exit $rc  warn-line $warnn  version $vinst")

real_after=$(for p in ~/Sites/nuzehub-v1 ~/.config/nuzehub ~/.local/bin/nuzehub; do [ -e $p ] && echo "$p yes" || echo "$p no"; done)
if [ "$real_before" = "$real_after" ]; then summary+=("PASS  real HOME untouched (~/Sites/nuzehub-v1, ~/.config/nuzehub, ~/.local/bin/nuzehub as before)"); else summary+=("FAIL  real HOME changed"); fi
/bin/rm -rf $SHARED
mkdir -p $OUT/logs && /bin/cp $T/*.log $OUT/logs/
print -l -- $summary | tee $OUT/test-blocks-result.txt
/bin/rm -rf $T
print -l -- $summary | /usr/bin/awk '/^FAIL/ {f=1} END {exit f}'
