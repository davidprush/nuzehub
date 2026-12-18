/**
 * Modular Plan Stage B11 (YTT Stage 3): the logic behind the YTT settings pane (pure: no node:* imports, no I/O, no timers).
 *
 * The pane edits YTT's own schedule configuration from Stage B6 (schedule-config.ts / schedule-store.ts, the "schedules" table
 * of data/youtube/state.sqlite), the single source of truth, and nothing else. It lists every channel and playlist the YouTube
 * port's snapshot knows, each with its own on/off switch, mode (interval / clock / window), values and the next scheduled time.
 * Every schedule stays OFF unless it is switched on. Validation is B6's own normalizeDraft; nothing here re-implements it.
 * Never imports AUT (automate), the brain adapter or host code.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import {
  DAYS, ScheduleError, checkScope, checkTarget, localLabel, normalizeDraft,
  type Day, type NormalizedSchedule, type ScheduleDraft, type ScheduleKind, type ScheduleScope, type YttSchedule,
} from "./schedule-config.ts";

/** A channel or playlist the pane shows (from the YouTube port's snapshot). */
export type PaneSource = { scope: ScheduleScope; key: string; title: string };
export type PaneRow = PaneSource & { schedule: YttSchedule };
/** What the host returns to the pane. */
export type SchedulePaneData = { timezone: string; rows: PaneRow[]; note: string | null };
/** What the host returns after a change: the outcome and the fresh pane data. */
export type ScheduleSaveResult = { ok: boolean; message: string; field: string | null; data: SchedulePaneData };

/** The pane's editable form of one schedule (text fields as typed). */
export type PaneEdit = {
  kind: ScheduleKind;
  every: string;
  times: string;
  days: Day[];
  windowStart: string;
  windowEnd: string;
  windowBy: "every" | "times";
  timezone: string;
};

/** A change the pane sends. "save" stores the values (keeping the switch); "enable" flips the switch (an unconfigured row is
 * saved with the values in draft and the switch on). */
export type ScheduleRequest =
  | { op: "save"; scope: ScheduleScope; key: string; draft: ScheduleDraft }
  | { op: "enable"; scope: ScheduleScope; key: string; enabled: boolean; draft?: ScheduleDraft };

/** What an unconfigured row shows before anything is saved (it stays off). */
export const PANE_DEFAULT_EVERY = 360;
export const PANE_DEFAULT_TIMES = "07:30";
export const PANE_DEFAULT_WINDOW = { start: "08:00", end: "22:00" } as const;
export const DAY_SHORT: Record<Day, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

export { DAYS };
export type { Day, ScheduleKind };

export const sourceId = (scope: ScheduleScope, key: string): string => scope + ":" + key;

/** Channels (not removed) then playlists, each once, in the snapshot's order. */
export function paneSources(snapshot: { channels?: ReadonlyArray<{ channel_id: string; title?: string; removed?: boolean }>; playlists?: ReadonlyArray<{ playlist_id: string; title?: string }> }): PaneSource[] {
  const out: PaneSource[] = [];
  const seen = new Set<string>();
  const add = (scope: ScheduleScope, key: unknown, title: unknown) => {
    if (typeof key !== "string" || !key.trim()) return;
    let k: string;
    try {
      k = checkTarget(key);
    } catch {
      return;
    }
    const id = sourceId(scope, k);
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ scope, key: k, title: typeof title === "string" && title.trim() ? title.trim() : k });
  };
  for (const c of snapshot.channels ?? []) if (!c.removed) add("channel", c.channel_id, c.title);
  for (const p of snapshot.playlists ?? []) add("playlist", p.playlist_id, p.title);
  return out;
}

/** The editable form of a stored schedule; an unconfigured or damaged one shows the pane defaults (still off). */
export function editFromSchedule(s: YttSchedule | null, hostTz: string): PaneEdit {
  const base: PaneEdit = { kind: "interval", every: String(PANE_DEFAULT_EVERY), times: PANE_DEFAULT_TIMES, days: [...DAYS], windowStart: PANE_DEFAULT_WINDOW.start, windowEnd: PANE_DEFAULT_WINDOW.end, windowBy: "every", timezone: hostTz };
  const sp = s?.spec;
  if (!s || !sp) return base;
  const tz = s.timezone ?? hostTz;
  if (sp.kind === "interval") return { ...base, kind: "interval", every: String(sp.everyMinutes), timezone: tz };
  if (sp.kind === "clock") return { ...base, kind: "clock", times: sp.times.join(", "), days: [...sp.days], timezone: tz };
  return {
    ...base, kind: "window", windowStart: sp.windowStart, windowEnd: sp.windowEnd, days: [...sp.days], timezone: tz,
    windowBy: sp.everyMinutes !== null ? "every" : "times",
    every: sp.everyMinutes !== null ? String(sp.everyMinutes) : base.every,
    times: sp.times ? sp.times.join(", ") : base.times,
  };
}

