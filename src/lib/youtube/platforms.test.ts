import assert from "node:assert/strict";
import { test } from "node:test";
import { getPlatform, listPlatforms, parseAny, rumble, youtube } from "./platforms.ts";

test("youtube watch URLs carry an optional &t= offset", () => {
  assert.equal(youtube.watchUrl("vidDemo0001"), "https://www.youtube.com/watch?v=vidDemo0001");
  assert.equal(youtube.watchUrl("vidDemo0001", 65), "https://www.youtube.com/watch?v=vidDemo0001&t=65s");
});

test("youtube parse accepts watch, short, channel, handle and playlist refs", () => {
  assert.deepEqual(youtube.parse("https://www.youtube.com/watch?v=vidDemo0001"), { kind: "video", platform: "youtube", id: "vidDemo0001" });
  assert.deepEqual(youtube.parse("https://youtu.be/vidDemo0001"), { kind: "video", platform: "youtube", id: "vidDemo0001" });
  assert.deepEqual(youtube.parse("UCfixtureDemo00000000000"), { kind: "channel", platform: "youtube", id: "UCfixtureDemo00000000000" });
  assert.deepEqual(youtube.parse("@DemoChannel"), { kind: "channel", platform: "youtube", id: "@DemoChannel" });
  assert.deepEqual(youtube.parse("https://www.youtube.com/playlist?list=PLfixtureDemo000001"), {
    kind: "playlist",
    platform: "youtube",
    id: "PLfixtureDemo000001",
  });
});

test("parseAny is platform-pluggable and lists Rumble as a registered stub", () => {
  assert.equal(getPlatform("youtube").label, "YouTube");
  assert.equal(getPlatform("rumble").id, "rumble");
  assert.ok(listPlatforms().some((p) => p.id === "rumble"));
  assert.equal(parseAny("https://rumble.com/c/fixture").kind, "channel");
  assert.equal(parseAny("https://rumble.com/c/fixture").platform, "rumble");
  assert.equal(rumble.watchUrl("vfixture", 12), "https://rumble.com/vfixture?t=12");
});
