import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { patchRequestAbort } from "./patch-request-abort.mjs";

test("a closed request is not reported as an unhandled 500", () => {
  const require = createRequire(import.meta.url);
  const file = join(dirname(require.resolve("@tanstack/start-server-core/package.json")), "dist/esm/request-response.js");
  assert.equal(patchRequestAbort(), false);
  const source = readFileSync(file, "utf8");
  assert.match(source, /ECONNRESET/);
  assert.match(source, /status: 499/);
  const abort = source.indexOf("function isRequestAbort");
  const handler = source.indexOf("function handleResponseError");
  assert.ok(abort > 0);
  assert.ok(handler > abort);
});
