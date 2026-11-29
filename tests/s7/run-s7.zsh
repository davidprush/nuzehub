#!/bin/zsh
# S7 test runner (BotMachine): node tests, ops-core 0.1.1 schema tests in a throwaway venv, §7 modularity.
# Usage: zsh tests/s7/run-s7.zsh [ops dist folder] ; default: the S3.2 dist with ops_core-0.1.1 (1a21b2e5...)
set -e -o pipefail
REPO=${0:A:h:h:h}
DIST=${1:-/Users/Shared/GrokProjects/ops-centre/s3-0.1.2/dist}
WANT=1a21b2e516378fd34afa989372cded387f6199f325c18bd806f52ca302b82bb3
GOT=$(/usr/bin/shasum -a 256 $DIST/ops_core-0.1.1-py3-none-any.whl | /usr/bin/awk '{print $1}')
[[ $GOT == $WANT ]] || { print -r -- "ops-core wheel sha256 mismatch"; exit 1; }
print -r -- "ops_core-0.1.1-py3-none-any.whl: OK ($WANT)"
cd $REPO
print -r -- "== node --test tests/s7/cli.test.mjs"
set +e
node --test tests/s7/cli.test.mjs
nrc=$?
set -e
V=$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/nuzehub-s7-venv.XXXXXX")
/opt/homebrew/bin/python3.13 -m venv $V
$V/bin/python -m pip install --disable-pip-version-check -q "jsonschema>=4.18,<5" "pytest>=8"
$V/bin/python -m pip install --disable-pip-version-check -q --no-index --find-links $DIST --no-deps ops-core==0.1.1
print -r -- "== pytest tests/s7 (ops-core 0.1.1)"
set +e
PYTHONDONTWRITEBYTECODE=1 $V/bin/python -m pytest -q -p no:cacheprovider tests/s7 -s 2>&1
prc=$?
set -e
/bin/rm -rf $V
print -r -- "== modularity"
set +e
zsh tests/s7/modularity.zsh $DIST
mrc=$?
print -r -- "S7 results: node rc=$nrc pytest rc=$prc modularity rc=$mrc"
exit $(( nrc || prc || mrc ))
