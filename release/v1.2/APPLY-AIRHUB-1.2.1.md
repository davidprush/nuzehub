# NuzeHub 1.2.1 on AirHub: fix for buttons that do nothing over plain http

**Cause.** At `http://airhub.local:8080` the page is not a "secure context". In that case the browser doesn't provide `crypto.randomUUID`, so making a new id threw `TypeError: crypto.randomUUID is not a function`. That broke three things:
- the Automate template buttons, including **Auto-save top stories**
- automation notices, on every run
- the step that fills in missing automation ids on load

**Fix.** The id helper now uses `crypto.randomUUID` when it exists. Otherwise it builds the same kind of id from `crypto.getRandomValues` (or `Math.random` as a last resort).

Files changed: `src/lib/desk/time.ts`, `src/lib/desk/automate.ts`, a new test `src/lib/desk/uid.test.ts`, and the test list in `package.json`. No vault, `.env.local`, `vite.config.ts` or data changes.

This goes on top of 1.2. Use the same folder, `W=/Volumes/Work/Temp/nuzehub-1.2`. Never use `~/Desktop`. When you send results back, paste only the check lines and `[nuzehub]` lines. Don't paste key lines.

## 1. Fetch and check

```zsh
APP=/Users/someone/Sites/nuzehub-v1
W=/Volumes/Work/Temp/nuzehub-1.2
F=nuzehub-1.2.1-uid-fallback.diff
mkdir -p "$W"
scp "david@botmachine.local:/Users/Shared/GrokProjects/second-brain/nuzehub/live-airhub/$F" "$W/"
scp "david@botmachine.local:/Users/Shared/GrokProjects/second-brain/nuzehub/live-airhub/$F.sha256" "$W/"
cd "$W" && shasum -a 256 -c "$F.sha256"      # must print: nuzehub-1.2.1-uid-fallback.diff: OK
```

## 2. Apply and test

```zsh
APP=/Users/someone/Sites/nuzehub-v1; W=/Volumes/Work/Temp/nuzehub-1.2; F=nuzehub-1.2.1-uid-fallback.diff
cd "$APP"
git status --short > "$W/status-before-1.2.1.txt"
git apply --check "$W/$F" && git apply "$W/$F" && npm run typecheck && npm test 2>&1 | grep -E '^ℹ (tests|pass|fail)'
# If git apply --check prints an error, stop here: 1.2 is probably not applied.
```

Expected: typecheck prints nothing. Tests show `pass 200` / `fail 0` and `pass 192` / `fail 0`.

## 3. Reload

- Vite usually picks up the change on its own, so a restart is optional. If you want one: press Ctrl-C in the dev terminal, then run `npm run dev`.
- Then **hard-reload the Brave tab** at airhub.local:8080: **Cmd-Shift-R**.

## 4. Verify

1. Open the Brave DevTools console with **Cmd-Option-J** so you can watch for errors.
2. Go to **AUT** and click **Auto-save top stories**.
   - A new rule called *Auto-save top stories* is added to the top of the list and opens.
   - The console shows no `crypto.randomUUID` error.
   - If the Notices list is long, the new rule sits below it, so scroll down to it.
3. In that rule, set the score just under the top score shown and set **Most articles fetched per run** to **2**. Click **Run now**.
   - A notice like *"Auto-save: 1 saved with full text …"* appears under Notices.
   - Then follow step 5 of `APPLY-AIRHUB-1.2.md` (check `30 Resources`, run again, confirm no duplicates).
4. Optional: click **Weekday brief** too. It should also add a rule now.
5. Switch the auto-save rule **Off** if you're only testing.

## Rollback

```zsh
APP=/Users/someone/Sites/nuzehub-v1; W=/Volumes/Work/Temp/nuzehub-1.2; F=nuzehub-1.2.1-uid-fallback.diff
cd "$APP"
git apply -R --check "$W/$F" && git apply -R "$W/$F"
git status --short | diff - "$W/status-before-1.2.1.txt" && echo "back to 1.2"
```

Then restart (Ctrl-C, `npm run dev`) and hard-reload the tab. To remove 1.2 as well, follow the rollback in `APPLY-AIRHUB-1.2.md`.
