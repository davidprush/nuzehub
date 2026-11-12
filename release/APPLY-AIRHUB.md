# NuzeHub v1.1 on AirHub: Second Brain vault + in-app search (zsh / Ghostty)

Patch: nuzehub-vault-search.diff (sha256 26f483934231c2dcd9e8962123390eaf3f65fd8f366ed83feb92b9b11f224dc9)
Applies on top of trusted-devices + startup-links. It does not touch vite.config.ts (allowedHosts stays) or .env.local.

```zsh
W=/Volumes/Work/Temp/nuzehub-v1.1
mkdir -p $W
scp grokbot@192.0.2.92:/Users/Shared/GrokProjects/second-brain/nuzehub/live-airhub/nuzehub-vault-search.diff $W/
shasum -a 256 $W/nuzehub-vault-search.diff        # must start 26f48393

cd ~/Sites/nuzehub-v1
cp -p data/instance.json $W/instance.json.bak && chmod 600 $W/instance.json.bak
cp -p .env.local $W/env.local.bak
cp -p vite.config.ts $W/vite.config.ts.bak

git apply --check $W/nuzehub-vault-search.diff && git apply $W/nuzehub-vault-search.diff
grep -n 'airhub.local' vite.config.ts             # allowedHosts line still there

grep -q '^NUZEHUB_VAULT=' .env.local || printf '\nNUZEHUB_VAULT=/Volumes/Work/SecondBrain\nNUZEHUB_VAULT_MODE=all\n' >> .env.local
grep -n '^NUZEHUB_' .env.local                     # TRUSTED_IPS unchanged + the two new lines
ls /Volumes/Work/SecondBrain                       # 00 Inbox … 40 Archives present (Work SSD mounted)

npm run typecheck && npm test
# Stop the running dev server (Ctrl-C in its tab), then:
npm run dev
```

Expected in the dev terminal at the first page load:
`[nuzehub] Brain notes and Ideas in the Second Brain vault: /Volumes/Work/SecondBrain (visibility: all)`
and, only if some notes/ideas existed only in instance.json, `[nuzehub] moved N note(s) and M idea(s) …`.

Undo: `git apply -R $W/nuzehub-vault-search.diff`, remove the two NUZEHUB_VAULT lines, restore
`$W/instance.json.bak` to data/instance.json if needed, restart `npm run dev`.
