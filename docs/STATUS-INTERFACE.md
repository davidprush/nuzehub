# NuzeHub status interface: `nuzehub health --json` (ops-health/1)

Stage E1 of the modular plan. This is the one contract between NuzeHub and anything that watches it (Ops Centre today, any other tool tomorrow).
NuzeHub works the same with nothing watching it; nothing here is needed to run NuzeHub, and NuzeHub never imports the watcher.

```
nuzehub health            one human line (unchanged)
nuzehub health --json     one ops-health/1 object on stdout, one line, strictly under 4096 bytes (MAX_BYTES = 4096)
```

Exit code: `0` with a payload; `2` and empty stdout when `NUZEHUB_OPS_HOST` is unset or not `airhub | alphapro | airclient`; `64` for a bad
command line. The YouTube fields below never change an exit code.

## 1. The ops-health/1 contract

The object is a valid `ops-health/1` document as Ops Centre's `ops_core` defines it (JSON Schema `ops-health-1.json`, **`additionalProperties: false`
at the top level**). That is why the YouTube status is carried in the schema's own extension points (`counters`, `storage`, `last_run`) and is
**not** a new top-level key: a top-level `youtube` key makes Ops Centre mark the whole payload `invalid-health`. The same schema file ships in every
Ops Centre release from 0.13.10 to 0.14.5 (identical bytes), so these fields are stable across them.

### Existing fields (since 1.2.2, unchanged by E1, in this order)

| field | type | meaning |
|---|---|---|
| `schema` | `"ops-health/1"` | |
| `app` | `"nuzehub"` | |
| `version` | string | the NuzeHub version (for example `1.3.5`) |
| `host` | `airhub \| alphapro \| airclient` | from `NUZEHUB_OPS_HOST` |
| `checked_at` | UTC timestamp | |
| `status` | `ok \| warn \| down \| unknown` | worst of the checks below; **the YouTube fields never change it** |
| `summary` | string, at most 80 characters | the same line as `nuzehub health` |
| `theme` | `{ id, source }` | |
| `resources` | `{ swap_used_mb, swap_guard, rss_mb }` | |
| `models` | `{ ollama }` | |
| `checks` | array of `{ id, status, detail? }` | `web`, `ollama`, `swap`, `desk` |
| `counters` | integers and booleans | `feeds`, `feeds_total`, `feeds_enabled`, `web_ok`, `ollama_ok`, `listening` |
| `storage` | slugs | `listen`, `desk` |

### YouTube status fields (added by E1, additive)

Logically this is a `youtube` block. On the wire it is flattened into the three extension points, with a `yt_` prefix:

| logical field | wire field | type | meaning |
|---|---|---|---|
| `youtube.engine` | `storage.yt_engine` | `brain \| native` | the engine this process uses: always `native` since B14 (the brain engine was removed); `brain` stays in the enum only for older releases |
| `youtube.initialized` | `counters.yt_initialized` | boolean | `data/youtube/state.sqlite` exists and holds the YouTube tables |
| (state of the read) | `storage.yt_state` | `ok \| not-initialized \| unreadable` | `unreadable`: the file exists but could not be read safely this time (see section 3) |
| `youtube.queue.pending` | `counters.yt_queue_pending` | integer | videos in `pending`, `retry`, `asr-queued` |
| `youtube.queue.running` | `counters.yt_queue_running` | integer | videos in `asr-running` |
| `youtube.queue.failed` | `counters.yt_queue_failed` | integer | videos in `error`, `no-captions`, `restricted` (ended without a transcript) |
| `youtube.queue.done` | `counters.yt_queue_done` | integer | videos in `done` |
| `youtube.cooldown.active` | `counters.yt_cooldown_active` | boolean | at least one method, the chain or a source is on hold right now |
| `youtube.cooldown.methods` | `counters.yt_cooldown_methods` | integer | how many are on hold (a count, never their names) |
| `youtube.cooldown.until` | `counters.yt_cooldown_until` | integer | when the last hold ends, UTC epoch seconds; `0` when nothing is on hold |
| `youtube.last_run.at` | `last_run.at` | UTC timestamp | when the latest run finished (or started, while it still runs); the top-level `last_run` is left out when there is no run |
| `youtube.last_run.status` | `last_run.status` | `ok \| warn \| down \| unknown` | `ok`/`shadow` runs are `ok`, `errors` is `warn`, `error`/`failed` is `down`, `running` or anything else is `unknown` |
| (run detail) | `storage.yt_last_status` | slug | the run's own status (`ok`, `errors`, `running`, `shadow`, ...), or `none` |
| `youtube.last_run.found` / `queued` / `errors` / `notes` | `counters.yt_last_found` / `yt_last_queued` / `yt_last_errors` / `yt_last_notes` | integer | counts of the latest run; `0` when there is none |
| `youtube.last_run.dry_run` | `counters.yt_last_dry_run` | boolean | the latest run was a dry or shadow run |

