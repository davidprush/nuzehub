import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isYoutubeNote, noteToItem, parseSegments, splitFrontMatter } from "./notes.ts";

const SAMPLE = join(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/youtube-notes/sample-note.md");

const SAMPLE_TEXT = `---
id: 01M8JJ6FYBEHNYZ80D3HCJ3YBE
title: "Demo one: official captions"
tags: ["youtube", "transcript"]
privacy: local
source: youtube-transcripts
url: "https://www.youtube.com/watch?v=vidDemo0001"
captions: manual
channel: Demo Channel
channel_id: UCfixtureDemo00000000000
duration: "01:35"
item_id: "youtube:vidDemo0001"
language: en
origin: subscribed
platform: youtube
published: 2026-11-14
segments: 3
transcript_source: yt-dlp-manual
video_id: vidDemo0001
watch_url: "https://www.youtube.com/watch?v=vidDemo0001"
---

# Demo one: official captions

**[▶ Watch on YouTube](https://www.youtube.com/watch?v=vidDemo0001)** · Demo Channel · 01:35

## Transcript

- [00:00:00](https://www.youtube.com/watch?v=vidDemo0001&t=0s) Welcome to this synthetic demo video. ^s0000
- [00:00:03](https://www.youtube.com/watch?v=vidDemo0001&t=3s) Every line here was written for the offline demo. ^s0001
- [00:01:05](https://www.youtube.com/watch?v=vidDemo0001&t=65s) This line sits at one minute five seconds. ^s0002
`;

test("sample fixture note parses front matter, watch_url, anchors and &t= links", () => {
  const disk = readFileSync(SAMPLE, "utf8");
  const item = noteToItem(disk, "30 Resources/YouTube/Demo Channel/Demo one official captions.md");
  assert.ok(item);
  assert.equal(item!.item_id, "youtube:vidDemo0001");
  assert.equal(item!.platform, "youtube");
  assert.equal(item!.privacy, "local");
  assert.equal(item!.watch_url, "https://www.youtube.com/watch?v=vidDemo0001");
  assert.equal(item!.transcript_source, "yt-dlp-manual");
  assert.equal(item!.segments.length, 3);
  assert.equal(item!.segments[2].anchor, "s0002");
  assert.equal(item!.segments[2].t, 65);
  assert.equal(item!.segments[2].url, "https://www.youtube.com/watch?v=vidDemo0001&t=65s");
  assert.equal(item!.duration_s, 95);
});

test("inline sample matches the on-disk fixture shape", () => {
  const { meta } = splitFrontMatter(SAMPLE_TEXT);
  assert.equal(isYoutubeNote(meta), true);
  const item = noteToItem(SAMPLE_TEXT)!;
  assert.equal(item.segments[1].text, "Every line here was written for the offline demo.");
  assert.equal(parseSegments(SAMPLE_TEXT, item.watch_url).length, 3);
});

test("channel MOCs without video_id are not transcript items", () => {
  const text = `---\ntitle: Demo Channel\nplatform: youtube\nchannel_id: UCfixtureDemo00000000000\nprivacy: local\n---\n\n# Demo Channel\n`;
  assert.equal(noteToItem(text, "30 Resources/YouTube/Demo Channel/Demo Channel.md"), null);
});
