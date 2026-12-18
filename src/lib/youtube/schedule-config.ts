/**
 * Modular Plan Stage B6: YTT's own schedule configuration, per channel and per playlist (pure: no node:* imports, no I/O, no timers).
 *
 * Decisions 2 and 3: YTT keeps its own schedules, separate from AUT (Automate). This module never imports AUT; the three modes
 * mirror AUT's interval / clock / window ideas but are implemented here on their own:
 *   interval  every N minutes (15 min .. 7 days, whole minutes)
 *   clock     at one or more HH:MM times, every day or on chosen days of the week, in an IANA time zone
 *   window    every N minutes, or at HH:MM times, only inside an allowed local window such as 08:00-22:00 (end > start) or an
 *             overnight window such as 22:00-06:00 (end < start; the window belongs to the day it opens). Start is inside, end is not.
 * Every schedule is OFF unless it is explicitly enabled: an unconfigured channel or playlist is off, and a saved schedule without
 * "enabled: true" is saved off. Nothing here runs anything; previewRuns() only computes when runs would happen.
 *
 * Stored in schema-4 "schedules" columns (state-store.ts, Stage B5): interval_s = minutes x 60, cron = the HH:MM clock times
 * (comma-separated, local to timezone), window_start / window_end = HH:MM, days = "mon,tue,..." (clock and window), timezone.
 * The kind follows from the columns: window_start set = window, else cron set = clock, else interval_s set = interval.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */

export const SCHEDULE_SCOPES = ["channel", "playlist"] as const;
export type ScheduleScope = (typeof SCHEDULE_SCOPES)[number];
export const SCHEDULE_KINDS = ["interval", "clock", "window"] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];
/** Canonical order (Monday first). */
export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];
export const SCHEDULE_LIMITS = { minEveryMinutes: 15, maxEveryMinutes: 10080, maxTimes: 12, maxKeyLength: 128 } as const;

export type ScheduleErrorCode =
  | "bad-scope" | "missing-target" | "bad-target" | "bad-kind" | "bad-interval" | "bad-time" | "bad-days" | "bad-window"
  | "clock-outside-window" | "bad-timezone" | "bad-enabled" | "conflicting-fields" | "unknown-field" | "bad-draft"
  | "unknown-target" | "not-configured" | "not-schema-4" | "corrupt-row";

export class ScheduleError extends Error {
  readonly code: ScheduleErrorCode;
  readonly field: string | null;
  constructor(code: ScheduleErrorCode, message: string, field: string | null = null) {
    super(message);
    this.name = "ScheduleError";
    this.code = code;
    this.field = field;
  }
}

export type ScheduleSpec =
  | { kind: "interval"; everyMinutes: number }
  | { kind: "clock"; times: string[]; days: Day[] }
  | { kind: "window"; windowStart: string; windowEnd: string; days: Day[]; everyMinutes: number | null; times: string[] | null };

/** What a caller sends to save a schedule (validated and normalised by normalizeDraft). */
export type ScheduleDraft = {
  kind: ScheduleKind;
  enabled?: boolean;
  timezone?: string;
  everyMinutes?: number;
  times?: readonly string[];
  days?: ReadonlyArray<string | number>;
  windowStart?: string;
  windowEnd?: string;
};

export type NormalizedSchedule = { enabled: boolean; timezone: string; spec: ScheduleSpec };

/** One channel's or playlist's schedule as YTT sees it. configured=false means no row: the built-in default (off). */
export type YttSchedule = {
  scope: ScheduleScope;
  key: string;
  configured: boolean;
  /** The stored switch. */
  enabled: boolean;
  /** enabled AND the row is valid; a damaged row is treated as off. */
  effective: boolean;
  timezone: string | null;
  spec: ScheduleSpec | null;
  summary: string;
  nextRun: string | null;
  lastRun: string | null;
  lastResult: string | null;
  updated: string | null;
  issue: string | null;
};

/** The schema-4 schedules columns B6 writes. */
export type ScheduleRowCols = {
  enabled: number;
  interval_s: number | null;
  cron: string | null;
  window_start: string | null;
  window_end: string | null;
  days: string | null;
  timezone: string;
};

