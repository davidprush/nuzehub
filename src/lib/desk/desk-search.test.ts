import { test } from "node:test";
import assert from "node:assert/strict";
import { searchDesk } from "./desk-search.ts";
import { targetKey } from "./nav-intent.ts";

const story = { id: "s1", title: "Fed holds rates", summary: "The central bank", url: "https://example.com/fed" };
const link = { id: "l1", title: "Fed explainer video", url: "https://youtube.com/watch?v=x", note: "", author: "" };

test("search: news and saved-link hits open the item inside NuzeHub, never the outside URL", () => {
  const hits = searchDesk("fed", [story], [], [], [], [], [], [link], "");
  const news = hits.find((hit) => hit.kind === "News")!;
  const saved = hits.find((hit) => hit.kind === "Link")!;
  assert.deepEqual(news.target, { view: "news", storyId: "s1", url: "https://example.com/fed", title: "Fed holds rates" });
  assert.equal(news.view, "news");
  assert.deepEqual(saved.target, { view: "history", linkId: "l1" });
  assert.equal(targetKey(saved.target!), "history:link:l1");
  for (const hit of hits) {
    assert.ok(!("href" in hit), `${hit.id} has no external href`);
    assert.ok(hit.view || hit.target, `${hit.id} opens a NuzeHub page`);
  }
});

test("search: every kind of hit routes in-app", () => {
  const hits = searchDesk(
    "alpha",
    [{ ...story, title: "Alpha story" }],
    [{ id: "t1", title: "Alpha task", notes: "" }],
    [{ id: "e1", title: "Alpha event" }],
    [{ id: "i1", title: "Alpha idea", body: "" }],
    ["ALPHA"],
    [{ id: "n1", title: "Alpha note", body: "" }],
    [{ ...link, title: "Alpha link" }],
    "",
  );
  assert.equal(hits.length, 7);
  assert.ok(hits.every((hit) => !("href" in hit) && (hit.view || hit.target)));
  assert.deepEqual(hits.find((hit) => hit.kind === "Idea")!.target, { view: "ideas", ideaId: "i1" });
  assert.equal(targetKey({ view: "ideas", ideaId: "i1" }), "ideas:i1");
});

test("search: short queries and no match return nothing", () => {
  assert.deepEqual(searchDesk("f", [story], [], [], [], [], [], [], ""), []);
  assert.deepEqual(searchDesk("zzz", [story], [], [], [], [], [], [link], ""), []);
});

test("search: transcript hits jump to the matching ^sNNNN anchor inside NuzeHub", () => {
  const hits = searchDesk(
    "offline demo",
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    "",
    [
      {
        itemId: "youtube:vidDemo0001",
        title: "Demo one: official captions",
        body: "Welcome to this synthetic demo video. Every line here was written for the offline demo.",
        channel: "Demo Channel",
        segments: [
          { anchor: "s0000", text: "Welcome to this synthetic demo video." },
          { anchor: "s0001", text: "Every line here was written for the offline demo." },
        ],
      },
    ],
  );
  const hit = hits.find((row) => row.kind === "Transcript");
  assert.ok(hit);
  assert.equal(hit!.view, "transcripts");
  assert.deepEqual(hit!.target, { view: "transcripts", itemId: "youtube:vidDemo0001", anchor: "s0001" });
  assert.equal(targetKey(hit!.target!), "transcripts:youtube:vidDemo0001:s0001");
});
