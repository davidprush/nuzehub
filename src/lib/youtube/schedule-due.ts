/**
 * Modular Plan Stage B7: YTT's own due-check for channel / playlist schedules (the B6 "schedules" rows).
 *
 * Modelled on the way AUT decides a rule is due (enabled + slot has come + not already run for that slot), but written for YTT
 * and never importing AUT: it only uses the B6 schedule rules in schedule-config.ts. Pure: no node:* imports, no timers, no I/O.
 *
 *   - Default off: only a row that is switched on AND reads back cleanly (scheduleFromRow().effective) can be due. A damaged or
 *     incomplete row (for example a bare B5 upsertSchedule row, whose SQL column default makes enabled = 1) is off.
 *   - A schedule is due when its stored next_run has come. The run that follows covers that one slot; the next run time is the
 *     first slot strictly after "now" (interval grids stay aligned to the slot), so a Mac that slept through many slots catches
 *     up with exactly one run and the skipped slots are only counted ("missed"), never fired as a burst.
 *   - interval, clock and window kinds (overnight windows, chosen days, named time zones, DST) use B6's previewRuns slot rules.
 *   - An on schedule with no readable next_run is "unplanned": it gets its next slot planned, and does not run at once.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { previewRuns, scheduleFromRow, type NormalizedSchedule, type YttSchedule } from "./schedule-config.ts";

export type DueVerdict =
  | { state: "off"; reason: "disabled" | "damaged" }
  | { state: "unplanned"; nextRun: string }
  | { state: "waiting"; nextRun: string; inMs: number }
  | { state: "due"; slot: string; slotMs: number; overdueMs: number; missed: number; nextRun: string };

export type DueEntry = { schedule: YttSchedule; verdict: DueVerdict };

/** Upper bound for counting skipped slots after a long sleep (only a count; nothing runs per skipped slot). */
export const MAX_MISSED_COUNT = 10_000;

const isoZ = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function normalized(s: YttSchedule): NormalizedSchedule | null {
  return s.effective && s.spec && s.timezone ? { enabled: true, timezone: s.timezone, spec: s.spec } : null;
}

/** The first slot strictly after afterMs. For interval schedules the grid is kept on anchorMs (the slot that ran). */
export function nextSlotAfter(n: NormalizedSchedule, afterMs: number, anchorMs: number | null): string | null {
  return previewRuns(n, afterMs, 1, n.spec.kind === "interval" ? anchorMs : null)[0] ?? null;
}

/** How many further slots lie in (slotMs, nowMs]: the ones a sleeping Mac skipped (counted, never run). */
export function missedSlots(n: NormalizedSchedule, slotMs: number, nowMs: number): number {
  if (nowMs <= slotMs) return 0;
  if (n.spec.kind === "interval") return Math.min(MAX_MISSED_COUNT, Math.floor((nowMs - slotMs) / (n.spec.everyMinutes * 60_000)));
  let count = 0;
  let t = slotMs;
  while (count < MAX_MISSED_COUNT) {
    const next = previewRuns(n, t, 1)[0];
    const ms = next ? Date.parse(next) : NaN;
    if (!Number.isFinite(ms) || ms > nowMs) break;
    count++;
    t = ms;
  }
  return count;
}

/** Evaluate one stored schedules row at nowMs. */
export function evaluateDue(row: Record<string, unknown>, nowMs: number): DueEntry {
  const schedule = scheduleFromRow(row);
  if (schedule.issue) return { schedule, verdict: { state: "off", reason: "damaged" } };
  const n = normalized(schedule);
  if (!n) return { schedule, verdict: { state: "off", reason: "disabled" } };
  const nextMs = schedule.nextRun ? Date.parse(schedule.nextRun) : NaN;
  const lastMs = schedule.lastRun ? Date.parse(schedule.lastRun) : NaN;
  if (!Number.isFinite(nextMs)) {
    const planned = nextSlotAfter(n, nowMs, Number.isFinite(lastMs) ? lastMs : null) ?? isoZ(nowMs + 86_400_000);
    return { schedule, verdict: { state: "unplanned", nextRun: planned } };
  }
  if (nextMs > nowMs) return { schedule, verdict: { state: "waiting", nextRun: isoZ(nextMs), inMs: nextMs - nowMs } };
  const nextRun = nextSlotAfter(n, nowMs, nextMs) ?? isoZ(nowMs + 86_400_000);
  return { schedule, verdict: { state: "due", slot: isoZ(nextMs), slotMs: nextMs, overdueMs: nowMs - nextMs, missed: missedSlots(n, nextMs, nowMs), nextRun } };
}

/** Evaluate rows (channel and playlist scopes only) and return them in run order: oldest slot first, then scope, then key. */
export function evaluateAll(rows: ReadonlyArray<Record<string, unknown>>, nowMs: number): DueEntry[] {
  const out: DueEntry[] = [];
  for (const raw of rows) {
    if (raw.scope !== "channel" && raw.scope !== "playlist") continue;
    out.push(evaluateDue({ ...raw }, nowMs));
  }
  const rank = (e: DueEntry): number => (e.verdict.state === "due" ? e.verdict.slotMs : Number.MAX_SAFE_INTEGER);
  return out.sort((a, b) => rank(a) - rank(b) || (a.schedule.scope < b.schedule.scope ? -1 : a.schedule.scope > b.schedule.scope ? 1 : 0) || (a.schedule.key < b.schedule.key ? -1 : a.schedule.key > b.schedule.key ? 1 : 0));
}

/** The earliest moment anything can next become due (a waiting next_run), or null when nothing is on. */
export function earliestWaiting(entries: readonly DueEntry[]): number | null {
  let best: number | null = null;
  for (const e of entries) {
    if (e.verdict.state !== "waiting") continue;
    const t = Date.parse(e.verdict.nextRun);
    if (best === null || t < best) best = t;
  }
  return best;
}
