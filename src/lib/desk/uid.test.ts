import { test } from "node:test";
import assert from "node:assert/strict";
import { uid } from "./time.ts";
import { readAutomations } from "./automate.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Plain-http LAN pages (http://airhub.local:8080) are not a secure context: crypto.randomUUID is undefined.
function withoutRandomUUID(run: () => void, alsoNoGetRandomValues = false) {
  const c = globalThis.crypto;
  const original = c.randomUUID;
  const originalGrv = c.getRandomValues;
  Object.defineProperty(c, "randomUUID", { value: undefined, configurable: true, writable: true });
  if (alsoNoGetRandomValues) Object.defineProperty(c, "getRandomValues", { value: undefined, configurable: true, writable: true });
  try {
    run();
  } finally {
    Object.defineProperty(c, "randomUUID", { value: original, configurable: true, writable: true });
    Object.defineProperty(c, "getRandomValues", { value: originalGrv, configurable: true, writable: true });
  }
}

test("uid: UUID-shaped and unique without crypto.randomUUID (insecure context)", () => {
  withoutRandomUUID(() => {
    const ids = Array.from({ length: 500 }, () => uid());
    for (const id of ids) assert.match(id, UUID);
    assert.equal(new Set(ids).size, ids.length);
  });
  withoutRandomUUID(() => {
    const ids = Array.from({ length: 200 }, () => uid());
    for (const id of ids) assert.match(id, UUID);
    assert.equal(new Set(ids).size, ids.length);
  }, true);
  assert.match(uid(), UUID);
});

test("readAutomations fills missing rule and action ids without crypto.randomUUID", () => {
  withoutRandomUUID(() => {
    const rules = readAutomations([
      { name: "Old rule", actions: [{ kind: "breaking-news" }, { kind: "auto-archive" }] },
      { name: "Another", actions: [{ kind: "reminder", message: "x" }] },
    ]);
    assert.equal(rules.length, 2);
    const ids = [...rules.map((r) => r.id), ...rules.flatMap((r) => r.actions.map((a) => a.id))];
    for (const id of ids) assert.match(id, UUID);
    assert.equal(new Set(ids).size, ids.length);
  });
});