const DRAFT_FIELDS = new Set(["kind", "enabled", "timezone", "everyMinutes", "times", "days", "windowStart", "windowEnd"]);
const KIND_FIELDS: Record<ScheduleKind, Set<string>> = {
  interval: new Set(["everyMinutes"]),
  clock: new Set(["times", "days"]),
  window: new Set(["windowStart", "windowEnd", "days", "everyMinutes", "times"]),
};
const DAY_WORDS: Record<string, Day> = {
  mon: "mon", monday: "mon", tue: "tue", tues: "tue", tuesday: "tue", wed: "wed", wednesday: "wed", thu: "thu", thur: "thu", thurs: "thu",
  thursday: "thu", fri: "fri", friday: "fri", sat: "sat", saturday: "sat", sun: "sun", sunday: "sun",
};
/** JS getDay() numbering (0 = Sunday), as AUT and Date use. */
const DAY_BY_NUMBER: Day[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_LABEL: Record<Day, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const KEY_RE = /^[A-Za-z0-9_\-.@:]+$/;
const pad2 = (n: number): string => String(n).padStart(2, "0");

export function isScheduleScope(v: unknown): v is ScheduleScope {
  return typeof v === "string" && (SCHEDULE_SCOPES as readonly string[]).includes(v);
}

export function checkScope(scope: unknown): ScheduleScope {
  if (!isScheduleScope(scope)) throw new ScheduleError("bad-scope", "scope must be \"channel\" or \"playlist\" (got " + JSON.stringify(scope) + ")", "scope");
  return scope;
}

/** A channel id or playlist id: required, trimmed, 1..128 of A-Z a-z 0-9 _ - . @ : */
export function checkTarget(key: unknown): string {
  if (key === undefined || key === null || (typeof key === "string" && key.trim() === "")) throw new ScheduleError("missing-target", "a channel or playlist id is required", "key");
  if (typeof key !== "string") throw new ScheduleError("bad-target", "the target id must be text", "key");
  const k = key.trim();
  if (k.length > SCHEDULE_LIMITS.maxKeyLength || !KEY_RE.test(k)) throw new ScheduleError("bad-target", "not a channel or playlist id: " + JSON.stringify(k.slice(0, 40)), "key");
  return k;
}

/** Minutes after midnight for "H:MM" / "HH:MM" (00:00..23:59), else null. */
export function minutesOfDay(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

export function hhmm(minutes: number): string {
  return pad2(Math.floor(minutes / 60)) + ":" + pad2(minutes % 60);
}

function checkTime(value: unknown, field: string): string {
  const m = minutesOfDay(value);
  if (m === null) throw new ScheduleError("bad-time", field + " must be a time HH:MM from 00:00 to 23:59 (got " + JSON.stringify(value) + ")", field);
  return hhmm(m);
}

function checkTimes(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) throw new ScheduleError("bad-time", "times must list at least one HH:MM time", "times");
  const out = [...new Set(value.map((t) => checkTime(t, "times")))].sort();
  if (out.length > SCHEDULE_LIMITS.maxTimes) throw new ScheduleError("bad-time", "at most " + SCHEDULE_LIMITS.maxTimes + " times a day", "times");
  return out;
}

function checkEvery(value: unknown): number {
  const { minEveryMinutes: lo, maxEveryMinutes: hi } = SCHEDULE_LIMITS;
  if (typeof value !== "number" || !Number.isInteger(value) || value < lo || value > hi) {
    throw new ScheduleError("bad-interval", "everyMinutes must be a whole number of minutes from " + lo + " (15 min) to " + hi + " (7 days) (got " + JSON.stringify(value) + ")", "everyMinutes");
  }
  return value;
}

/** Days: undefined = every day; names (mon, Monday) or numbers 0-6 (0 = Sunday); an empty list is an error (it would never run). */
export function checkDays(value: unknown): Day[] {
  if (value === undefined) return [...DAYS];
  if (!Array.isArray(value) || value.length === 0) throw new ScheduleError("bad-days", "days must list at least one day (leave it out for every day)", "days");
  const set = new Set<Day>();
  for (const d of value) {
    let day: Day | undefined;
    if (typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6) day = DAY_BY_NUMBER[d];
    else if (typeof d === "string") day = DAY_WORDS[d.trim().toLowerCase()];
    if (!day) throw new ScheduleError("bad-days", "not a day: " + JSON.stringify(d), "days");
    set.add(day);
  }
  return DAYS.filter((d) => set.has(d));
}

/** An IANA time zone, returned in its canonical spelling. */
export function checkTimezone(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new ScheduleError("bad-timezone", "timezone must be an IANA time zone such as America/New_York", "timezone");
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value.trim() }).resolvedOptions().timeZone;
  } catch {
    throw new ScheduleError("bad-timezone", "unknown time zone " + JSON.stringify(value.slice(0, 60)), "timezone");
  }
}

