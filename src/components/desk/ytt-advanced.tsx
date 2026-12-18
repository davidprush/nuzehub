/**
 * Modular Plan Stage B13 (YTT Stage 5): the YTT Advanced view. Saved searches, source health and queue detail, opened from
 * the "Advanced view" button in the Sync and health panel (closed by default, so the default page is unchanged).
 * The saved searches come from the YouTube port's loadSavedSearches (data/youtube-searches.json) through client.ts; health
 * and queue reshape the Snapshot the page already has from the port. A missing or malformed searches file gives a clean
 * empty state, a failed load a short error line, never a crash. No link to the AUT (Automate) page; it imports no brain,
 * no Automate and no host code, and it uses only the existing controls, theme tokens and utility classes (nothing is added
 * to styles.css).
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { useEffect, useMemo, useState } from "react";
import { HudButton } from "@/components/hud/controls";
import { Empty, Panel } from "@/components/desk/ui";
import { fetchSavedSearches } from "@/lib/youtube/client";
import { fetcherHealth, queueDetail, savedSearchRows, sourceHealth, type QueueRow, type SavedSearchList } from "@/lib/youtube/advanced";
import { runWhen } from "@/lib/youtube/status";
import type { Snapshot } from "@/lib/youtube/snapshot-core";
import type { TranscriptFilters } from "@/lib/youtube/types";

const TONE: Record<string, string> = { ok: "", warn: "text-down", wait: "text-warn" };
const SUB_HEAD = "flex min-h-9 items-center justify-between gap-2 border-b border-line py-1.5";
// Narrow sheet (the stacked 1024 view): name and state on one line, the counts on a second line. A wide sheet (@xl, as the
// inbox panes): one table row with a column per count.
const COLS = "grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 @xl:grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_3.5rem_minmax(0,8rem)]";

type Props = {
  snapshot: Snapshot;
  /** Changes when the page's own saved-search list changes, so this view reloads its copy. */
  reloadKey: string;
  /** Opens Advanced search with these filters. */
  onApply: (filters: TranscriptFilters) => void;
};