All `counters.yt_*` and `storage.yt_*` fields are always present once E1 is installed (a fixed key set, so the size cannot increase with the data).
With nothing initialised: `yt_initialized=false`, `yt_state="not-initialized"`, all counts `0`, `yt_last_status="none"`, no `last_run`.

Notes for readers of the payload:

- `yt_engine` reports the environment of the `nuzehub` command itself. The command never reads `.env` files (see section 3), so a value set only in `.env.local`
  is not seen; set it in the environment the command runs in (for example the LaunchAgent environment) if the watcher must see `native`.
- Counters are capped at 999,999,999. Every number is therefore at most nine digits and the object has a bounded size.
- An old NuzeHub without these fields is still valid; a reader treats a missing `yt_*` field as "not reported".

## 2. Size

The payload is serialised on one line and must be **less than 4096 bytes**. The YouTube fields add a fixed key set with capped numbers (about 0.6 KB), so a
queue of ten thousand or ten million videos reads exactly as small as an empty one. If a payload ever reaches 4096 bytes, `nuzehub health --json`
prints the standard small `unknown` / `invalid-health` payload (`detail: "oversized"`) instead of a partial one.

## 3. Privacy and safety guarantees

- **Nothing identifying is emitted**: no video id, title, channel, URL, error text, method name, token, key, local path, IP address, MAC or hostname. Only
  counts, booleans, fixed slugs and UTC timestamps. The last-line check in `serialize()` (`leaks()`) refuses a payload that contains anything key-, address- or path-like and
  prints the `unknown` / `invalid-health` payload (`detail: "redacted"`) instead.
- **Read-only, creates nothing**: the YouTube fields read `data/youtube/state.sqlite` through a read-only connection; they never create the file, a folder, a
  `-wal` or a `-shm` file, never migrate, repair or checkpoint. When no WAL is pending the file is opened `immutable` (nothing else is touched). When a live writer holds a WAL,
  the writer's own files are read. When a WAL exists without its `-shm`, reading would have to create a file, so the state is reported `unreadable` for that call.
- **Degrades, never fails**: no database, an empty file, a corrupt file, a newer or older schema, a missing table or a missing `node:sqlite` all give a valid payload
  (`not-initialized` or `unreadable`, zero counts). They never change `status`, `summary`, the checks or the exit code.
- **No `.env`, no network, no listening socket**: the command reads `data/instance.json`, `data/youtube/state.sqlite` and the process environment only, and probes 127.0.0.1 as before.
- **Independent**: the YouTube part is its own module (`bin/nuzehub-youtube.mjs`, interface `readYoutube(root, env, nowMs)` and `youtubeFields(status)`). If that file is missing or throws,
  `nuzehub health --json` prints exactly the pre-E1 payload.

## 4. Verifying it

```
node --test scripts/nuzehub-health-e1.test.mjs
```

The test checks every rule above, including the payload against Ops Centre's own `ops_core` health parser when it is available on the machine (it is skipped, never
failed, where Ops Centre is not installed).
