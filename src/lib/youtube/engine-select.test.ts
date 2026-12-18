/** Stage B9: NUZEHUB_YT_ENGINE picks the port; unset / empty / brain / anything unknown keeps the 1.3.5 brain adapter.
 * MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveEngine, pickPort, nativeSetExplicitly, BRAIN_REMOVED_NOTICE, UNKNOWN_ENGINE_NOTICE, YT_ENGINE_SETTING } from "./engine-select.ts";

const here = new URL(".", import.meta.url).pathname;

test("resolveEngine (Stage B14): always native; brain and unknown values say so in one notice line, unset and native say nothing", () => {
  assert.equal(YT_ENGINE_SETTING, "NUZEHUB_YT_ENGINE");
  for (const v of [undefined, null, "", "  ", "native", "NATIVE", " Native "]) {
    const r = resolveEngine(v);
    assert.deepEqual([r.engine, r.known, r.notice], ["native", true, null], String(v));
  }
  for (const v of ["brain", "BRAIN", " Brain "]) assert.deepEqual([resolveEngine(v).engine, resolveEngine(v).known, resolveEngine(v).notice], ["native", false, BRAIN_REMOVED_NOTICE], v);
  for (const v of ["nativ", "on", "1", "sb", "yt-dlp"]) assert.deepEqual([resolveEngine(v).engine, resolveEngine(v).known, resolveEngine(v).notice], ["native", false, UNKNOWN_ENGINE_NOTICE], v);
  for (const n of [BRAIN_REMOVED_NOTICE, UNKNOWN_ENGINE_NOTICE]) assert.ok(!n.includes("\n") && n.startsWith("[nuzehub] "), n);
});

test("pickPort: the native factory every time; brain or an unknown value adds exactly one notice line, nothing throws", () => {
  const made: string[] = [];
  const said: string[] = [];
  const native = () => (made.push("native"), "native");
  const say = (l: string) => said.push(l);
  for (const v of [undefined, "", "native", "brain", "garbage"]) assert.equal(pickPort(v, native, say), "native");
  assert.deepEqual(made, ["native", "native", "native", "native", "native"]);
  assert.deepEqual(said, [BRAIN_REMOVED_NOTICE, UNKNOWN_ENGINE_NOTICE]);
});

test("the host scheduler's native mode still needs exactly NUZEHUB_YT_ENGINE=native (unchanged by B14)", () => {
  for (const v of ["native", " NATIVE "]) assert.equal(nativeSetExplicitly(v), true, v);
  for (const v of [undefined, null, "", "brain", "garbage"]) assert.equal(nativeSetExplicitly(v), false, String(v));
});

test("youtube.server.ts wires the port through pickPort with the native factory only, and never writes .env.local", () => {
  const src = readFileSync(here + "../host/youtube.server.ts", "utf8");
  assert.match(src, /pickPort\(\s*envSetting\("NUZEHUB_YT_ENGINE"\),\s*\(\) => createNativeYouTubePort\(/);
  assert.doesNotMatch(src, /brain-adapter|createBrainYouTubePort|youtube\/cli/);
  assert.doesNotMatch(src, /writeFile|appendFile|rename|unlink/, "the host only reads settings");
  assert.doesNotMatch(readFileSync(here + "../host/env-file.ts", "utf8"), /writeFile|appendFile|rename|unlink/, "env-file.ts only reads");
  for (const f of ["native-engine.ts", "native-adapter.ts", "engine-select.ts", "host-scheduler.ts"]) {
    assert.doesNotMatch(readFileSync(here + f, "utf8"), /writeFileSync\([^)]*\.env|appendFileSync\([^)]*\.env/, f + " never writes .env files");
  }
});