/** The host's own time zone (what a schedule uses when the draft names none). */
export function localTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** Window length in minutes (overnight windows wrap past midnight). */
export function windowLength(start: string, end: string): number {
  const s = minutesOfDay(start) ?? 0;
  const e = minutesOfDay(end) ?? 0;
  return (e - s + 1440) % 1440;
}

/** Is a local time of day inside [start, end)? (overnight windows wrap). */
export function inWindow(time: string, start: string, end: string): boolean {
  const t = minutesOfDay(time);
  const s = minutesOfDay(start);
  if (t === null || s === null) return false;
  return (t - s + 1440) % 1440 < windowLength(start, end);
}

/** Validate and normalise a draft. enabled defaults to false (or to opts.keepEnabled when updating an existing row). */
export function normalizeDraft(draft: unknown, opts: { defaultTimezone?: string; keepEnabled?: boolean } = {}): NormalizedSchedule {
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) throw new ScheduleError("bad-draft", "a schedule must be an object");
  const d = draft as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!DRAFT_FIELDS.has(k)) throw new ScheduleError("unknown-field", "unknown schedule field " + JSON.stringify(k), k);
  if (typeof d.kind !== "string" || !(SCHEDULE_KINDS as readonly string[]).includes(d.kind)) {
    throw new ScheduleError("bad-kind", "kind must be \"interval\", \"clock\" or \"window\" (got " + JSON.stringify(d.kind) + ")", "kind");
  }
  const kind = d.kind as ScheduleKind;
  for (const k of Object.keys(d)) {
    if (k === "kind" || k === "enabled" || k === "timezone" || d[k] === undefined) continue;
    if (!KIND_FIELDS[kind].has(k)) throw new ScheduleError("conflicting-fields", k + " does not apply to a " + kind + " schedule", k);
  }
  if (d.enabled !== undefined && typeof d.enabled !== "boolean") throw new ScheduleError("bad-enabled", "enabled must be true or false", "enabled");
  const enabled = d.enabled === undefined ? opts.keepEnabled === true : d.enabled;
  const timezone = d.timezone === undefined ? checkTimezone(opts.defaultTimezone ?? localTimezone()) : checkTimezone(d.timezone);
  let spec: ScheduleSpec;
  if (kind === "interval") {
    spec = { kind, everyMinutes: checkEvery(d.everyMinutes) };
  } else if (kind === "clock") {
    spec = { kind, times: checkTimes(d.times), days: checkDays(d.days) };
  } else {
    if (d.windowStart === undefined || d.windowEnd === undefined) throw new ScheduleError("bad-window", "a window needs windowStart and windowEnd (HH:MM)", "windowStart");
    const windowStart = checkTime(d.windowStart, "windowStart");
    const windowEnd = checkTime(d.windowEnd, "windowEnd");
    if (windowStart === windowEnd) throw new ScheduleError("bad-window", "windowStart and windowEnd must differ (an always-open window is an interval schedule)", "windowEnd");
    const hasEvery = d.everyMinutes !== undefined;
    const hasTimes = d.times !== undefined;
    if (hasEvery === hasTimes) throw new ScheduleError("conflicting-fields", "a window runs either everyMinutes or at times, exactly one of them", hasEvery ? "times" : "everyMinutes");
    const everyMinutes = hasEvery ? checkEvery(d.everyMinutes) : null;
    const times = hasTimes ? checkTimes(d.times) : null;
    for (const t of times ?? []) {
      if (!inWindow(t, windowStart, windowEnd)) throw new ScheduleError("clock-outside-window", t + " is outside the window " + windowStart + "-" + windowEnd, "times");
    }
    spec = { kind, windowStart, windowEnd, days: checkDays(d.days), everyMinutes, times };
  }
  return { enabled, timezone, spec };
}

/** The schema-4 columns for a normalised schedule. */
export function toRowCols(n: NormalizedSchedule): ScheduleRowCols {
  const s = n.spec;
  const base: ScheduleRowCols = { enabled: n.enabled ? 1 : 0, interval_s: null, cron: null, window_start: null, window_end: null, days: null, timezone: n.timezone };
  if (s.kind === "interval") return { ...base, interval_s: s.everyMinutes * 60 };
  if (s.kind === "clock") return { ...base, cron: s.times.join(","), days: s.days.join(",") };
  return { ...base, interval_s: s.everyMinutes === null ? null : s.everyMinutes * 60, cron: s.times ? s.times.join(",") : null, window_start: s.windowStart, window_end: s.windowEnd, days: s.days.join(",") };
}

