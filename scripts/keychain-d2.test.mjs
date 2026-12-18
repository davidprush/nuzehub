// D2 (Decision 7) Keychain tests. Every case runs in a child process with a FAKE `security` binary first on PATH
// (it keeps entries in a JSON file and logs every call). The real macOS login Keychain is never touched:
// each case checks the binary used is the fake one found first on PATH, never /usr/bin/security.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Lives in scripts/ so the existing npm test glob ('scripts/**/*.test.mjs') runs it without touching package.json.
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "host");
const MODULE = pathToFileURL(path.join(HERE, "keychain.server.ts")).href;
const IDS = ["alphavantage","finnhub","twelvedata","polygon","xweather_id","xweather_secret","grok","openai","anthropic"];

const FAKE = "#!/usr/bin/env node\n// Fake macOS security(1) for NuzeHub tests. Entries live in $FAKE_KC_STORE (JSON); every call is logged to $FAKE_KC_LOG.\nconst fs = require(\"node:fs\");\nconst store = process.env.FAKE_KC_STORE, log = process.env.FAKE_KC_LOG;\nconst load = () => (fs.existsSync(store) ? JSON.parse(fs.readFileSync(store, \"utf8\")) : {});\nconst save = (d) => fs.writeFileSync(store, JSON.stringify(d, null, 1));\nconst opt = (a, f) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : undefined; };\nfunction run(a) {\n  const cmd = a[0], s = opt(a, \"-s\"), acct = opt(a, \"-a\"), id = s + \"/\" + acct, d = load();\n  fs.appendFileSync(log, cmd + \" \" + id + \"\\n\");\n  if (cmd === \"find-generic-password\") { if (!(id in d)) { process.exitCode = 44; return; } process.stdout.write(d[id] + \"\\n\"); return; }\n  if (cmd === \"add-generic-password\") { d[id] = opt(a, \"-w\"); save(d); return; }\n  if (cmd === \"delete-generic-password\") { if (!(id in d)) { process.exitCode = 44; return; } delete d[id]; save(d); return; }\n  process.exitCode = 2;\n}\nconst argv = process.argv.slice(2);\nif (argv[0] === \"-i\") {\n  for (const line of fs.readFileSync(0, \"utf8\").split(\"\\n\")) if (line.trim()) run(line.trim().split(/\\s+/).map((w) => w.replace(/^\"|\"$/g, \"\")));\n} else run(argv);\n";

function fixture(seed = {}, files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "nz-kc-"));
  const bin = path.join(dir, "fakebin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "security"), FAKE);
  chmodSync(path.join(bin, "security"), 0o755);
  const store = path.join(dir, "kc.json");
  writeFileSync(store, JSON.stringify(seed, null, 1));
  const log = path.join(dir, "calls.log");
  writeFileSync(log, "");
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return { dir, bin, store, log };
}

/** The security binary found first on PATH (must be the fake one). */
function onPath(PATH) {
  for (const d of PATH.split(":")) {
    const p = path.join(d, "security");
    if (d && existsSync(p)) return p;
  }
  return "";
}

/** Run body (code using kc = the keychain module) in a fresh process with its own env and cwd; returns its JSON result. */
function child(fx, env, body) {
  const PATH = fx.bin + ":" + path.dirname(process.execPath) + ":/usr/bin:/bin";
  const bin = onPath(PATH);
  assert.equal(bin, path.join(fx.bin, "security"), "the fake security is first on PATH");
  assert.notEqual(bin, "/usr/bin/security");
  const base = { PATH, HOME: fx.dir, FAKE_KC_STORE: fx.store, FAKE_KC_LOG: fx.log, NUZEHUB_TEST_SECURITY_BIN: bin };
  const code = "const kc = await import(" + JSON.stringify(MODULE) + "); const out = await (async () => { " + body + " })(); process.stdout.write(JSON.stringify(out));";
  const out = execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", code], { cwd: fx.dir, env: { ...base, ...env }, encoding: "utf8" });
  return JSON.parse(out || "null");
}

const calls = (fx) => readFileSync(fx.log, "utf8").split("\n").filter(Boolean);
const store = (fx) => JSON.parse(readFileSync(fx.store, "utf8"));
const writes = (fx) => calls(fx).filter((c) => !c.startsWith("find-generic-password"));
const ids = JSON.stringify(IDS);

test("D2 case 1, fresh Keychain: default service nuzehub, writes go to nuzehub, status reports nuzehub", () => {
  const fx = fixture();
  const r = child(fx, { NUZEHUB_KEYCHAIN: "1" },
    "const before = kc.keychainState(" + ids + ", {}); kc.kcSet('grok', 'xai-test-key-1234'); const look = kc.kcLookup('grok');" +
    "const after = kc.keychainState(" + ids + ", {}); return { service: kc.keychainService(), custom: kc.customService(), before, look, after };");
  assert.equal(r.service, "nuzehub");
  assert.equal(r.custom, false);
  assert.equal(r.before.mode, "nuzehub");
  assert.equal(r.before.service, "nuzehub");
  assert.deepEqual(r.before.legacyOnly, []);
  assert.deepEqual(r.look, { value: "xai-test-key-1234", source: "nuzehub" });
  assert.equal(r.after.mode, "nuzehub");
  assert.equal(r.after.keys.grok, "nuzehub");
  assert.deepEqual(store(fx), { "nuzehub/grok": "xai-test-key-1234" });
  assert.deepEqual(writes(fx), ["add-generic-password nuzehub/grok"], "the only write is to nuzehub");
});

