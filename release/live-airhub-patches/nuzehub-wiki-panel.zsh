# NuzeHub Wikipedia Library panel (rev 2: search/read pinned to the library the status names): AirHub paste block.
# Applies nuzehub-wiki-panel.diff, runs typecheck + the full npm test, restarts NuzeHub.
# Base: live NuzeHub 1.3 + 1.5 Ollama probe fix + wiki-library-ranking + wiki-ranking-2 at $HOME/Sites/nuzehub-v1.
cd ~
( set -e -o pipefail
  NAME=nuzehub-wiki-panel
  SRC=david@botmachine.local:/Users/Shared/GrokProjects/second-brain/nuzehub/live-airhub
  NH=${NH:-$HOME/Sites/nuzehub-v1}
  SB=${SB:-$HOME/dev/second-brain}
  LBL=net.secondbrain.nuzehub
  LA=$HOME/Library/LaunchAgents/$LBL.plist
  DIFF=$NAME.diff
  export PATH=/opt/homebrew/bin:$PATH
  typeset -a UNDO
  UNDO=()
  STOPPED=0
  undo_hint() {
    (( ${#UNDO} )) || return 0
    print -r -u2 -- "Undo this run:"
    local c
    for c in $UNDO; do print -r -u2 -- "  $c"; done
  }
  say() { print -r -- "$*" | tee -a $S }
  die() {
    print -r -u2 -- "STOP: $1"
    [[ -n ${2:-} ]] && print -r -u2 -- "$2"
    [[ -n ${S:-} ]] && print -r -- "STOP: $1" >> $S
    undo_hint
    [[ -n ${S:-} ]] && pbcopy < $S 2>/dev/null || true
    STOPPED=1
    exit 1
  }
  trap 'rc=$?; if (( rc != 0 && STOPPED == 0 )); then print -r -u2 -- "STOP: command failed (exit $rc)"; undo_hint; fi' EXIT

  # Work folder on /Volumes/Work (wait up to 60 s for it to mount), else a temp folder. Never the Desktop.
  for i in {1..30}; do [[ -d /Volumes/Work ]] && break; sleep 2; done
  if [[ -d /Volumes/Work ]]; then W=/Volumes/Work/Temp/$NAME; else W=${TMPDIR:-/tmp}/$NAME; fi
  [[ $W != *Desktop* && $NH != *Desktop* && $SB != *Desktop* ]] || die "refusing a Desktop path"
  mkdir -p $W
  S=$W/summary.txt; : > $S
  say "NuzeHub Wikipedia panel on $(hostname -s) ($(date '+%Y-%m-%d %H:%M %Z')), work folder $W"

  say "== Fetch + verify"
  # Always fetch fresh: an older copy left in $W from an earlier run must never be applied.
  rm -f $W/$DIFF $W/$DIFF.sha256
  /usr/bin/scp -q $SRC/$DIFF $SRC/$DIFF.sha256 $W/ || die "couldn't copy $DIFF from BotMachine (/usr/bin/scp to botmachine.local)"
  ( cd $W && shasum -a 256 -c $DIFF.sha256 ) || die "sha256 mismatch for $DIFF"

  say "== Detect the base at $NH"
  [[ -d $NH/.git ]] || die "NuzeHub git checkout not found at $NH (set NH=)"
  [[ -f $NH/src/lib/brain/wiki-query.ts ]] && grep -F 'LEADING_ARTICLE_COST' $NH/src/lib/brain/wiki-query.ts >/dev/null \
    || die "base mismatch: wiki ranking-2 is not in $NH (src/lib/brain/wiki-query.ts has no LEADING_ARTICLE_COST). Nothing was changed."
  grep -F '/api/model-status' $NH/vite.config.ts >/dev/null \
    || die "base mismatch: the 1.5 Ollama probe fix is not in $NH (no /api/model-status in vite.config.ts). Nothing was changed."
  applied=0
  if git -C $NH apply -R --check $W/$DIFF >/dev/null 2>&1; then
    applied=1
    say "  already applied: nothing to change (tests still run below)"
  elif err=$(git -C $NH apply --check $W/$DIFF 2>&1); then
    say "  base OK: live 1.3 + 1.5 probe fix + wiki-library-ranking + wiki-ranking-2"
  else
    die "base mismatch: $DIFF does not apply cleanly at $NH. Nothing was changed." "$err"
  fi

  say "== Apply (backup in $W)"
  git -C $NH status --short > $W/nuzehub-status-before.txt
  git -C $NH diff > $W/nuzehub-diff-before.diff
  if (( ! applied )); then
    err=$(git -C $NH apply $W/$DIFF 2>&1) || die "git apply $DIFF failed at $NH" "$err"
    UNDO=("git -C ${(q)NH} apply -R ${(q)W}/$DIFF && launchctl kickstart -k gui/$UID/$LBL" $UNDO)
    say "  applied: Brain > Wikipedia panel, Cite / Save to Brain, Related in Wikipedia (News stories + notes)"
  fi

  say "== Tests (typecheck + full npm test; the live click-path test uses a 13-article synthetic library, not the real one)"
  tc=0 ts=0
  : > $W/nuzehub-tests.txt
  ( cd $NH && npm run -s typecheck ) >> $W/nuzehub-tests.txt 2>&1 || tc=$?
  live=""
  [[ -x $SB/bin/brain ]] && live=$SB
  ( cd $NH && NUZEHUB_TEST_SB_REPO=$live npm test ) >> $W/nuzehub-tests.txt 2>&1 || ts=$?
  if (( tc != 0 || ts != 0 )); then
    if (( ! applied )); then
      git -C $NH apply -R $W/$DIFF >/dev/null 2>&1 && UNDO=() && print -r -u2 -- "The diff was taken back out; NuzeHub is as it was (not restarted)."
    fi
    die "NuzeHub typecheck/tests failed (typecheck exit $tc, tests exit $ts); see $W/nuzehub-tests.txt"
  fi
  say "  typecheck OK; tests: $(awk '/^ℹ (tests|pass|fail|skipped)/{printf "%s %s  ", $2, $3}' $W/nuzehub-tests.txt)"
  [[ -n $live ]] || say "  (no Second Brain CLI at $SB/bin/brain, so the live click-path test was skipped)"

  if (( ! applied )); then
    if [[ -f $LA ]]; then
      say "== Restart NuzeHub (LaunchAgent $LBL)"
      launchctl bootout gui/$UID/$LBL 2>/dev/null || true
      boot_ok=0
      boot_err=""
      for i in {1..10}; do
        boot_err=$(launchctl bootstrap gui/$UID $LA 2>&1) && { boot_ok=1; break; }
        sleep 1
      done
      (( boot_ok )) || die "launchctl bootstrap failed for $LBL after 10 tries" "$boot_err"
      kick_err=$(launchctl kickstart -k gui/$UID/$LBL 2>&1) || die "launchctl kickstart failed for $LBL" "$kick_err"
      c=000
      for i in {1..60}; do
        c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 http://127.0.0.1:8080/ || true)
        [[ $c == (2??|3??|401|403) ]] && break
        sleep 2
      done
      [[ $c == (2??|3??|401|403) ]] || die "NuzeHub did not answer on 127.0.0.1:8080 (last HTTP $c). Check ~/Library/Logs/nuzehub.log (don't paste lines with key links)"
      say "  NuzeHub is answering on 127.0.0.1:8080 (HTTP $c)"
    else
      say "  no LaunchAgent at $LA, so NuzeHub was not restarted (restart it yourself to load the panel)"
    fi
  fi

  say "== Library the panel will read"
  if [[ -x $SB/bin/brain ]]; then
    st=$($SB/bin/brain wiki status 2>&1 | head -n 3 | sed -E 's/(key|token)=[^ &]+/\1=…/g') || true
    say "  ${st:-brain wiki status gave no answer}"
  else
    say "  no Second Brain CLI at $SB/bin/brain: the panel will say the library is unavailable (set NUZEHUB_BRAIN_BIN if it lives elsewhere)"
  fi

  say "OK  Open NuzeHub > Brain > Wikipedia. Undo: git -C $NH apply -R $W/$DIFF, then launchctl kickstart -k gui/$UID/$LBL"
  pbcopy < $S 2>/dev/null || true
  print -- "Summary copied to the clipboard ($S)."
)
