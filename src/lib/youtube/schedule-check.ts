/**
 * Modular Plan Stage B6: the read-only check of YTT schedules ("Until Stage 3 (B11) the settings are reachable only through a
 * read-only check, so no YTT look changes. It runs nothing yet.").
 *
 * Opens the YTT state database read-only and never creates, migrates or writes it: when no -wal file exists (the database was
 * closed cleanly) it opens with SQLite's immutable flag, so not even -wal / -shm side files appear; when a writer has it open
 * (a -wal exists) it opens read-only alongside. A missing database reports that every channel and playlist is off.
 * Not imported by any route, server function or component: it is a library call plus schedule-check-cli.ts.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defaultSchedule, localLabel, previewRuns, scheduleFromRow, type ScheduleScope, type YttSchedule } from "./schedule-config.ts";

export const SCHEDULE_CHECK_SCHEMA = "nuzehub-ytt-schedule-check/1";

export type ScheduleCheckEntry = YttSchedule & { title: string; known: boolean; preview: string[]; previewLocal: string[] };

export type ScheduleCheckReport = {
  schema: typeof SCHEDULE_CHECK_SCHEMA;
  path: string;
  exists: boolean;
  stateSchema: number | null;
  /** Always true in Stage B6: nothing reads these schedules to run anything. */
  runsNothing: true;
  /** "immutable" (closed database), "read-only" (a writer has it open) or null (no database). */
  openMode: "immutable" | "read-only" | null;
  counts: { channels: number; playlists: number; configured: number; enabled: number; effective: number; damaged: number; orphans: number; otherScopes: number };
  entries: ScheduleCheckEntry[];
  note: string;
};

export type ScheduleCheckOptions = { path?: string; dataDir?: string; now?: number; previewCount?: number };

export function scheduleStatePath(opts: { path?: string; dataDir?: string } = {}): string {
  return resolve(opts.path ?? join(opts.dataDir ?? "data", "youtube", "state.sqlite"));
}

function openReadOnly(path: string): { db: DatabaseSync; mode: "immutable" | "read-only" } {
  if (existsSync(path + "-wal")) return { db: new DatabaseSync(path, { readOnly: true }), mode: "read-only" };
  const url = pathToFileURL(path);
  url.searchParams.set("immutable", "1");
  return { db: new DatabaseSync(url, { readOnly: true }), mode: "immutable" };
}

/** Inspect every YTT schedule without changing anything. */
export function inspectSchedules(opts: ScheduleCheckOptions = {}): ScheduleCheckReport {
  const path = scheduleStatePath(opts);
  const now = opts.now ?? Date.now();
  const count = opts.previewCount ?? 3;
  const empty = { channels: 0, playlists: 0, configured: 0, enabled: 0, effective: 0, damaged: 0, orphans: 0, otherScopes: 0 };
  if (!existsSync(path)) {
    return { schema: SCHEDULE_CHECK_SCHEMA, path, exists: false, stateSchema: null, runsNothing: true, openMode: null, counts: empty, entries: [], note: "no YTT state database yet: every channel and playlist is off (default)" };
  }
  const { db, mode } = openReadOnly(path);
  try {
    const v = Number((db.prepare("PRAGMA user_version").get() as Record<string, unknown> | undefined)?.user_version ?? 0);
    const has = (t: string): boolean => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
    const counts = { ...empty };
    const entries: ScheduleCheckEntry[] = [];
    const channels = has("channels") ? (db.prepare("SELECT channel_id AS k, title FROM channels WHERE removed = 0 ORDER BY channel_id").all() as Array<Record<string, unknown>>) : [];
    const playlists = has("playlists") ? (db.prepare("SELECT playlist_id AS k, title FROM playlists ORDER BY playlist_id").all() as Array<Record<string, unknown>>) : [];
    counts.channels = channels.length;
    counts.playlists = playlists.length;
    const titles = new Map<string, string>();
    for (const c of channels) titles.set("channel " + String(c.k), String(c.title ?? ""));
    for (const p of playlists) titles.set("playlist " + String(p.k), String(p.title ?? ""));
    const rows = v >= 4 && has("schedules") ? (db.prepare("SELECT * FROM schedules ORDER BY scope, key").all() as Array<Record<string, unknown>>) : [];
    const configured = new Set<string>();
    for (const raw of rows) {
      const r = { ...raw };
      if (r.scope !== "channel" && r.scope !== "playlist") {
        counts.otherScopes++;
        continue;
      }
      const s = scheduleFromRow(r);
      const id = s.scope + " " + s.key;
      configured.add(id);
      const known = titles.has(id);
      const last = s.lastRun ? Date.parse(s.lastRun) : NaN;
      const preview = s.spec && s.timezone ? previewRuns({ enabled: s.enabled, timezone: s.timezone, spec: s.spec }, now, count, Number.isFinite(last) ? last : null) : [];
      const tz = s.timezone;
      entries.push({ ...s, title: titles.get(id) ?? "", known, preview, previewLocal: tz ? preview.map((p) => localLabel(Date.parse(p), tz)) : [] });
      counts.configured++;
      if (s.enabled) counts.enabled++;
      if (s.effective) counts.effective++;
      if (s.issue) counts.damaged++;
      if (!known) counts.orphans++;
    }
    const add = (scope: ScheduleScope, list: Array<Record<string, unknown>>) => {
      for (const t of list) {
        const id = scope + " " + String(t.k);
        if (!configured.has(id)) entries.push({ ...defaultSchedule(scope, String(t.k)), title: String(t.title ?? ""), known: true, preview: [], previewLocal: [] });
      }
    };
    add("channel", channels);
    add("playlist", playlists);
    entries.sort((a, b) => (a.scope === b.scope ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : a.scope < b.scope ? -1 : 1));
    const note = v < 4 ? "state schema " + v + ": no schedules table yet, every channel and playlist is off" : "read-only check; Stage B6 runs nothing (previews only)";
    return { schema: SCHEDULE_CHECK_SCHEMA, path, exists: true, stateSchema: v, runsNothing: true, openMode: mode, counts, entries, note };
  } finally {
    db.close();
  }
}

/** Plain-text form of the report (for the CLI). */
export function formatScheduleCheck(r: ScheduleCheckReport): string {
  const lines = ["YTT schedules (read-only check; runs nothing)", "database: " + (r.exists ? "schema " + r.stateSchema : "none yet"), r.note];
  const c = r.counts;
  lines.push("channels " + c.channels + ", playlists " + c.playlists + ", configured " + c.configured + ", on " + c.effective + ", damaged " + c.damaged + ", orphans " + c.orphans);
  for (const e of r.entries) {
    lines.push("  " + e.scope + " " + e.key + (e.title ? " (" + e.title + ")" : "") + (e.known ? "" : " [not followed]") + ": " + e.summary);
    if (e.effective && e.previewLocal.length) lines.push("    next (preview): " + e.previewLocal.join(" | "));
  }
  return lines.join("\n");
}
