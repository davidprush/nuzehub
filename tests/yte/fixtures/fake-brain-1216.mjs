#!/usr/bin/env node
// Fake `brain` for the 1.2.16 repro: answers `youtube status|list|videos|settings|doctor --json` like Second Brain 1.6.x.
// FAKE_BRAIN_ITEMS = n sends n transcript items from `videos` (published 2099-01-0N, for the page-level boundary test)
// FAKE_BRAIN_LAST_RUN = object (default, the real runs-table row) | live (not a dry run, no errors) | string | null | garbage | nested
// MIT License. Copyright (c) 2026 David P. Rush <davidprush@gmail.com>
const a = process.argv.slice(2);
const sub = a[1] || "";
const mode = process.env.FAKE_BRAIN_LAST_RUN || "object";
const row = { id: 7, kind: "sync", dry_run: 1, started: "2026-12-05T21:14:03Z", finished: "2026-12-05T21:14:41Z", channels: 12, found: 38, queued: 5, errors: 1 };
const lastRun = { object: row, live: { ...row, id: 8, dry_run: 0, errors: 0 }, string: "2026-12-05T21:14:41Z", null: null, garbage: { id: { x: 1 }, kind: [1, 2], dry_run: "maybe", started: { y: 2 }, finished: null, channels: "12", found: { n: 3 }, queued: null, errors: [] }, nested: { ...row, kind: { name: "sync" } } }[mode];
const status = { schema: "sb-youtube-status/1", state_exists: true, paused: false, whisper: false, backfill: "last_n", last_n: 50, channels_watched: 12, channels_removed: 0, playlists_followed: 0, videos: 140, queue_depth: 5, by_status: { done: 130, pending: 5, error: 5 }, by_source: { manual: 12 }, sources: {}, discovery: {}, fetchers: { "yt-dlp": { last_ok: "2026-12-05T21:14:41Z", last_error_class: null, last_count: 3, failures: 0, cooling_down: false } }, instances: {}, by_transcript_source: { manual: 100, auto: 30 }, notes_written: 130, last_run: lastRun, oauth_connected: false, asr: { enabled: false, model: "base", engines: [], queued: 0, running: 0, by_engine: {} }, health: { status: "ok", last_run: "2026-12-05T21:14:41Z", last_success: "2026-12-05T21:14:41Z", fetches_today: 3, fetch_per_day: 0, asr_on: false, reasons: [] } };
const items = Array.from({ length: Number(process.env.FAKE_BRAIN_ITEMS || 0) }, (_, i) => ({ item_id: `v${i + 1}`, video_id: `v${i + 1}`, title: `Talk ${i + 1}`, channel: "Chan", channel_id: "UC1", platform: "youtube", status: "done", origin: "subscribed", published: `2099-01-0${i + 1}`, watch_url: "https://example.invalid/w", segments: [] }));
const out = { status, list: { channels: [], playlists: [] }, videos: { videos: items }, settings: { settings: [] }, doctor: { oauth_connected: false } }[sub];
if (out === undefined) { process.stderr.write(`fake brain: unsupported ${a.join(" ")}\n`); process.exit(2); }
process.stdout.write(JSON.stringify(out) + "\n");
