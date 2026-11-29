import assert from "node:assert/strict";
import { test } from "node:test";
import { noteToItem } from "./notes.ts";
import { matchQuery, parseQuery } from "./query.ts";
import { searchTranscripts } from "./search.ts";
import type { TranscriptItem } from "./types.ts";

function item(partial: Partial<TranscriptItem> & { title: string; video_id: string; text?: string }): TranscriptItem {
  const videoId = partial.video_id;
  const segs = partial.segments ?? [
    {
      idx: 0,
      anchor: "s0000",
      start_ms: 0,
      end_ms: 2000,
      t: 0,
      url: `https://www.youtube.com/watch?v=${videoId}&t=0s`,
      text: partial.text ?? "Welcome to this synthetic demo video.",
    },
  ];
  return {
    item_id: partial.item_id ?? `youtube:${videoId}`,
    platform: partial.platform ?? "youtube",
    video_id: videoId,
    title: partial.title,
    channel: partial.channel ?? "Demo Channel",
    channel_id: partial.channel_id ?? "UCfixtureDemo00000000000",
    published: partial.published ?? "2026-11-14",
    duration_s: partial.duration_s ?? 95,
    watch_url: partial.watch_url ?? `https://www.youtube.com/watch?v=${videoId}`,
    status: partial.status ?? "done",
    transcript_source: partial.transcript_source ?? "yt-dlp-manual",
    language: partial.language ?? "en",
    origin: partial.origin ?? "subscribed",
    tags: partial.tags ?? ["youtube", "transcript"],
    privacy: "local",
    segments: segs,
  };
}

const catalog: TranscriptItem[] = [
  item({
    title: "Demo one: official captions",
    video_id: "vidDemo0001",
    transcript_source: "yt-dlp-manual",
    text: "Welcome to this synthetic demo video.",
    segments: [
      { idx: 0, anchor: "s0000", start_ms: 0, end_ms: 3000, t: 0, url: "https://www.youtube.com/watch?v=vidDemo0001&t=0s", text: "Welcome to this synthetic demo video." },
      { idx: 1, anchor: "s0001", start_ms: 3000, end_ms: 65000, t: 3, url: "https://www.youtube.com/watch?v=vidDemo0001&t=3s", text: "Every line here was written for the offline demo." },
      { idx: 2, anchor: "s0002", start_ms: 65000, end_ms: 70000, t: 65, url: "https://www.youtube.com/watch?v=vidDemo0001&t=65s", text: "This line sits at one minute five seconds." },
    ],
  }),
  item({
    title: "Demo two auto captions",
    video_id: "vidDemo0002",
    transcript_source: "yt-dlp-auto",
    published: "2026-11-10",
    language: "en",
    text: "Auto captions only, still synthetic.",
    origin: "subscribed",
  }),
  item({
    title: "Guest talk, part 1",
    video_id: "vidGuest0001",
    channel: "Guest Channel",
    channel_id: "UCfixtureGuest0000000000",
    origin: "one-off",
    tags: ["youtube", "transcript", "one-off"],
    published: "2026-10-01",
    text: "A boolean search should find this guest phrase.",
  }),
];

test("boolean, phrase and field queries", () => {
  const phrase = parseQuery('"synthetic demo"');
  assert.equal(matchQuery(phrase, { title: "Demo", transcript: "Welcome to this synthetic demo video.", channel: "Demo Channel", tags: [] }), true);
  assert.equal(matchQuery(phrase, { title: "Demo", transcript: "synthetic then demo but not adjacent", channel: "x", tags: [] }), false);
  assert.equal(matchQuery(parseQuery("guest AND phrase"), { title: "Guest talk", transcript: "A boolean search should find this guest phrase.", channel: "Guest Channel", tags: [] }), true);
  assert.equal(matchQuery(parseQuery("guest AND missing"), { title: "Guest talk", transcript: "A boolean search should find this guest phrase.", channel: "Guest Channel", tags: [] }), false);
  assert.equal(matchQuery(parseQuery("demo AND NOT guest"), { title: "Demo one", transcript: "synthetic demo", channel: "Demo Channel", tags: [] }), true);
  assert.equal(matchQuery(parseQuery("title:official"), { title: "Demo one: official captions", transcript: "zzz", channel: "Demo Channel", tags: [] }), true);
  assert.equal(matchQuery(parseQuery("title:official"), { title: "Demo two", transcript: "official mention only in the body", channel: "Demo Channel", tags: [] }), false);
});

test("filters, sort, deep-link anchors and saved-search shape", () => {
  const textHits = searchTranscripts(catalog, { query: "offline demo" });
  assert.equal(textHits[0].item_id, "youtube:vidDemo0001");
  assert.equal(textHits[0].anchor, "s0001");
  assert.match(textHits[0].snippet || "", /offline demo/);

  const channelHits = searchTranscripts(catalog, { channel: "Guest Channel" });
  assert.equal(channelHits.length, 1);
  assert.equal(channelHits[0].video_id, "vidGuest0001");

  const sourceHits = searchTranscripts(catalog, { source: "yt-dlp-auto" });
  assert.equal(sourceHits.length, 1);

  const dated = searchTranscripts(catalog, { dateFrom: "2026-11-01", dateTo: "2026-11-30", sort: "date" });
  assert.deepEqual(dated.map((h) => h.video_id), ["vidDemo0001", "vidDemo0002"]);

  const tagged = searchTranscripts(catalog, { tags: ["one-off"] });
  assert.equal(tagged.length, 1);
  assert.equal(tagged[0].item_id, "youtube:vidGuest0001");

  const orHits = searchTranscripts(catalog, { query: "guest OR official" });
  assert.ok(orHits.some((h) => h.video_id === "vidDemo0001"));
  assert.ok(orHits.some((h) => h.video_id === "vidGuest0001"));
});

test("noteToItem fixtures stay searchable", () => {
  const md = `---\ntitle: Demo one: official captions\nitem_id: "youtube:vidDemo0001"\nvideo_id: vidDemo0001\nplatform: youtube\nchannel: Demo Channel\nchannel_id: UCfixtureDemo00000000000\nwatch_url: "https://www.youtube.com/watch?v=vidDemo0001"\nsource: youtube-transcripts\nprivacy: local\n---\n\n- [00:01:05](https://www.youtube.com/watch?v=vidDemo0001&t=65s) This line sits at one minute five seconds. ^s0002\n`;
  const parsed = noteToItem(md)!;
  const hits = searchTranscripts([parsed], { query: "minute five" });
  assert.equal(hits[0].anchor, "s0002");
});