/** Read a stored row back (strictly: a hand-edited or partial row gives an issue, never a guess). */
export function fromRowCols(row: Record<string, unknown>): { ok: true; value: NormalizedSchedule } | { ok: false; issue: string } {
  try {
    const en = row.enabled;
    if (en !== 0 && en !== 1) throw new ScheduleError("corrupt-row", "enabled is not 0/1");
    const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
    const ival = row.interval_s;
    if (ival !== null && ival !== undefined && (typeof ival !== "number" || ival % 60 !== 0)) throw new ScheduleError("corrupt-row", "interval_s is not whole minutes");
    const every = typeof ival === "number" ? ival / 60 : undefined;
    const cron = str(row.cron);
    const times = cron ? cron.split(",") : undefined;
    const days = str(row.days)?.split(",");
    const ws = str(row.window_start);
    const we = str(row.window_end);
    const tz = str(row.timezone);
    if (!tz) throw new ScheduleError("corrupt-row", "no timezone");
    let draft: ScheduleDraft;
    if (ws !== undefined || we !== undefined) draft = { kind: "window", windowStart: ws ?? "", windowEnd: we ?? "", everyMinutes: every, times, days };
    else if (cron !== undefined) {
      if (every !== undefined) throw new ScheduleError("corrupt-row", "both interval_s and cron without a window");
      draft = { kind: "clock", times, days };
    } else if (every !== undefined) {
      if (days !== undefined) throw new ScheduleError("corrupt-row", "days on an interval schedule");
      draft = { kind: "interval", everyMinutes: every };
    } else throw new ScheduleError("corrupt-row", "no schedule kind (no interval_s, cron or window)");
    for (const k of Object.keys(draft) as Array<keyof ScheduleDraft>) if (draft[k] === undefined) delete draft[k];
    const n = normalizeDraft({ ...draft, enabled: en === 1, timezone: tz });
    return { ok: true, value: n };
  } catch (e) {
    return { ok: false, issue: e instanceof Error ? e.message : String(e) };
  }
}

function daysLabel(days: readonly Day[]): string {
  if (days.length === 7) return "every day";
  const key = days.join(",");
  if (key === "mon,tue,wed,thu,fri") return "Mon-Fri";
  if (key === "sat,sun") return "Sat-Sun";
  return days.map((d) => DAY_LABEL[d]).join(", ");
}

function everyLabel(min: number): string {
  if (min % 1440 === 0) return "every " + (min / 1440 === 1 ? "day" : min / 1440 + " days");
  if (min % 60 === 0) return "every " + (min / 60 === 1 ? "hour" : min / 60 + " h");
  if (min > 60) return "every " + Math.floor(min / 60) + " h " + (min % 60) + " min";
  return "every " + min + " min";
}

/** One line a person can read, e.g. "Off - every 6 h" or "On - Mon-Fri at 07:30, 18:00 (America/New_York)". */
export function describeSchedule(n: NormalizedSchedule | null, enabled = n?.enabled ?? false): string {
  const state = enabled ? "On" : "Off";
  if (!n) return state + " - not scheduled (default)";
  const s = n.spec;
  let body: string;
  if (s.kind === "interval") body = everyLabel(s.everyMinutes);
  else if (s.kind === "clock") body = (s.days.length === 7 ? "daily" : daysLabel(s.days)) + " at " + s.times.join(", ");
  else {
    const what = s.everyMinutes !== null ? everyLabel(s.everyMinutes) : "at " + (s.times ?? []).join(", ");
    const overnight = (minutesOfDay(s.windowEnd) ?? 0) < (minutesOfDay(s.windowStart) ?? 0) ? " overnight" : "";
    body = what + " within " + s.windowStart + "-" + s.windowEnd + overnight + ", " + daysLabel(s.days);
  }
  return state + " - " + body + (s.kind === "interval" ? "" : " (" + n.timezone + ")");
}

// --- time zone arithmetic (Intl only) --------------------------------------------------------------------------------------
const FMT = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = FMT.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    FMT.set(tz, f);
  }
  return f;
}
type Wall = { y: number; mo: number; d: number; h: number; mi: number };
/** The wall-clock fields of an instant in tz (mo is 1-12). */
export function wallOf(ms: number, tz: string): Wall & { s: number } {
  const p: Record<string, number> = {};
  for (const part of fmt(tz).formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, mi: p.minute, s: p.second };
}
function offsetAt(ms: number, tz: string): number {
  const t = Math.floor(ms / 1000) * 1000;
  const w = wallOf(t, tz);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - t;
}
/** The instant a local wall time happens in tz. A time skipped by a DST jump moves forward by the jump; a repeated time uses its first occurrence. */
export function zonedToUtc(w: Wall, tz: string): number {
  const guess = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, 0);
  const offs = [...new Set([offsetAt(guess - 43_200_000, tz), offsetAt(guess, tz), offsetAt(guess + 43_200_000, tz)])];
  const cands = offs.map((o) => guess - o);
  const exact = cands.filter((c) => {
    const x = wallOf(c, tz);
    return x.y === w.y && x.mo === w.mo && x.d === w.d && x.h === w.h && x.mi === w.mi;
  });
  return exact.length ? Math.min(...exact) : Math.max(...cands);
}