const num = (v: string): number => (/^\s*\d+\s*$/.test(v) ? Number(v.trim()) : Number.NaN);
const list = (v: string): string[] => v.split(/[,\s]+/).map((t) => t.trim()).filter(Boolean);

/** The B6 draft for an edit (no "enabled": saving values never flips the switch). */
export function draftFromEdit(e: PaneEdit): ScheduleDraft {
  const timezone = e.timezone.trim();
  if (e.kind === "interval") return { kind: "interval", everyMinutes: num(e.every) };
  const days = [...e.days];
  if (e.kind === "clock") return { kind: "clock", times: list(e.times), days, timezone };
  const d: ScheduleDraft = { kind: "window", windowStart: e.windowStart.trim(), windowEnd: e.windowEnd.trim(), days, timezone };
  return e.windowBy === "every" ? { ...d, everyMinutes: num(e.every) } : { ...d, times: list(e.times) };
}

/** Validate an edit with B6's own rules. */
export function checkEdit(e: PaneEdit, hostTz: string): { ok: true; draft: ScheduleDraft; normalized: NormalizedSchedule } | { ok: false; message: string; field: string | null } {
  const draft = draftFromEdit(e);
  try {
    return { ok: true, draft, normalized: normalizeDraft(draft, { defaultTimezone: hostTz }) };
  } catch (err) {
    if (err instanceof ScheduleError) return { ok: false, message: err.message, field: err.field };
    throw err;
  }
}

export function sameEdit(a: PaneEdit, b: PaneEdit): boolean {
  if (a.kind !== b.kind) return false;
  const t = (e: PaneEdit) => (e.kind === "interval" ? [e.every.trim()] : e.kind === "clock" ? [e.times.trim(), e.days.join(","), e.timezone.trim()] : [e.windowStart.trim(), e.windowEnd.trim(), e.windowBy, e.windowBy === "every" ? e.every.trim() : e.times.trim(), e.days.join(","), e.timezone.trim()]);
  return t(a).join("|") === t(b).join("|");
}

/** Toggle one day in an edit (kept in Monday-first order). */
export function toggleDay(days: readonly Day[], day: Day): Day[] {
  const set = new Set(days);
  if (set.has(day)) set.delete(day);
  else set.add(day);
  return DAYS.filter((d) => set.has(d));
}

/** The next scheduled time as the pane shows it ("2026-12-13 20:00 EST"), or "—" when the schedule is off. */
export function nextLabel(s: YttSchedule): string {
  if (!s.effective || !s.nextRun) return "—";
  const ms = Date.parse(s.nextRun);
  if (!Number.isFinite(ms)) return "—";
  return localLabel(ms, s.timezone ?? "UTC");
}

/** Server-side check of a change the page sent (shape only; the values are checked by B6 when saved). */
export function checkRequest(raw: unknown): ScheduleRequest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ScheduleError("bad-draft", "a schedule change must be an object");
  const r = raw as Record<string, unknown>;
  const scope = checkScope(r.scope);
  const key = checkTarget(r.key);
  const draft = r.draft;
  if (draft !== undefined && (!draft || typeof draft !== "object" || Array.isArray(draft))) throw new ScheduleError("bad-draft", "a schedule must be an object");
  if (draft && "enabled" in (draft as object)) throw new ScheduleError("conflicting-fields", "the switch is changed with op \"enable\", not inside the values", "enabled");
  if (r.op === "save") {
    if (!draft) throw new ScheduleError("bad-draft", "save needs the schedule values");
    return { op: "save", scope, key, draft: draft as ScheduleDraft };
  }
  if (r.op === "enable") {
    if (typeof r.enabled !== "boolean") throw new ScheduleError("bad-enabled", "enabled must be true or false", "enabled");
    return draft ? { op: "enable", scope, key, enabled: r.enabled, draft: draft as ScheduleDraft } : { op: "enable", scope, key, enabled: r.enabled };
  }
  throw new ScheduleError("bad-draft", "op must be \"save\" or \"enable\"");
}
