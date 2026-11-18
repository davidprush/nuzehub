# NuzeHub Wikipedia Library panel (nuzehub-wiki-panel.diff)

Applies to: live AirHub NuzeHub at $HOME/Sites/nuzehub-v1 = NuzeHub 1.2.1 + nuzehub-1.3-model-fallback + nuzehub-1.5-ollama-probe-fix + nuzehub-wiki-library-ranking + nuzehub-wiki-ranking-2 (working-tree changes, as applied by wiki-apply-final). Needs the Second Brain CLI at $HOME/dev/second-brain/bin/brain (wiki-library + ranking-2 + replica 1.0). No Second Brain change.

## What changes

- **Brain → Wikipedia** (new chip next to Model): search the Second Brain Wikipedia library and get ranked
  results with highlighted snippets. Open an article to read it in place. Mentions of other articles in the
  library become links: a click opens that article in the panel, Back walks the trail, and Cmd-click opens
  wikipedia.org. The last search and the open article stay put while you move between panes and pages.
- **Cite** writes a citation into the note picked under "Cite in": a short excerpt (your selection in the
  reader if there is one, otherwise the lead), then the title, the link and the CC BY-SA 4.0 attribution.
  Citing the same article twice does not repeat it. **Save to Brain** saves the article as a Markdown note
  in Resources (tag `wikipedia`) through the same `capture()` path the top-story auto-save uses, without
  leaving the reader. Saving it again finds the existing note.
- **Related in Wikipedia**: a new button on every News story and in the note editor looks up the named
  things in the title and summary (plus the title's keywords) and lists matching articles.
- The panel shows the library's source and freshness from `brain wiki status` (for example *AirHub primary
  · current · N articles*). If the library is unavailable (no database, the CLI missing, a timeout), the
  panel says so, keeps no stale results, and nothing is written to the log.
- Everything goes through the Second Brain CLI on the NuzeHub host (`brain --json wiki search|show`,
  `brain wiki status`), so the Second Brain's ranking, rerank v2 and source choice apply unchanged. There is no
  second index. To link mentions, the panel only does a read-only title lookup in the same database. The new
  server functions use the same host / trusted-device / key check as the rest of NuzeHub; the browser never
  calls the CLI. No model calls are made, so model selection (Ollama first) is unchanged.
- Search, read and Related always answer from the library the status line names. NuzeHub reads `brain wiki
  status` first. If that names a database file that is not there, the panel says the library is unavailable and
  doesn't call search. Otherwise every row the CLI returns must be in that file (same rowid, Wikipedia id and
  title), or nothing is shown. This works around a Second Brain bug: when the library it names is missing,
  `brain wiki search` / `show` quietly answer from its built-in default library
  (`/Volumes/Work/SecondBrain-data/wiki/wikipedia.sqlite`) instead of failing.
- Settings (optional): `NUZEHUB_BRAIN_BIN` (default `$SB_REPO/bin/brain`, else `~/dev/second-brain/bin/brain`),
  `NUZEHUB_WIKI_DB` (passed to the CLI as `SB_WIKI_DB`; unset by default, so the Second Brain decides).
- Tests: `src/lib/brain/wiki-panel.test.ts` (in `npm test`). Its two live tests, the click path and the
  default-library regression with a decoy library, run against a synthetic library when `NUZEHUB_TEST_SB_REPO`
  points at a Second Brain checkout. They are fully isolated: temp HOME, every SB_* variable cleared or pointed
  into a temp dir, and Second Brain's built-in default path redirected by a test launcher, so they can't reach
  /Volumes/Work or ~/SecondBrain-data.
  `scripts/wiki-panel-fixture.py` builds the 13-article synthetic library, and `scripts/wiki-panel-clickpath.mjs`
  walks the whole click path in headless Chrome against a running NuzeHub.

## Files

- New: `src/components/brain/wiki-pane.tsx` (the panel), `src/lib/brain/wiki-panel.ts` (status parsing, snippets,
  links, citations, related queries), `src/lib/brain/wiki-panel.server.ts` (CLI calls on the host, read-only title
  lookup), `src/lib/host/wiki-api.ts` (server functions behind the existing host / trusted-device / key check),
  `src/lib/brain/wiki-panel.test.ts`, `scripts/wiki-panel-fixture.py`, `scripts/wiki-panel-clickpath.mjs`.
- Changed: `src/components/brain/brain.tsx` (Wikipedia chip, Related button in the note editor, Cite / Save
  wiring), `src/components/desk/news.tsx` (Related in Wikipedia button on stories), `src/lib/desk/ui-store.ts`
  (session-only hand-off from a story to the panel), `package.json` (the new test file in `npm test`).
- Not changed: Second Brain ranking / rerank v2, the existing wiki context for answers, model selection
  (Ollama first, LM Studio fallback), auth and exposure rules, any other feature.

## Undo

`git -C $HOME/Sites/nuzehub-v1 apply -R /Volumes/Work/Temp/nuzehub-wiki-panel/nuzehub-wiki-panel.diff`, then
`launchctl kickstart -k gui/$UID/net.secondbrain.nuzehub`.

## Second Brain bug (not changed here; for the Second Brain bot)

`brainlib/wiki.py` (replica 1.0.1): `search()` only refuses when `pick_source()` says "missing" **and**
`db_path()` (SB_WIKI_DB, else the hard-coded `wikibuild.DEFAULT_DB`) is not a file, and `open_db()` (used by
search and `show`) falls back to `db_path()` whenever the picked source's file is not there. For the AirHub
primary role `pick_source()` always returns kind "local" with `SB_WIKI_PRIMARY`'s path, even when that file
is missing. So with the primary missing and the default library present, search and show answer from
`/Volumes/Work/SecondBrain-data/wiki/wikipedia.sqlite` while `brain wiki status` names the other file and
reports "on (? articles, AirHub primary <missing path>, …)". On a replica machine with no replica and AirHub
unreachable, the same fallback serves whatever is at the default path. Suggested fix: when a source path was
picked, open only that path and raise WikiError if it is missing; status should say "off" when that file is
missing.
