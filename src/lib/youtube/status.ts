/**
 * 1.2.16: client-safe normalizers for the Transcripts status coming from `brain youtube status --json`.
 *
 * Second Brain's `last_run` is the newest row of its runs table: {id, kind, dry_run, started, finished, channels, found,
 * queued, errors}. NuzeHub 1.2.15 typed it as a string and rendered it as a React child, so the first real run made the
 * whole desk show "Objects are not valid as a React child". Every value that enters the desk from that API now goes
 * through these functions, so an unknown shape can only ever become a dash, never an object in JSX.
 *
 * Pure TypeScript: no node:* imports (the browser bundle uses this file).
 */
import type { FetcherHealth, RunRecord, YoutubeStatus } from "./types.ts";

export type { RunRecord };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A string for display from a string, finite number or boolean; anything else (object, array, null) is empty. */
export function safeText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return "";
}

function textOrNull(value: unknown): string | null {
  const text = safeText(value).trim();
  return text ? text : null;
}

/** A finite number from a number or a numeric string, else null. */
export function safeNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function safeBool(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return /^(1|true|yes|y)$/i.test(value.trim());
  return false;
}

/**
 * The old shape was a timestamp string (treated as the finish time); the new shape is the runs-table row.
 * Anything else (null, number, array, empty string) is no run.
 */
export function normalizeRun(raw: unknown): RunRecord | null {
  if (typeof raw === "string") {
    const text = raw.trim();
    return text ? { id: null, kind: "", dry_run: false, started: null, finished: text, channels: null, found: null, queued: null, errors: null } : null;
  }
  if (!isRecord(raw)) return null;
  const run: RunRecord = {
    id: safeNumber(raw.id),
    kind: safeText(raw.kind).trim(),
    dry_run: safeBool(raw.dry_run),
    started: textOrNull(raw.started),
    finished: textOrNull(raw.finished),
    channels: safeNumber(raw.channels),
    found: safeNumber(raw.found),
    queued: safeNumber(raw.queued),
    errors: safeNumber(raw.errors),
  };
  const empty = run.id === null && !run.kind && !run.started && !run.finished && run.channels === null && run.found === null && run.queued === null && run.errors === null;
  return empty ? null : run;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Sync", "Grab", "Run" (unknown kind). */
export function runKindLabel(run: RunRecord): string {
  const kind = run.kind.replace(/[-_]+/g, " ").trim();
  return kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "Run";
}

export type RunCountPart = { key: "channels" | "found" | "queued" | "errors"; text: string; warn: boolean };

/** The counts a run reported, as parts (errors flagged when above zero); counts it did not report are left out. */
export function runCountParts(run: RunRecord): RunCountPart[] {
  const parts: RunCountPart[] = [];
  if (run.channels !== null) parts.push({ key: "channels", text: plural(run.channels, "channel"), warn: false });
  if (run.found !== null) parts.push({ key: "found", text: `${run.found} found`, warn: false });
  if (run.queued !== null) parts.push({ key: "queued", text: `${run.queued} queued`, warn: false });
  if (run.errors !== null) parts.push({ key: "errors", text: plural(run.errors, "error"), warn: run.errors > 0 });
  return parts;
}

/** "12 channels · 38 found · 5 queued · 1 error". */
export function runCounts(run: RunRecord): string {
  return runCountParts(run).map((part) => part.text).join(" · ");
}

/** "Dec 5, 4:14 PM ET": a run time in the desk's zone (America/New_York), or the text as sent when it is not a date. */
export function runWhen(iso: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  return `${when.toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET`;
}

/** One plain sentence, for tooltips and the text fallbacks: "Sync (dry run), finished <when>: 12 channels · …". */
export function runSummary(run: RunRecord, when: (iso: string) => string = runWhen): string {
  const head = `${runKindLabel(run)}${run.dry_run ? " (dry run)" : ""}`;
  const state = run.finished ? `finished ${when(run.finished)}` : run.started ? `started ${when(run.started)}, not finished` : "no times recorded";
  const counts = runCounts(run);
  return counts ? `${head}, ${state}: ${counts}` : `${head}, ${state}`;
}

function recordOfNumbers(value: unknown): Record<string, number> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, number> = {};
  for (const [key, n] of Object.entries(value)) {
    const num = safeNumber(n);
    if (num !== null) out[key] = num;
  }
  return out;
}

function normalizeHealth(raw: unknown): FetcherHealth {
  const row = isRecord(raw) ? raw : {};
  return {
    last_ok: textOrNull(row.last_ok),
    last_error_class: textOrNull(row.last_error_class),
    failures: safeNumber(row.failures) ?? 0,
    cooling_down: safeBool(row.cooling_down),
  };
}

function recordOfHealth(value: unknown): Record<string, FetcherHealth> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, FetcherHealth> = {};
  for (const [key, row] of Object.entries(value)) out[key] = normalizeHealth(row);
  return out;
}

/**
 * The API boundary for the status object. Known fields get their documented type (a wrong type becomes undefined or
 * a dash); unknown fields are dropped, so a nested object can never reach a component as a child.
 */
export function normalizeStatus(raw: unknown): YoutubeStatus {
  const s = isRecord(raw) ? raw : {};
  const status: YoutubeStatus = {
    schema: textOrNull(s.schema) ?? "sb-youtube-status/1",
    channels: safeNumber(s.channels) ?? safeNumber(s.channels_watched) ?? 0,
    playlists: safeNumber(s.playlists) ?? safeNumber(s.playlists_followed) ?? 0,
    notes_written: safeNumber(s.notes_written) ?? undefined,
    queue_depth: safeNumber(s.queue_depth) ?? 0,
    by_status: recordOfNumbers(s.by_status),
    by_transcript_source: recordOfNumbers(s.by_transcript_source),
    last_run: normalizeRun(s.last_run),
    in_progress: safeBool(s.in_progress),
    backoff: textOrNull(s.backoff),
    whisper: safeBool(s.whisper),
    oauth_connected: safeBool(s.oauth_connected),
    paused: safeBool(s.paused),
    fetchers: recordOfHealth(s.fetchers),
    instances: recordOfHealth(s.instances),
    sources: recordOfHealth(s.sources),
  };
  return status;
}