test("D2 case 2, legacy Keychain (second-brain only): reads fall back, zero writes, copies or deletes, status shows fallback", () => {
  const seed = { "second-brain/grok": "xai-legacy-key-1", "second-brain/finnhub": "finnhub-legacy-2" };
  const fx = fixture(seed);
  const r = child(fx, { NUZEHUB_KEYCHAIN: "1" },
    "return { grok: kc.kcLookup('grok'), finnhub: kc.kcGet('finnhub'), none: kc.kcLookup('openai'), state: kc.keychainState(" + ids + ", { polygon: 'poly-in-file' }) };");
  assert.deepEqual(r.grok, { value: "xai-legacy-key-1", source: "second-brain" });
  assert.equal(r.finnhub, "finnhub-legacy-2");
  assert.deepEqual(r.none, { value: null, source: null });
  assert.equal(r.state.mode, "second-brain-fallback");
  assert.equal(r.state.service, "nuzehub");
  assert.equal(r.state.legacyService, "second-brain");
  assert.deepEqual(r.state.legacyOnly, ["finnhub", "grok"]);
  assert.equal(r.state.keys.grok, "second-brain");
  assert.equal(r.state.keys.polygon, "instance.json", "a key left in instance.json is reported as such");
  assert.equal(r.state.keys.openai, null);
  assert.deepEqual(writes(fx), [], "no add or delete at all");
  assert.deepEqual(store(fx), seed, "Keychain contents unchanged");
  assert.ok(calls(fx).length > 0 && calls(fx).every((c) => c.startsWith("find-generic-password ")));
});

test("D2 case 3, explicit copy: copies to nuzehub, keeps second-brain, reads switch to nuzehub, idempotent", () => {
  const seed = { "second-brain/grok": "xai-legacy-key-1", "second-brain/finnhub": "finnhub-legacy-2", "second-brain/openai": "sk-other-3", "nuzehub/openai": "sk-newer-nuzehub-4" };
  const fx = fixture(seed);
  const r = child(fx, { NUZEHUB_KEYCHAIN: "1" },
    "const before = kc.keychainState(" + ids + ", {}); const first = kc.kcCopyLegacy(" + ids + "); const after = kc.keychainState(" + ids + ", {});" +
    "const look = kc.kcLookup('grok'); const second = kc.kcCopyLegacy(" + ids + "); return { before, first, after, look, second };");
  assert.equal(r.before.mode, "second-brain-fallback");
  assert.deepEqual(r.before.legacyOnly, ["finnhub", "grok"]);
  assert.deepEqual(r.first, { copied: ["finnhub", "grok"], already: [], keptExisting: ["openai"], skipped: [] });
  const kept = store(fx);
  for (const [k, v] of Object.entries(seed)) assert.equal(kept[k], v, k + " kept");
  assert.equal(kept["nuzehub/grok"], "xai-legacy-key-1");
  assert.equal(kept["nuzehub/finnhub"], "finnhub-legacy-2");
  assert.equal(kept["nuzehub/openai"], "sk-newer-nuzehub-4", "an existing nuzehub key is never overwritten");
  assert.equal(Object.keys(kept).length, 6);
  assert.deepEqual(r.look, { value: "xai-legacy-key-1", source: "nuzehub" });
  assert.equal(r.after.mode, "nuzehub");
  assert.deepEqual(r.after.legacyOnly, []);
  assert.deepEqual(r.second, { copied: [], already: ["finnhub", "grok"], keptExisting: ["openai"], skipped: [] }, "second run changes nothing");
  assert.equal(calls(fx).filter((c) => c.startsWith("delete-generic-password")).length, 0, "zero deletes");
  assert.deepEqual(writes(fx), ["add-generic-password nuzehub/finnhub", "add-generic-password nuzehub/grok"], "only the first run wrote, only to nuzehub");
  const again = child(fx, { NUZEHUB_KEYCHAIN: "1" }, "return { look: kc.kcLookup('finnhub'), copy: kc.kcCopyLegacy(" + ids + ") };");
  assert.deepEqual(again.look, { value: "finnhub-legacy-2", source: "nuzehub" });
  assert.deepEqual(again.copy.copied, []);
  assert.equal(writes(fx).length, 2, "a fresh process copies nothing either");
});

test("D2 case 3b, clearing a key deletes only from nuzehub, never the second-brain entry", () => {
  const fx = fixture({ "second-brain/grok": "xai-legacy-key-1", "nuzehub/grok": "xai-legacy-key-1" });
  child(fx, { NUZEHUB_KEYCHAIN: "1" }, "kc.kcDelete('grok'); return null;");
  assert.deepEqual(writes(fx), ["delete-generic-password nuzehub/grok"]);
  assert.deepEqual(store(fx), { "second-brain/grok": "xai-legacy-key-1" });
});

