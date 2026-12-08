// MIT License. Copyright (c) 2026 David P. Rush <davidprush@gmail.com>
// 1.2.16: the "Open Ops" recovery button rewrites only the saved view in the persisted desk state.
import assert from "node:assert/strict";
import { test } from "node:test";
import { resetSavedView } from "./saved-view.ts";

function fake(initial: Record<string, string>) {
  const data = { ...initial };
  return { data, getItem: (k: string) => (k in data ? data[k]! : null), setItem: (k: string, v: string) => void (data[k] = v) };
}

test("resetSavedView sets only state.view to ops and keeps everything else", () => {
  const s = fake({ nuzehub: JSON.stringify({ state: { view: "transcripts", ideas: [1, 2], prefs: { a: 1 } }, version: 12 }) });
  assert.equal(resetSavedView(s), true);
  const saved = JSON.parse(s.data.nuzehub!);
  assert.equal(saved.state.view, "ops");
  assert.deepEqual(saved.state.ideas, [1, 2]);
  assert.deepEqual(saved.state.prefs, { a: 1 });
  assert.equal(saved.version, 12);
});

test("resetSavedView leaves missing, unreadable and odd storage alone", () => {
  assert.equal(resetSavedView(null), false);
  assert.equal(resetSavedView(fake({})), false);
  const junk = fake({ nuzehub: "{not json" });
  assert.equal(resetSavedView(junk), false);
  assert.equal(junk.data.nuzehub, "{not json");
  const bare = fake({ nuzehub: JSON.stringify({ version: 12 }) });
  assert.equal(resetSavedView(bare), false);
  const arr = fake({ nuzehub: "[1]" });
  assert.equal(resetSavedView(arr), false);
});