const isoZ = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** "2026-12-12 07:30 EST"-style local label for an instant. */
export function localLabel(ms: number, tz: string): string {
  const w = wallOf(ms, tz);
  const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value ?? tz;
  return w.y + "-" + pad2(w.mo) + "-" + pad2(w.d) + " " + pad2(w.h) + ":" + pad2(w.mi) + " " + name;
}

/** Local slot offsets (minutes from the opening day's midnight) for clock and window schedules. */
function slotsOf(s: Exclude<ScheduleSpec, { kind: "interval" }>): number[] {
  if (s.kind === "clock") return s.times.map((t) => minutesOfDay(t) ?? 0);
  const start = minutesOfDay(s.windowStart) ?? 0;
  const len = windowLength(s.windowStart, s.windowEnd);
  if (s.times) return s.times.map((t) => start + (((minutesOfDay(t) ?? 0) - start + 1440) % 1440)).sort((a, b) => a - b);
  const out: number[] = [];
  for (let m = 0; m < len; m += s.everyMinutes ?? len) out.push(start + m);
  return out;
}

/**
 * The next count run times strictly after fromMs (UTC "...Z"), as a preview only (nothing is scheduled or run).
 * interval: lastRun + N (or fromMs + N when it never ran), stepping by N past fromMs. clock/window: local slots on allowed days
 * (a window's day is the day it opens), converted with the zone's DST rules.
 */
export function previewRuns(n: NormalizedSchedule, fromMs: number, count = 3, lastRunMs: number | null = null): string[] {
  const s = n.spec;
  const out: string[] = [];
  if (s.kind === "interval") {
    const step = s.everyMinutes * 60_000;
    let t = (lastRunMs ?? fromMs) + step;
    if (t <= fromMs) t += (Math.floor((fromMs - t) / step) + 1) * step;
    for (let i = 0; i < count; i++) out.push(isoZ(t + i * step));
    return out;
  }
  const slots = slotsOf(s);
  const today = wallOf(fromMs, n.timezone);
  const allowed = new Set(s.days);
  const seen = new Set<number>();
  for (let i = -1; i <= 15 && out.length < count; i++) {
    const day = new Date(Date.UTC(today.y, today.mo - 1, today.d + i));
    if (!allowed.has(DAY_BY_NUMBER[day.getUTCDay()])) continue;
    for (const off of slots) {
      const local = new Date(day.getTime() + off * 60_000);
      const t = zonedToUtc({ y: local.getUTCFullYear(), mo: local.getUTCMonth() + 1, d: local.getUTCDate(), h: local.getUTCHours(), mi: local.getUTCMinutes() }, n.timezone);
      if (t > fromMs && !seen.has(t)) {
        seen.add(t);
        out.push(isoZ(t));
      }
    }
  }
  return out.sort().slice(0, count);
}

/** The built-in default for a target with no row: off, no schedule. */
export function defaultSchedule(scope: ScheduleScope, key: string): YttSchedule {
  return { scope, key, configured: false, enabled: false, effective: false, timezone: null, spec: null, summary: describeSchedule(null, false), nextRun: null, lastRun: null, lastResult: null, updated: null, issue: null };
}

/** A stored row as a YttSchedule (damaged rows come back off, with the issue). */
export function scheduleFromRow(row: Record<string, unknown>): YttSchedule {
  const scope = row.scope as ScheduleScope;
  const key = String(row.key ?? "");
  const r = fromRowCols(row);
  const s = (v: unknown): string | null => (typeof v === "string" ? v : null);
  const common = { scope, key, configured: true, nextRun: s(row.next_run), lastRun: s(row.last_run), lastResult: s(row.last_result), updated: s(row.updated) };
  if (!r.ok) return { ...common, enabled: row.enabled === 1, effective: false, timezone: s(row.timezone), spec: null, summary: "Off - damaged schedule row (" + r.issue + ")", issue: r.issue };
  return { ...common, enabled: r.value.enabled, effective: r.value.enabled, timezone: r.value.timezone, spec: r.value.spec, summary: describeSchedule(r.value), issue: null };
}