test("D2 case 4, NUZEHUB_KEYCHAIN_SERVICE=custom-name (environment and .env.local): only custom-name, no fallback, no copy", () => {
  const seed = { "second-brain/grok": "xai-legacy-key-1", "nuzehub/finnhub": "finnhub-nz-5", "custom-name/openai": "sk-custom-6" };
  for (const via of ["env", ".env.local"]) {
    const fx = fixture(seed, via === ".env.local" ? { ".env.local": "NUZEHUB_KEYCHAIN=1\nNUZEHUB_KEYCHAIN_SERVICE=custom-name\n" } : {});
    const env = via === "env" ? { NUZEHUB_KEYCHAIN: "1", NUZEHUB_KEYCHAIN_SERVICE: "custom-name" } : {};
    const r = child(fx, env,
      "const out = { service: kc.keychainService(), custom: kc.customService(), grok: kc.kcLookup('grok'), finnhub: kc.kcLookup('finnhub'), openai: kc.kcLookup('openai') };" +
      "kc.kcSet('anthropic', 'sk-ant-custom-7'); let copyError = ''; try { kc.kcCopyLegacy(['grok']); } catch (e) { copyError = String(e.message); }" +
      "return { ...out, copyError, state: kc.keychainState(" + ids + ", {}) };");
    assert.equal(r.service, "custom-name", via);
    assert.equal(r.custom, true);
    assert.deepEqual(r.grok, { value: null, source: null }, "no second-brain fallback with a custom service");
    assert.deepEqual(r.finnhub, { value: null, source: null }, "no nuzehub fallback either");
    assert.deepEqual(r.openai, { value: "sk-custom-6", source: "custom" });
    assert.match(r.copyError, /custom-name/);
    assert.equal(r.state.mode, "custom");
    assert.equal(r.state.service, "custom-name");
    assert.equal(r.state.legacyService, null);
    assert.deepEqual(r.state.legacyOnly, []);
    assert.ok(calls(fx).every((c) => / custom-name\//.test(c)), "every security call used custom-name");
    assert.deepEqual(writes(fx), ["add-generic-password custom-name/anthropic"]);
    assert.equal(store(fx)["second-brain/grok"], "xai-legacy-key-1");
  }
});

test("D2 case 4b, NUZEHUB_KEYCHAIN_SERVICE=nuzehub behaves as the default (fallback kept)", () => {
  const fx = fixture({ "second-brain/grok": "xai-legacy-key-1" });
  const r = child(fx, { NUZEHUB_KEYCHAIN: "1", NUZEHUB_KEYCHAIN_SERVICE: "nuzehub" }, "return { custom: kc.customService(), grok: kc.kcLookup('grok') };");
  assert.equal(r.custom, false);
  assert.deepEqual(r.grok, { value: "xai-legacy-key-1", source: "second-brain" });
});

test("D2 case 5, NUZEHUB_KEYCHAIN unset / off: never runs security, keys reported from instance.json", () => {
  for (const env of [{}, { NUZEHUB_KEYCHAIN: "0" }, { NUZEHUB_KEYCHAIN: "" }, { NUZEHUB_KEYCHAIN: "true" }]) {
    const fx = fixture({ "second-brain/grok": "xai-legacy-key-1", "nuzehub/grok": "xai-nz-key-9" });
    const r = child(fx, env, "return { on: kc.keychainOn(), state: kc.keychainState(" + ids + ", { grok: 'xai-in-file-key', finnhub: 'fh-in-file' }) };");
    assert.equal(r.on, false, JSON.stringify(env));
    assert.equal(r.state.mode, "off");
    assert.equal(r.state.service, null);
    assert.equal(r.state.keys.grok, "instance.json");
    assert.equal(r.state.keys.finnhub, "instance.json");
    assert.equal(r.state.keys.openai, null);
    assert.deepEqual(calls(fx), [], "security was never invoked");
  }
});

test("D2 case 5b, the off path in instance.server.ts is the D1 / 1.3.5 code, unchanged", () => {
  const src = readFileSync(path.join(HERE, "instance.server.ts"), "utf8");
  assert.ok(src.includes("function keyFor(id: string, stored: Record<string, string>): string {\n  return (keychainOn() ? kcGet(id) : null) || stored[id] || \"\";\n}"));
  assert.ok(src.includes("  if (keychainOn()) {\n    if (value) kcSet(id, value);\n    else kcDelete(id);\n    delete next[id];\n  } else if (value) next[id] = value;\n  else delete next[id];"));
  const kc = readFileSync(path.join(HERE, "keychain.server.ts"), "utf8");
  assert.ok(kc.includes('return process.platform === "darwin" && envSetting("NUZEHUB_KEYCHAIN") === "1";'));
  assert.ok(kc.includes('envSetting("NUZEHUB_KEYCHAIN_SERVICE") || DEFAULT_SERVICE') && kc.includes('DEFAULT_SERVICE = "nuzehub"'));
  assert.ok(kc.includes('process.env.NUZEHUB_TEST_SECURITY_BIN || "/usr/bin/security"'));
});
