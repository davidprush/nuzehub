/**
 * Modular Plan Stage B11 (YTT Stage 3): the YTT settings pane. Each channel and playlist gets its own schedule: on/off, mode
 * (interval / clock / window), its values with fine tuning (minutes, HH:MM times, days, time zone) and the next scheduled time.
 * It edits YTT's own schedule configuration from Stage B6 (the single source of truth) through the host (client.ts), and the
 * channels and playlists come from the YouTube port's snapshot. Every schedule is off until it is switched on.
 * No link to the AUT (Automate) page; it imports no brain, no Automate and no host code, and it uses only the existing controls,
 * theme tokens and utility classes (nothing is added to styles.css).
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { useEffect, useState } from "react";
import { HudButton, HudCheckbox, HudInput, HudSelect } from "@/components/hud/controls";
import { Empty, Panel } from "@/components/desk/ui";
import { fetchSchedules, postSchedule } from "@/lib/youtube/client";
import { DAYS, DAY_SHORT, checkEdit, editFromSchedule, nextLabel, sameEdit, sourceId, toggleDay, type PaneEdit, type PaneRow, type ScheduleKind, type SchedulePaneData } from "@/lib/youtube/schedule-pane";

const MODES: Array<[ScheduleKind, string]> = [["interval", "Interval"], ["clock", "Clock"], ["window", "Window"]];

export function YttSchedules({ reloadKey }: { reloadKey: string }) {
  const [data, setData] = useState<SchedulePaneData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, PaneEdit>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetchSchedules()
      .then((next) => { if (live) { setData(next); setFailed(null); } })
      .catch((err) => { if (live) setFailed(err instanceof Error ? err.message : String(err)); });
    return () => { live = false; };
  }, [reloadKey]);

  const tz = data?.timezone ?? "UTC";
  const stored = (row: PaneRow): PaneEdit => editFromSchedule(row.schedule.configured ? row.schedule : null, tz);
  const editOf = (row: PaneRow): PaneEdit => edits[sourceId(row.scope, row.key)] ?? stored(row);
  const patch = (row: PaneRow, next: Partial<PaneEdit>) => {
    const id = sourceId(row.scope, row.key);
    setEdits((all) => ({ ...all, [id]: { ...editOf(row), ...next } }));
    setErrors((all) => { const { [id]: _drop, ...rest } = all; return rest; });
  };

  async function send(row: PaneRow, run: () => ReturnType<typeof postSchedule>) {
    const id = sourceId(row.scope, row.key);
    setBusy(id);
    try {
      const result = await run();
      setData(result.data);
      if (result.ok) {
        setEdits((all) => { const { [id]: _drop, ...rest } = all; return rest; });
        setErrors((all) => { const { [id]: _drop, ...rest } = all; return rest; });
      } else setErrors((all) => ({ ...all, [id]: result.message }));
      setNote(result.ok ? result.message : null);
    } catch (err) {
      setErrors((all) => ({ ...all, [id]: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(null);
    }
  }

  function save(row: PaneRow) {
    const id = sourceId(row.scope, row.key);
    const checked = checkEdit(editOf(row), tz);
    if (!checked.ok) { setErrors((all) => ({ ...all, [id]: checked.message })); return; }
    void send(row, () => postSchedule({ op: "save", scope: row.scope, key: row.key, draft: checked.draft }));
  }

  function toggle(row: PaneRow) {
    const id = sourceId(row.scope, row.key);
    const on = !row.schedule.enabled;
    if (on && !row.schedule.configured) {
      const checked = checkEdit(editOf(row), tz);
      if (!checked.ok) { setErrors((all) => ({ ...all, [id]: checked.message })); return; }
      void send(row, () => postSchedule({ op: "enable", scope: row.scope, key: row.key, enabled: true, draft: checked.draft }));
      return;
    }
    void send(row, () => postSchedule({ op: "enable", scope: row.scope, key: row.key, enabled: on }));
  }

  const rows = data?.rows ?? [];
  return (
    <Panel title="Schedules" kicker={"per channel and playlist · off by default · " + tz}>
      {failed ? <Empty>Schedules could not be loaded: {failed}</Empty> : null}
      {!failed && !data ? <Empty>Loading schedules…</Empty> : null}
      {data && rows.length === 0 ? <Empty>Schedules appear here once YTT follows a channel or playlist.</Empty> : null}
      {note ? <p className="text-sm text-muted" role="status">{note}</p> : null}
      <ul className="divide-y divide-line" data-ytt-schedule-list>
        {rows.map((row) => {
          const id = sourceId(row.scope, row.key);
          const edit = editOf(row);
          const dirty = !sameEdit(edit, stored(row));
          const off = busy !== null;
          const name = row.title;
          const days = edit.kind !== "interval";
          return (
            <li key={id} className="flex flex-col gap-1 py-2" data-ytt-schedule={id}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm" title={name}>{name}</span>
                <span className="hud-label !normal-case">{row.scope}</span>
              </div>
              <form noValidate className="flex flex-wrap items-center gap-1" onSubmit={(event) => { event.preventDefault(); if (dirty && !off) save(row); }}>
                <HudCheckbox checked={row.schedule.enabled} disabled={off} title={"Schedule on or off for " + name} onChange={() => toggle(row)}>On</HudCheckbox>
                <HudSelect value={edit.kind} disabled={off} aria-label={"Mode for " + name} onChange={(event) => patch(row, { kind: event.target.value as ScheduleKind })}>
                  {MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </HudSelect>
                {edit.kind === "window" ? (
                  <>
                    <HudInput className="w-24" value={edit.windowStart} disabled={off} aria-label={"Window start for " + name} placeholder="08:00" onChange={(event) => patch(row, { windowStart: event.target.value })} />
                    <HudInput className="w-24" value={edit.windowEnd} disabled={off} aria-label={"Window end for " + name} placeholder="22:00" onChange={(event) => patch(row, { windowEnd: event.target.value })} />
                    <HudSelect value={edit.windowBy} disabled={off} aria-label={"Window runs for " + name} onChange={(event) => patch(row, { windowBy: event.target.value === "times" ? "times" : "every" })}>
                      <option value="every">every</option>
                      <option value="times">at</option>
                    </HudSelect>
                  </>
                ) : null}
                {edit.kind === "interval" || (edit.kind === "window" && edit.windowBy === "every") ? (
                  <HudInput type="number" min={15} max={10080} step={15} className="w-24" value={edit.every} disabled={off} aria-label={"Every (minutes) for " + name} title="minutes, 15 to 10080" onChange={(event) => patch(row, { every: event.target.value })} />
                ) : (
                  <HudInput className="w-full shrink-0 @xl:w-52" value={edit.times} disabled={off} aria-label={"Times for " + name} placeholder="07:30, 18:00" onChange={(event) => patch(row, { times: event.target.value })} />
                )}
                {days ? (
                  <HudInput className="w-full shrink-0 @xl:w-56" value={edit.timezone} disabled={off} aria-label={"Time zone for " + name} title={edit.timezone} onChange={(event) => patch(row, { timezone: event.target.value })} />
                ) : null}
                <HudButton type="submit" variant="quiet" disabled={off || !dirty} aria-label={"Save schedule for " + name}>Save</HudButton>
              </form>
              {days ? (
                <div className="flex flex-wrap gap-1" aria-label={"Days for " + name}>
                  {DAYS.map((d) => (
                    <HudButton key={d} variant="quiet" disabled={off} aria-pressed={edit.days.includes(d)} aria-label={DAY_SHORT[d] + " for " + name} onClick={() => patch(row, { days: toggleDay(edit.days, d) })}>{DAY_SHORT[d]}</HudButton>
                  ))}
                </div>
              ) : null}
              <p className="hud-label !normal-case tracking-normal" data-schedule-summary>
                {row.schedule.summary} · next <span data-schedule-next>{nextLabel(row.schedule)}</span>
              </p>
              {errors[id] ? <p className="text-sm text-down" role="alert">{errors[id]}</p> : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