export function YttAdvanced({ snapshot, reloadKey, onApply }: Props) {
  const [saved, setSaved] = useState<SavedSearchList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetchSavedSearches()
      .then((raw) => { if (live) { setSaved(savedSearchRows(raw)); setFailed(null); } })
      .catch((err) => { if (live) { setSaved({ rows: [], skipped: 0 }); setFailed(err instanceof Error ? err.message : String(err)); } });
    return () => { live = false; };
  }, [reloadKey]);
  const health = useMemo(() => sourceHealth(snapshot), [snapshot]);
  const fetchers = useMemo(() => fetcherHealth(snapshot.status, runWhen), [snapshot]);
  const queue = useMemo(() => queueDetail(snapshot), [snapshot]);

  return (
    <Panel title="Advanced" kicker="searches, health, queue">
      <div className="grid min-w-0 gap-4 @3xl:grid-cols-2">
        <section className="min-w-0 @3xl:col-span-2" data-ytt-advanced-part="health" aria-label="Source health">
          <div className={SUB_HEAD}>
            <h3 className="hud-label">Source health</h3>
            <span className="hud-label shrink-0 tabular-nums">{health.length} sources</span>
          </div>
          {health.length ? (
            <div role="table" aria-label="Source health" className="text-sm">
              <div role="row" className={COLS + " hidden border-b border-line py-1.5 @xl:grid"}>
                <span role="columnheader" className="hud-label">Source</span>
                <span role="columnheader" className="hud-label text-right">Notes</span>
                <span role="columnheader" className="hud-label text-right">Queued</span>
                <span role="columnheader" className="hud-label text-right">Missing</span>
                <span role="columnheader" className="hud-label">State</span>
              </div>
              <div className="divide-y divide-line">
                {health.map((row) => (
                  <div role="row" key={row.key} className={COLS + " py-1.5"} data-ytt-health={row.key}>
                    <span role="cell" className="min-w-0 truncate text-fg">
                      {row.label}
                      <span className="hud-label hidden !normal-case tracking-normal @xl:inline"> · {row.kind}</span>
                    </span>
                    <span role="cell" className="hidden text-right tabular-nums text-fg @xl:block">{row.total}</span>
                    <span role="cell" className="hidden text-right tabular-nums text-fg @xl:block">{row.queued}</span>
                    <span role="cell" className="hidden text-right tabular-nums text-fg @xl:block">{row.issues}</span>
                    <span role="cell" data-ytt-health-state className={"min-w-0 truncate text-right @xl:text-left " + (TONE[row.tone] || "text-fg")}>{row.state}</span>
                    <span aria-hidden className="hud-label col-span-2 !normal-case tracking-normal tabular-nums @xl:hidden">{row.kind} · {row.total} notes · {row.queued} queued · {row.issues} missing</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-2"><Empty>No channels or playlists yet. Add one in Channels.</Empty></div>
          )}
          <div className="mt-2" data-ytt-advanced-part="fetchers">
            {fetchers.length ? (
              <ul className="divide-y divide-line text-sm">
                {fetchers.map((row) => (
                  <li key={row.key} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5" data-ytt-fetcher={row.key}>
                    <span className="min-w-0 truncate text-fg">{row.name}<span className="hud-label !normal-case tracking-normal"> · {row.group}</span></span>
                    <span className="hud-label !normal-case tracking-normal">
                      <span className={TONE[row.tone] || "text-fg"}>{row.state}</span>
                      {row.failures !== null ? " · " + row.failures + " failures" : ""} · last ok {row.lastOk}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hud-label !normal-case tracking-normal">No fetcher health reported by the engine yet.</p>
            )}
          </div>
        </section>

        <section className="min-w-0" data-ytt-advanced-part="queue" aria-label="Queue detail">
          <div className={SUB_HEAD}>
            <h3 className="hud-label">Queue detail</h3>
            <span className="hud-label shrink-0 tabular-nums">{queue.depth} queued</span>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 py-2 text-sm">
            <div><dt className="hud-label">State</dt><dd className="truncate text-fg">{queue.running}</dd></div>
            <div className="min-w-0"><dt className="hud-label">Backoff</dt><dd className="break-words text-fg">{queue.backoff}</dd></div>
            <div className="col-span-2 min-w-0"><dt className="hud-label">Last run</dt><dd className="text-muted">{queue.lastRun}</dd></div>
          </dl>
          {queue.byStatus.length ? (
            <p className="hud-label !normal-case tracking-normal" data-ytt-queue-counts>
              {queue.byStatus.map((s, i) => (
                <span key={s.key}>{i > 0 ? " · " : ""}<span className={TONE[s.tone]}>{s.label}</span> {s.count}</span>
              ))}
            </p>
          ) : null}
          <QueueList title="Waiting" rows={queue.waiting} empty="Nothing is waiting in the queue." part="waiting" />
          <QueueList title="Not fetched" rows={queue.issues} empty="Every transcript was fetched." part="issues" />
        </section>

        <section className="min-w-0" data-ytt-advanced-part="searches" aria-label="Saved searches">
          <div className={SUB_HEAD}>
            <h3 className="hud-label">Saved searches</h3>
            <span className="hud-label shrink-0 tabular-nums">{saved ? saved.rows.length : "…"}</span>
          </div>
          {failed ? (
            <p className="py-2 text-sm text-down" role="status" data-ytt-searches="error">Saved searches could not be loaded: {failed}</p>
          ) : saved === null ? (
            <p className="py-2 text-sm text-muted" data-ytt-searches="loading">Loading saved searches…</p>
          ) : saved.rows.length === 0 ? (
            <div className="py-2" data-ytt-searches="empty"><Empty>No saved searches yet. Save one from Advanced search.</Empty></div>
          ) : (
            <ul className="divide-y divide-line" data-ytt-searches="list">
              {saved.rows.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 py-1.5" data-ytt-search={row.id}>
                  <div className="min-w-0">
                    <p className="truncate text-sm text-fg">{row.name}</p>
                    <p className="hud-label truncate !normal-case tracking-normal">{row.summary}</p>
                  </div>
                  <HudButton variant="quiet" className="shrink-0" onClick={() => onApply(row.filters)} aria-label={"Run saved search " + row.name}>Run</HudButton>
                </li>
              ))}
            </ul>
          )}
          {saved && saved.skipped > 0 ? (
            <p className="hud-label !normal-case tracking-normal" data-ytt-searches-skipped>{saved.skipped} saved {saved.skipped === 1 ? "entry" : "entries"} could not be read and {saved.skipped === 1 ? "is" : "are"} not shown.</p>
          ) : null}
        </section>
      </div>
    </Panel>
  );
}

function QueueList({ title, rows, empty, part }: { title: string; rows: QueueRow[]; empty: string; part: string }) {
  return (
    <div className="mt-2" data-ytt-queue={part}>
      <p className="hud-label">{title} · {rows.length}</p>
      {rows.length ? (
        <ul className="divide-y divide-line">
          {rows.map((row) => (
            <li key={row.item_id} className="flex items-baseline justify-between gap-3 py-1.5">
              <span className="min-w-0 truncate text-sm text-fg">{row.title}<span className="hud-label !normal-case tracking-normal"> · {row.channel}</span></span>
              <span className={"hud-label shrink-0 !normal-case tracking-normal " + TONE[row.tone]}>{row.label}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-1.5 text-sm text-muted">{empty}</p>
      )}
    </div>
  );
}
