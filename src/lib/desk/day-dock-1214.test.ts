import { test } from "node:test";
import assert from "node:assert/strict";
import { dayDockTasks } from "./day-dock.ts";

test("two open tasks: the first and +1 more, never a hidden second task", () => {
  const out = dayDockTasks([{ title: "File taxes", done: false }, { title: "Call Sam", done: false }]);
  assert.deepEqual([out.done, out.total, out.first, out.more], [0, 2, "File taxes", 1]);
  assert.deepEqual(out.titles, ["File taxes", "Call Sam"]);
});

test("done tasks count but are not listed", () => {
  const out = dayDockTasks([{ title: "a", done: true }, { title: "b", done: false }]);
  assert.deepEqual([out.done, out.total, out.first, out.more], [1, 2, "b", 0]);
});

test("all clear", () => {
  const out = dayDockTasks([]);
  assert.deepEqual([out.done, out.total, out.first, out.more], [0, 0, null, 0]);
});
