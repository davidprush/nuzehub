/**
 * Modular Plan Stage B11 (YTT Stage 3): the host side of the YTT settings pane. Reads and writes only YTT's own schedule
 * configuration from Stage B6 (the "schedules" table of <dataDir>/youtube/state.sqlite), the single source of truth.
 *
 *   read   inspectSchedules() (B6, read-only: never creates, migrates or writes the database; a missing database means every
 *          channel and playlist is off, the default).
 *   write  one YttScheduleStore (B6) call on one (scope, key) row, in B6's single transaction; every other channel, playlist and
 *          table stays as it was. The B7 host scheduler picks the change up from the file (its due-check reads next_run).
 *
 * Only channels and playlists the YouTube port's snapshot lists (or the state database knows) can be changed. Never imports
 * AUT (automate), the brain adapter or anything that spawns. MIT, David P. Rush <davidprush@gmail.com>
 */
import { join } from "node:path";
import { inspectSchedules } from "./schedule-check.ts";
import { ScheduleError, defaultSchedule, localTimezone, type YttSchedule } from "./schedule-config.ts";
import { checkRequest, sourceId, type PaneSource, type ScheduleRequest, type ScheduleSaveResult, type SchedulePaneData } from "./schedule-pane.ts";
import { YttScheduleStore } from "./schedule-store.ts";
import { YoutubeStateStore } from "./state-store.ts";

export type ScheduleHostOptions = { dataDir: string; now?: () => number; timezone?: string };

const statePath = (dataDir: string): string => join(dataDir, "youtube", "state.sqlite");

function plainSchedule(s: YttSchedule): YttSchedule {
  return { scope: s.scope, key: s.key, configured: s.configured, enabled: s.enabled, effective: s.effective, timezone: s.timezone, spec: s.spec, summary: s.summary, nextRun: s.nextRun, lastRun: s.lastRun, lastResult: s.lastResult, updated: s.updated, issue: s.issue };
}

/** Every source with its schedule (unconfigured ones show the default: off). */
export function readSchedulePane(sources: readonly PaneSource[], opts: ScheduleHostOptions): SchedulePaneData {
  const tz = opts.timezone ?? localTimezone();
  const rep = inspectSchedules({ path: statePath(opts.dataDir), now: (opts.now ?? Date.now)() });
  const byId = new Map<string, YttSchedule>();
  for (const e of rep.entries) if (e.configured) byId.set(sourceId(e.scope, e.key), plainSchedule(e));
  const rows = sources.map((src) => ({ ...src, schedule: byId.get(sourceId(src.scope, src.key)) ?? defaultSchedule(src.scope, src.key) }));
  return { timezone: tz, rows, note: rep.exists ? null : "Every channel and playlist is off until you switch it on." };
}

/** Apply one change to one source's schedule. Invalid values come back as ok:false with B6's message (nothing is written). */
export function writeSchedulePane(sources: readonly PaneSource[], req: ScheduleRequest, opts: ScheduleHostOptions): ScheduleSaveResult {
  const tz = opts.timezone ?? localTimezone();
  const now = opts.now ?? Date.now;
  const label = sources.find((s) => s.scope === req.scope && s.key === req.key)?.title ?? req.key;
  let message = "";
  try {
    if (!sources.some((s) => s.scope === req.scope && s.key === req.key)) throw new ScheduleError("unknown-target", "YTT does not follow " + req.scope + " " + req.key, "key");
    const st = new YoutubeStateStore({ path: statePath(opts.dataDir), now });
    try {
      const store = new YttScheduleStore(st, { now, defaultTimezone: tz, requireKnownTarget: false });
      if (req.op === "save") {
        store.save(req.scope, req.key, req.draft);
        message = "Saved the schedule for " + label + ".";
      } else {
        const cur = store.get(req.scope, req.key);
        if (cur.configured && !(req.enabled && cur.issue && req.draft)) store.setEnabled(req.scope, req.key, req.enabled);
        else if (req.draft) store.save(req.scope, req.key, { ...req.draft, enabled: req.enabled });
        else if (req.enabled) throw new ScheduleError("not-configured", label + " has no schedule yet; save one first", "key");
        message = (req.enabled ? "Switched on " : "Switched off ") + "the schedule for " + label + ".";
      }
    } finally {
      st.close();
    }
  } catch (err) {
    if (!(err instanceof ScheduleError)) throw err;
    return { ok: false, message: err.message, field: err.field, data: readSchedulePane(sources, opts) };
  }
  return { ok: true, message, field: null, data: readSchedulePane(sources, opts) };
}

/** Check what the page sent, then apply it (a malformed change comes back as ok:false; nothing is written). */
export function saveScheduleRequest(sources: readonly PaneSource[], raw: unknown, opts: ScheduleHostOptions): ScheduleSaveResult {
  let req: ScheduleRequest;
  try {
    req = checkRequest(raw);
  } catch (err) {
    if (!(err instanceof ScheduleError)) throw err;
    return { ok: false, message: err.message, field: err.field, data: readSchedulePane(sources, opts) };
  }
  return writeSchedulePane(sources, req, opts);
}
