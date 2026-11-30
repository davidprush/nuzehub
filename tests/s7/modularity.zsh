#!/bin/zsh
# S7 §7 modularity: `nuzehub health --json` works the same with ops-agent absent, present (the real S3.2
# ops-agent 0.1.2 calling nuzehub through its agent.toml) and removed, and leaves zero stray files in HOME and
# zero listening sockets. Throwaway HOME and venv in ${TMPDIR:-/tmp}; removed at the end.
# Usage: zsh tests/s7/modularity.zsh <folder with ops_agent-0.1.2 and ops_core-0.1.1 wheels> [pip wheelhouse]
set -e -o pipefail
REPO=${0:A:h:h:h}
DIST=${1:?folder with the ops-agent and ops-core wheels}
WH=${2:-}
T=$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/nuzehub-s7-mod.XXXXXX")
H=$T/home; /bin/mkdir -p $H
NODEDIR=${commands[node]:h}
BASEPATH=/usr/bin:/bin:/usr/sbin:/sbin:$NODEDIR
PY=/opt/homebrew/bin/python3.13
fails=0
say() { print -r -- "$1"; [[ $1 == FAIL* ]] && fails=$((fails + 1)); return 0; }
fp() { (cd $1 && /usr/bin/find . -print | /usr/bin/sort | /usr/bin/shasum -a 256 | /usr/bin/awk '{print $1}'); }
listeners() { { /usr/sbin/lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null || true; } | /usr/bin/awk 'NR>1 && $1 ~ /^(node|nuzehub)/ {print $1, $2, $9}' | /usr/bin/sort -u; }
shape() { $PY -c 'import json,sys; p=json.loads(sys.stdin.read()); print(p["schema"], p["app"], p["version"], p["host"], ",".join(sorted(p)), ",".join(sorted(p["counters"])), p["summary"] != "invalid-health")'; }
runh() { /usr/bin/env -i PATH=$1 HOME=$H NUZEHUB_OPS_HOST=airhub NUZEHUB_OPS_PORT=18719 NUZEHUB_OPS_OLLAMA_PORT=18720 $REPO/bin/nuzehub health --json; }
L0=$(listeners)

# 1. absent
if PATH=$BASEPATH whence -p ops-agent >/dev/null 2>&1; then say "FAIL  absent: ops-agent is on the base PATH"; fi
before=$(fp $H); out=$(runh $BASEPATH); rc=$?
S_ABSENT=$(print -r -- "$out" | shape)
[[ $rc -eq 0 && $(fp $H) == $before && $S_ABSENT == *True ]] && say "PASS  absent: exit 0, valid ops-health/1, HOME unchanged" || say "FAIL  absent: rc $rc"

# 2. present: real ops-agent 0.1.2 in a venv, with an agent.toml that lists nuzehub
$PY -m venv $T/agent
pipargs=(--disable-pip-version-check -q)
[[ -n $WH ]] && pipargs+=(--no-index --find-links $WH)
$T/agent/bin/python -m pip install $pipargs "jsonschema>=4.18,<5"
$T/agent/bin/python -m pip install --disable-pip-version-check -q --no-index --find-links $DIST --no-deps ops-core==0.1.1 ops-agent==0.1.2
AV=$($T/agent/bin/ops-agent --version)
/bin/mkdir -p $H/.config/ops-centre
print -r -- "host = \"airhub\"
[apps.nuzehub]
command = [\"$REPO/bin/nuzehub\", \"health\", \"--json\"]
version = \"1.2.2\"" > $H/.config/ops-centre/agent.toml
APATH=$T/agent/bin:$BASEPATH
before=$(fp $H); out=$(runh $APATH); rc=$?
S_PRESENT=$(print -r -- "$out" | shape)
[[ $rc -eq 0 && $(fp $H) == $before && $S_PRESENT == $S_ABSENT ]] && say "PASS  present (ops-agent $AV on PATH): same shape as absent, HOME unchanged by nuzehub" || say "FAIL  present: rc $rc shape $S_PRESENT"
agent_json=$(/usr/bin/env -i PATH=$APATH HOME=$H NUZEHUB_OPS_HOST=airhub NUZEHUB_OPS_PORT=18719 NUZEHUB_OPS_OLLAMA_PORT=18720 $T/agent/bin/ops-agent health --json)
verdict=$(print -r -- "$agent_json" | $PY -c '
import json, sys
d = json.loads(sys.stdin.read())
def walk(o):
    if isinstance(o, dict):
        if o.get("app") == "nuzehub" and o.get("schema") == "ops-health/1":
            yield o
        for v in o.values(): yield from walk(v)
    elif isinstance(o, list):
        for v in o: yield from walk(v)
hits = list(walk(d))
print("found" if hits and all(h.get("summary") != "invalid-health" for h in hits) else "missing-or-invalid", len(json.dumps(d)))')
[[ $verdict == found* ]] && say "PASS  present: ops-agent health --json reads nuzehub as a valid ops-health/1 entry ($verdict bytes)" || say "FAIL  present: ops-agent view $verdict"

# 3. removed: venv, agent.toml and everything ops-agent left in HOME are deleted
/bin/rm -rf $T/agent; /bin/rm -rf $H; /bin/mkdir -p $H
if PATH=$BASEPATH whence -p ops-agent >/dev/null 2>&1; then say "FAIL  removed: ops-agent still on PATH"; fi
before=$(fp $H); out=$(runh $BASEPATH); rc=$?
S_REMOVED=$(print -r -- "$out" | shape)
[[ $rc -eq 0 && $(fp $H) == $before && $S_REMOVED == $S_ABSENT ]] && say "PASS  removed: same shape as absent, HOME still empty" || say "FAIL  removed: rc $rc"

# 4. sockets: no node/nuzehub listener appeared, and the CLI source has no listener code
L1=$(listeners)
[[ $L1 == $L0 ]] && say "PASS  sockets: no new node or nuzehub listening socket" || say "FAIL  sockets: $L1"
src=$(/usr/bin/grep -nE 'createServer|\.listen\(' $REPO/bin/nuzehub.mjs || true)
[[ -z $src ]] && say "PASS  sockets: bin/nuzehub.mjs has no createServer / listen" || say "FAIL  sockets: $src"
dep=$(/usr/bin/grep -nE 'ops[-_](core|agent)' $REPO/bin/nuzehub.mjs $REPO/bin/nuzehub $REPO/package.json | /usr/bin/grep -v '^[^:]*:[0-9]*: *\*\|never imports' || true)
[[ -z $dep ]] && say "PASS  runtime: no ops-core / ops-agent import or dependency" || say "FAIL  runtime: $dep"
/bin/rm -rf $T
print -r -- "modularity: $fails failed"
exit $(( fails > 0 ))
