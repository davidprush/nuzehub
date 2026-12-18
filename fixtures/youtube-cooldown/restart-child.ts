// Stage B3 test child: a real Node process that uses the cool-down core with a persistent store, prints one JSON line and exits.
// Spawned by cooldown-store.test.ts (restart proof). Real clock; no network except the loopback URL it is given. MIT, David P. Rush <davidprush@gmail.com>
import { DatabaseSync } from "node:sqlite";
import { CooldownController, emptyState, type CooldownConfig, type CooldownStore, type GuardResult } from "../../src/lib/youtube/cooldown.ts";
import { JsonFileCooldownStore } from "../../src/lib/youtube/cooldown-store.ts";
import { SqliteCooldownStore } from "../../src/lib/youtube/cooldown-sqlite-store.ts";

type Args = {
  action: "requests" | "save-loop" | "open-txn";
  store: "json" | "sqlite";
  path: string;
  method?: string;
  base?: string;
  paths?: string[];
  config?: CooldownConfig;
};
const a = JSON.parse(process.argv[2] ?? "{}") as Args;
const store: CooldownStore = a.store === "sqlite" ? new SqliteCooldownStore(a.path) : new JsonFileCooldownStore(a.path);

function brief<T>(path: string, r: GuardResult<T>) {
  if (!r.dispatched) return { path, dispatched: false, reason: r.decision.reason, retryAfterMs: r.decision.retryAfterMs, retryAtMs: r.decision.retryAtMs, retryAt: r.decision.retryAt };
  if (r.ok) return { path, dispatched: true, ok: true };
  return { path, dispatched: true, ok: false, class: r.failure.class, cooldownUntilMs: r.cooldownUntilMs };
}

if (a.action === "requests") {
  const c = new CooldownController({ minIntervalMs: 0, jitterMs: 0, backoffBaseMs: 120_000, ...(a.config ?? {}) }, { store });
  const method = a.method ?? "rss";
  const results = [];
  for (const p of a.paths ?? []) {
    const r = await c.guardRequest(method, ({ signal }) => fetch(a.base + p, { signal }), { expect: "xml", timeoutMs: 5000 });
    results.push(brief(p, r));
  }
  console.log(JSON.stringify({ pid: process.pid, loadIssue: c.loadIssue, saveError: c.saveError, results, health: c.toFetcherHealth(method), used: c.used() }));
} else if (a.action === "save-loop") {
  // saves a different state again and again until the parent kills this process
  const st = emptyState(Date.now());
  for (let i = 1; i < 100_000; i++) {
    st.methods.rss = { failures: i, lastErrorClass: "rate-limited", lastErrorDetail: "rate-limited", lastOkAt: null, lastAttemptAt: Date.now(), cooldownUntil: Date.now() + 60_000, paceAt: null, paceGapMs: 0 };
    st.requests.push(["rss", Date.now()]);
    if (st.requests.length > 200) st.requests.shift();
    st.updatedAt = Date.now();
    store.save(st);
    if (i === 3) console.log("ready");
  }
} else if (a.action === "open-txn") {
  // a save that never commits: the process is killed in the middle of the transaction
  store.load();
  const db = new DatabaseSync(a.path);
  db.exec("PRAGMA busy_timeout = 3000");
  db.exec("BEGIN IMMEDIATE");
  db.exec("DELETE FROM methods; DELETE FROM requests; DELETE FROM meta;");
  db.exec("INSERT INTO methods (name, failures, last_error_class, last_error_detail, last_ok_at, last_attempt_at, cooldown_until, pace_at, pace_gap_ms) VALUES ('half', 99, NULL, NULL, NULL, NULL, NULL, NULL, 0)");
  console.log("ready");
  setInterval(() => undefined, 1000);
}
