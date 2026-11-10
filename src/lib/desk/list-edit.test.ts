import { test } from "node:test";
import assert from "node:assert/strict";
import { addSource, addTopic, listId } from "./list-edit.ts";

const topics = [
  { id: "a", name: "Markets", weight: 6 },
  { id: "b", name: "Energy", weight: 4 },
];

test("addTopic appends a new topic with a fresh id and weight 5", () => {
  const result = addTopic(topics, "  Space   launches ", () => "new-id");
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.list.length, 3);
  assert.equal(result.index, 2);
  assert.deepEqual(result.list[2], { id: "new-id", name: "Space launches", weight: 5 });
  assert.equal(topics.length, 2, "input is not mutated");
});

test("addTopic refuses empty names and duplicates", () => {
  assert.equal(addTopic(topics, "   ").ok, false);
  const dup = addTopic(topics, "markets");
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.match(dup.error, /already listed/);
});

test("listId works without crypto.randomUUID (plain-http LAN address)", () => {
  const original = globalThis.crypto.randomUUID;
  try {
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true, writable: true });
    const a = listId();
    const b = listId();
    assert.ok(a.length > 6);
    assert.notEqual(a, b);
  } finally {
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: original, configurable: true, writable: true });
  }
  assert.match(listId(), /^[0-9a-f-]{36}$/);
});

test("addSource requires https and names by host", () => {
  const ok = addSource([], "", "https://example.com/feed.xml", () => "s1");
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.list[0], { id: "s1", name: "example.com", url: "https://example.com/feed.xml", enabled: true });
  assert.equal(addSource([], "x", "http://example.com/feed").ok, false);
  assert.equal(addSource([], "x", "not a url").ok, false);
  if (ok.ok) assert.equal(addSource(ok.list, "again", "https://example.com/feed.xml").ok, false);
});
