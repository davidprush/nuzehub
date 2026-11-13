# NuzeHub 1.2 on AirHub: apply, test, roll back

What 1.2 adds: **AUT → Auto-save top stories** (saves stories at or above a News score into Brain → `30 Resources`, tagged `auto-saved`, score in the note's source line) and **Brain Library** notes that open in place plus a **Search and filters** section.
Nothing in the vault adapter, PARA mapping, `NUZEHUB_VAULT_MODE`, `vite.config.ts`, `.env.local` or the trusted-device code changes. There are no new npm packages, so you don't need `npm install`.

Rules for this runbook:
- Everything goes into `W=/Volumes/Work/Temp/nuzehub-1.2`. Nothing goes on `~/Desktop`.
- When you paste output back, paste only `[nuzehub]` lines and the check results. **Never** paste the `Remote API key:` line, any URL with `?key=`, or anything from `.env.local`.
- Run the blocks in order in zsh. Each block stops with a message if a check fails. Copy each block as a whole.

---

## 0. Set up and fetch the diff

```zsh
APP=/Users/someone/Sites/nuzehub-v1
W=/Volumes/Work/Temp/nuzehub-1.2
DIFF=nuzehub-1.2-auto-archive-library.diff
[[ -d /Volumes/Work ]] || { echo "Work SSD not mounted"; return 1 2>/dev/null || exit 1; }
mkdir -p "$W/backup" && chmod 700 "$W" "$W/backup"
scp "david@botmachine.local:/Users/Shared/GrokProjects/second-brain/nuzehub/live-airhub/$DIFF" "$W/"
scp "david@botmachine.local:/Users/Shared/GrokProjects/second-brain/nuzehub/live-airhub/$DIFF.sha256" "$W/"
cd "$W" && shasum -a 256 -c "$DIFF.sha256"     # must print: nuzehub-1.2-auto-archive-library.diff: OK
```

The expected sha256 is in `nuzehub-1.2-auto-archive-library.diff.sha256` (also in Grok's report). If it doesn't print `OK`, stop.

## 1. Record the current state and back up (with the server still running is fine)

```zsh
APP=/Users/someone/Sites/nuzehub-v1; W=/Volumes/Work/Temp/nuzehub-1.2
cd "$APP" || return 1
git rev-parse HEAD | tee "$W/head-before.txt"
git status --short | tee "$W/status-before.txt"
# Copies stay private. Do not open or print them.
cp -p data/instance.json "$W/backup/instance.json.bak"
cp -p .env.local "$W/backup/env.local.bak"
cp -p vite.config.ts "$W/backup/vite.config.ts.bak"
chmod 600 "$W/backup/"*
shasum -a 256 vite.config.ts > "$W/vite-config-before.sha"
grep -E '^NUZEHUB_VAULT(_MODE)?=' .env.local | shasum -a 256 > "$W/vault-env-before.sha"   # fingerprint only, prints nothing
grep -n 'airhub.local' vite.config.ts                                                       # note the line(s)
```

About `git status --short`:
- **Empty:** good.
- **Not empty:** the output lists only file names, so it's safe to paste. If 1.1 was applied as an uncommitted diff, you'll see its files here. That's fine **if** the `git apply --check` in step 3 passes, because that check proves the files match what 1.2 expects. Also save the current changes so a rollback can return to exactly this state:
  `git diff --binary > "$W/backup/uncommitted-before.diff"`
  (`data/` and `.env.local` are git-ignored, so they're not included.)

## 2. Snapshot the Second Brain vault (counts and file times)

```zsh
APP=/Users/someone/Sites/nuzehub-v1; W=/Volumes/Work/Temp/nuzehub-1.2
cd "$APP"
VAULT=$(grep -E '^NUZEHUB_VAULT=' .env.local | head -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//')
VAULT=${VAULT/#\~/$HOME}
echo "vault: $VAULT"; [[ -d "$VAULT" ]] || { echo "vault folder not found"; return 1; }
vault_counts() { for d in "00 Inbox" "10 Projects" "20 Areas" "30 Resources" "40 Archives"; do printf '%-14s %s\n' "$d" "$(find "$VAULT/$d" -name '*.md' 2>/dev/null | wc -l | tr -d ' ')"; done; }
vault_counts | tee "$W/vault-counts-before.txt"
find "$VAULT" -name '*.md' -not -path '*/.brain/*' -exec stat -f '%m %N' {} + | sort -k2 > "$W/vault-mtimes-before.txt"
grep -rlE --include='*.md' '^tags: .*"auto-saved"' "$VAULT" | wc -l      # expect 0 before 1.2
```

## 3. Apply 1.2

Stop the server first: in the terminal running `npm run dev`, press **Ctrl-C**. Then:

```zsh
APP=/Users/someone/Sites/nuzehub-v1; W=/Volumes/Work/Temp/nuzehub-1.2
cd "$APP"
git apply --check "$W/nuzehub-1.2-auto-archive-library.diff" || { echo "STOP: diff does not fit this tree. Paste: git status --short; git log -1 --oneline"; return 1; }
git apply "$W/nuzehub-1.2-auto-archive-library.diff"
git status --short                         # new: article-save*, auto-archive*, library-filter*; modified: brain.tsx, automate.tsx, news.tsx, ...
shasum -a 256 -c "$W/vite-config-before.sha"                                   # vite.config.ts: OK
grep -n 'airhub.local' vite.config.ts                                           # same line(s) as in step 1
grep -E '^NUZEHUB_VAULT(_MODE)?=' .env.local | shasum -a 256 | diff - "$W/vault-env-before.sha" && echo "NUZEHUB_VAULT lines untouched"
npm run typecheck && npm test 2>&1 | grep -E '^ℹ (tests|pass|fail)'
```

Expected: typecheck prints nothing, and the two test blocks report `fail 0` (Grok's run: 200 + 190 passing).

## 4. Restart

```zsh
cd /Users/someone/Sites/nuzehub-v1 && npm run dev
```

Expected `[nuzehub]` lines (paste these only):
- `[nuzehub] trusted devices (…): … + loopback`
- After the page loads in the browser: `[nuzehub] Brain notes and Ideas in the Second Brain vault: <your vault path> (visibility: all)`

The terminal also prints a `Remote API key` line and URLs that contain `?key=`. **Don't copy those.**

## 5. First safe test (two articles at most)

1. Open NuzeHub at airhub.local:8080 and let News load. Then go to **AUT** and click **Auto-save top stories**.
2. Under the score field, the action shows: *"N of M matching loaded stories are at or above 12 now (top score X)"*. Set **Save stories with a News score of at least** to just under the top score so only one or two qualify. Set **Most articles fetched per run** to **2**. Leave **model analysis** unticked and **Brain folder** on **Resources**.
3. Click **Run now**. The notice reads like *"Auto-save: 1 saved with full text, 1 saved as summary only (full text unavailable)."*
4. Check the vault in Terminal (use the same shell as step 2, or set `VAULT` and `vault_counts` again):

```zsh
W=/Volumes/Work/Temp/nuzehub-1.2
ls -lt "$VAULT/30 Resources" | head -5                          # the new notes are on top
grep -rlE --include='*.md' '^tags: .*"auto-saved"' "$VAULT"     # exactly the notes from this test
vault_counts | tee "$W/vault-counts-after.txt"; diff "$W/vault-counts-before.txt" "$W/vault-counts-after.txt"   # only 30 Resources went up, by 1–2
find "$VAULT" -name '*.md' -not -path '*/.brain/*' -exec stat -f '%m %N' {} + | sort -k2 > "$W/vault-mtimes-after.txt"
diff "$W/vault-mtimes-before.txt" "$W/vault-mtimes-after.txt"  # only lines starting with ">" for the new notes; no "<" lines
```

5. Click **Run now** again. The notice should say *"… already in Brain or handled"*. Re-run the `find … > vault-mtimes-after2.txt` line and `diff` it against `vault-mtimes-after.txt`. It should print **nothing**: no duplicates and nothing rewritten.
6. Go to **MEM → Library → Resources**. Clicking a note opens it under its row, and clicking it again closes it. Open **Search and filters** and tick **Auto-saved only**. Only the test notes should show, with *Score N.N*.
7. The rule is **On** and runs every 60 minutes while the desk is open. If you're only testing, switch it **Off** (the chip next to its title). Raise the score or the fetch limit later if you like.

## 6. Rollback (if anything looks wrong)

**a. Remove only the notes the test created.** Do this in the app while 1.2 is still running, so each delete goes through Brain and the file moves to the vault's `.brain/trash`:
- Go to MEM → Library → Search and filters → **Auto-saved only** (and **All folders**). Open each note, click **Delete**, then click **Clear**.
- In AUT, click **Delete automation** on *Auto-save top stories*.
- Check: `grep -rlE --include='*.md' '^tags: .*"auto-saved"' "$VAULT" | wc -l` should print 0.

**b. Revert the code.** Press Ctrl-C in the dev terminal, then:

```zsh
APP=/Users/someone/Sites/nuzehub-v1; W=/Volumes/Work/Temp/nuzehub-1.2
cd "$APP"
git apply -R --check "$W/nuzehub-1.2-auto-archive-library.diff" && git apply -R "$W/nuzehub-1.2-auto-archive-library.diff"
git rev-parse HEAD | diff - "$W/head-before.txt" && echo "HEAD unchanged"
git status --short | diff - "$W/status-before.txt" && echo "working tree back to the pre-1.2 state"
shasum -a 256 -c "$W/vite-config-before.sha"
grep -E '^NUZEHUB_VAULT(_MODE)?=' .env.local | shasum -a 256 | diff - "$W/vault-env-before.sha" && echo "NUZEHUB_VAULT lines untouched"
npm run dev
```

**c. Only if the desk data itself looks wrong** (not expected, because 1.2 doesn't change how `instance.json` is written): stop the server and restore the backups, then start the server again. Restore `vite.config.ts` and `.env.local` only if the checksum checks above failed.

```zsh
cp -p "$W/backup/instance.json.bak" data/instance.json
# cp -p "$W/backup/vite.config.ts.bak" vite.config.ts
# cp -p "$W/backup/env.local.bak" .env.local
```

Afterwards, run `vault_counts` again and compare with `vault-counts-before.txt`. The counts should match. Deleted test notes are in `$VAULT/.brain/trash`, not gone.

When you're done (or if something fails), send Grok the check lines (OK / unchanged / counts diff / `fail 0`) and the `[nuzehub]` lines only.
