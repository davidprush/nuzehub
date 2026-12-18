/**
 * Modular Plan Stage B3: persistent CooldownStore on the built-in node:sqlite DatabaseSync (zero third-party dependencies).
 * It is the shape Stage B5's state store will take: WAL journal, one BEGIN IMMEDIATE ... COMMIT per save (so a crash in the
 * middle of a save leaves the last committed state, never half of one), PRAGMA user_version = 1 for the schema.
 *
 * A file that is not a database (damaged, truncated, wrong file) is set aside as <path>.corrupt-<time> and a clean database
 * is created; load() reports issue "corrupt" and never throws.
 *
 * Imported only where wanted, so hosts that use the JSON store never load node:sqlite. Not wired into anything yet.
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { COOLDOWN_SCHEMA, emptyState, type CooldownState, type CooldownStore, type MethodState } from "./cooldown.ts";

const SCHEMA_VERSION = 1;

type Row = Record<string, unknown>;
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "bigint" ? Number(v) : null);
const s = (v: unknown): string | null => (typeof v === "string" ? v : null);

export class SqliteCooldownStore implements CooldownStore {
  readonly kind = "sqlite";
  readonly path: string;
  private db: DatabaseSync | null = null;
  private issue: string | null = null;

  constructor(path: string) {
    if (typeof path !== "string" || !path) throw new TypeError("SqliteCooldownStore needs a database path");
    this.path = path;
  }

  private open(): DatabaseSync {
    if (this.db) return this.db;
    if (this.path !== ":memory:") mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(this.path);
      this.init(db);
    } catch (e) {
      try {
        db?.close();
      } catch {
        /* ignore */
      }
      if (this.path === ":memory:" || !existsSync(this.path)) throw e;
      this.setAside();
      db = new DatabaseSync(this.path);
      this.init(db);
      this.issue = "corrupt";
    }
    this.db = db;
    return db;
  }

  private init(db: DatabaseSync): void {
    db.exec("PRAGMA busy_timeout = 3000");
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = FULL");
    const row = db.prepare("PRAGMA user_version").get() as Row;
    const v = n(row.user_version) ?? 0;
    if (v > SCHEMA_VERSION) throw new Error("cooldown database is from a newer version");
    db.exec(
      "CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS methods (name TEXT PRIMARY KEY, failures INTEGER NOT NULL, last_error_class TEXT, last_error_detail TEXT," +
        " last_ok_at INTEGER, last_attempt_at INTEGER, cooldown_until INTEGER, pace_at INTEGER, pace_gap_ms INTEGER NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY AUTOINCREMENT, method TEXT NOT NULL, at INTEGER NOT NULL);" +
        "CREATE INDEX IF NOT EXISTS requests_at ON requests(at);",
    );
    // a real database file must also pass a read of every table (a damaged page shows up here)
    db.prepare("SELECT COUNT(*) AS c FROM methods").get();
    db.prepare("SELECT COUNT(*) AS c FROM requests").get();
    db.prepare("SELECT COUNT(*) AS c FROM meta").get();
    db.exec("PRAGMA user_version = " + SCHEMA_VERSION);
  }

  private setAside(): void {
    const stamp = ".corrupt-" + Date.now();
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        if (existsSync(this.path + suffix)) renameSync(this.path + suffix, this.path + stamp + suffix);
      } catch {
        /* best effort */
      }
    }
  }

  load(): { state: CooldownState | null; issue: string | null } {
    try {
      const db = this.open();
      const issue = this.issue;
      this.issue = null;
      const meta = new Map<string, string>();
      for (const r of db.prepare("SELECT k, v FROM meta").all() as Row[]) meta.set(String(r.k), String(r.v));
      const methodRows = db.prepare("SELECT * FROM methods ORDER BY name").all() as Row[];
      const reqRows = db.prepare("SELECT method, at FROM requests ORDER BY at, id").all() as Row[];
      if (!methodRows.length && !reqRows.length && !meta.size) return { state: null, issue };
      const st = emptyState(Date.now());
      for (const r of methodRows) {
        const m: MethodState = {
          failures: n(r.failures) ?? 0,
          lastErrorClass: s(r.last_error_class),
          lastErrorDetail: s(r.last_error_detail),
          lastOkAt: n(r.last_ok_at),
          lastAttemptAt: n(r.last_attempt_at),
          cooldownUntil: n(r.cooldown_until),
          paceAt: n(r.pace_at),
          paceGapMs: n(r.pace_gap_ms) ?? 0,
        };
        st.methods[String(r.name)] = m;
      }
      st.requests = reqRows.map((r) => [String(r.method), n(r.at) ?? 0] as [string, number]);
      const pace = meta.get("pace");
      st.pace = pace ? (JSON.parse(pace) as { at: number; gapMs: number }) : null;
      const chain = meta.get("chain");
      if (chain) st.chain = JSON.parse(chain) as CooldownState["chain"];
      st.updatedAt = Number(meta.get("updated_at") ?? Date.now());
      return { state: st, issue };
    } catch {
      return { state: null, issue: "load-failed" };
    }
  }

  save(state: CooldownState): void {
    const db = this.open();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("DELETE FROM methods; DELETE FROM requests; DELETE FROM meta;");
      const putMethod = db.prepare("INSERT INTO methods (name, failures, last_error_class, last_error_detail, last_ok_at, last_attempt_at, cooldown_until, pace_at, pace_gap_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
      for (const [name, m] of Object.entries(state.methods)) {
        putMethod.run(name, m.failures, m.lastErrorClass, m.lastErrorDetail, m.lastOkAt, m.lastAttemptAt, m.cooldownUntil, m.paceAt, m.paceGapMs);
      }
      const putReq = db.prepare("INSERT INTO requests (method, at) VALUES (?, ?)");
      for (const [method, at] of state.requests) putReq.run(method, at);
      const putMeta = db.prepare("INSERT INTO meta (k, v) VALUES (?, ?)");
      putMeta.run("schema", COOLDOWN_SCHEMA);
      putMeta.run("pace", JSON.stringify(state.pace));
      putMeta.run("chain", JSON.stringify(state.chain));
      putMeta.run("updated_at", String(state.updatedAt));
      db.exec("COMMIT");
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* the transaction may already be gone */
      }
      throw e;
    }
  }

  close(): void {
    try {
      this.db?.close();
    } catch {
      /* ignore */
    }
    this.db = null;
  }
}
