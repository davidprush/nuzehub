/**
 * Modular Plan Stage B10 (YTT Stage 2): the Transcripts inbox shell. Three panes: the channel / playlist rail, the transcript
 * list and the reader shell. It draws a Snapshot that came from the YouTube port (through client.ts and the host); it imports no
 * brain, no Automate (AUT) and no host code, and it uses only the existing theme tokens and utility classes (nothing is
 * added to styles.css). The full reader, per-channel settings and the Advanced view are later stages.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { HudButton, hudRowClass } from "@/components/hud/controls";
import { Empty } from "@/components/desk/ui";
import { YttDownload } from "@/components/desk/ytt-download";
import { YttNoteReader } from "@/components/desk/ytt-reader";
import { activeItem, buildRail, nextKey, railKeys, resolveScope, rowMeta, scopeItems, type InboxScope, type RailEntry } from "@/lib/youtube/inbox";
import { safeText } from "@/lib/youtube/status";
import type { Snapshot } from "@/lib/youtube/snapshot-core";
import type { TranscriptItem } from "@/lib/youtube/types";

type Props = {
  snapshot: Snapshot;
  scope: InboxScope;
  onScope: (scope: InboxScope) => void;
  itemId: string | null;
  onItem: (itemId: string) => void;
  /** Opens the reader the page already has (nothing new is built here). */
  onOpen: (itemId: string) => void;
  /** Stage B12: the line a deep link lands on (an anchor or a timestamp) for the selected item. */
  link?: string | null;
  /** Stage B12: a manual download hands back the port's fresh snapshot. */
  onSnapshot?: (snapshot: Snapshot) => void;
};

function listKeys(keys: string[], current: string | null, select: (key: string) => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    const key = nextKey(keys, current, event.key);
    if (key === null) return;
    event.preventDefault();
    select(key);
    const root = event.currentTarget;
    requestAnimationFrame(() => (root.querySelector('[data-inbox-key="' + CSS.escape(key) + '"]') as HTMLElement | null)?.focus());
  };
}

const PANE_HEAD = "flex min-h-9 items-center justify-between gap-2 border-b border-line px-3 py-1.5";
const TONE: Record<string, string> = { ok: "", warn: "text-down", wait: "text-warn" };
/** A selected row is filled with the accent, so its small labels take the page's on-accent ink (an existing theme variable). */
const SEL = " [&_.hud-label]:!text-(--ytt-on-accent)";

export function YttInbox({ snapshot, scope, onScope, itemId, onItem, onOpen, link = null, onSnapshot }: Props) {
  const rail = useMemo(() => buildRail(snapshot), [snapshot]);
  const activeScope = resolveScope(snapshot, scope);
  const rows = useMemo(() => scopeItems(snapshot, activeScope), [snapshot, activeScope]);
  const current = activeItem(rows, itemId);
  const status = snapshot.status;
  const scopeLabel = [rail.all, ...rail.channels, ...rail.playlists].find((entry) => entry.key === activeScope)?.label ?? "All";
  const queue = String(status.queue_depth ?? 0);
  const backoff = safeText(status.backoff) || "—";
  const listRef = useRef<HTMLDivElement>(null);
  const currentId = current?.item_id ?? null;
  useEffect(() => {
    // Stage B12: a deep link selects its transcript; keep that row in view inside the list pane only (vertical, nothing else moves).
    const box = listRef.current;
    if (!link || !currentId || !box) return;
    const row = box.querySelector<HTMLElement>('[data-inbox-key="' + CSS.escape(currentId) + '"]');
    if (!row) return;
    const r = row.getBoundingClientRect();
    const v = box.getBoundingClientRect();
    if (r.top < v.top || r.bottom > v.bottom) box.scrollTop += r.top - v.top;
  }, [link, currentId]);

  const railOption = (entry: RailEntry) => {
    const on = entry.key === activeScope;
    return (
      <button
        key={entry.key}
        type="button"
        role="option"
        aria-selected={on}
        tabIndex={on ? 0 : -1}
        data-inbox-key={entry.key}
        className={"ytt-row " + hudRowClass(on) + " flex w-full items-baseline justify-between gap-2 text-left" + (on ? SEL : "")}
        onClick={() => onScope(entry.key)}
      >
        <span className="min-w-0 truncate text-sm">
          {entry.label}
          {entry.paused ? <span className="hud-label !normal-case tracking-normal"> · paused</span> : null}
        </span>
        <span className="hud-label shrink-0 tabular-nums">{entry.count}</span>
      </button>
    );
  };

  return (
    <section className="hud-card" data-ytt-inbox aria-label="Transcript inbox">
      <div className="hud-card-head">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span aria-hidden className="size-1.5 shrink-0 self-center bg-accent shadow-[0_0_8px_var(--color-accent)]" />
          <h2 className="hud-label !text-fg">Inbox</h2>
          <p className="hud-label">{snapshot.items.length} transcripts</p>
        </div>
        <p className="hud-label min-h-[2lh] max-w-full !normal-case tracking-normal break-words @xl:min-h-0" data-ytt-inbox-status>
          Queue {queue} · Backoff {backoff}
          {status.paused ? " · paused" : ""}
        </p>
      </div>
      <div className="grid min-w-0 grid-cols-1 border-t border-line @xl:h-[24rem] @xl:grid-cols-[9.5rem_minmax(0,1fr)_minmax(0,1.1fr)] @4xl:h-[32rem] @4xl:grid-cols-[13rem_minmax(0,1fr)_minmax(0,1.25fr)]">
        <div className="flex h-44 min-h-0 min-w-0 flex-col @xl:h-auto" data-inbox-pane="rail">
          <div className={PANE_HEAD}>
            <h3 className="hud-label">Sources</h3>
          </div>
          <div
            role="listbox"
            aria-label="Channels and playlists"
            className="hud-scroll min-h-0 flex-1 overflow-y-auto"
            onKeyDown={listKeys(railKeys(rail), activeScope, onScope)}
          >
            {railOption(rail.all)}
            {rail.channels.length ? (
              <div role="group" aria-label="Channels">
                <p className="hud-label px-3 pt-3 pb-1">Channels</p>
                {rail.channels.map(railOption)}
              </div>
            ) : null}
            {rail.playlists.length ? (
              <div role="group" aria-label="Playlists">
                <p className="hud-label px-3 pt-3 pb-1">Playlists</p>
                {rail.playlists.map(railOption)}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex h-80 min-h-0 min-w-0 flex-col border-t border-line @xl:h-auto @xl:border-t-0 @xl:border-l" data-inbox-pane="list">
          <div className={PANE_HEAD}>
            <h3 className="hud-label min-w-0 truncate">Transcripts · {scopeLabel}</h3>
            <span className="hud-label shrink-0 tabular-nums">{rows.length}</span>
          </div>
          <YttDownload onSnapshot={onSnapshot} />
          <div
            role="listbox"
            ref={listRef}
            aria-label="Transcripts"
            className="hud-scroll min-h-0 flex-1 overflow-y-auto"
            onKeyDown={listKeys(rows.map((row) => row.item_id), current?.item_id ?? null, onItem)}
          >
            {rows.map((row) => {
              const on = current?.item_id === row.item_id;
              const meta = rowMeta(row);
              return (
                <button
                  key={row.item_id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  tabIndex={on ? 0 : -1}
                  data-inbox-key={row.item_id}
                  data-nav-target={"transcripts:" + row.item_id}
                  className={"ytt-row " + hudRowClass(on) + " w-full text-left" + (on ? SEL : "")}
                  onClick={() => onItem(row.item_id)}
                >
                  <span className="block truncate text-sm">{meta.title}</span>
                  <span className="hud-label block truncate !normal-case tracking-normal">
                    {meta.channel}
                    {meta.date ? " · " + meta.date : ""}
                  </span>
                  <span className="hud-label block truncate !normal-case tracking-normal">
                    {meta.duration ? meta.duration + " · " : ""}
                    <span className={on ? "" : TONE[meta.statusTone]}>{meta.statusLabel}</span>
                  </span>
                </button>
              );
            })}
            {rows.length === 0 ? (
              <div className="px-3 py-3">
                <Empty>{snapshot.items.length === 0 ? "No transcript notes yet. Sync a channel or grab a video." : "No transcripts for this selection yet."}</Empty>
              </div>
            ) : null}
          </div>
        </div>

        <ReaderShell item={current} onOpen={onOpen} link={current && current.item_id === itemId ? link : null} />
      </div>
    </section>
  );
}

function ReaderShell({ item, onOpen, link }: { item: TranscriptItem | null; onOpen: (itemId: string) => void; link: string | null }) {
  const meta = item ? rowMeta(item) : null;
  return (
    <div className="flex h-96 min-h-0 min-w-0 flex-col border-t border-line @xl:h-auto @xl:border-t-0 @xl:border-l" data-inbox-pane="reader">
      <div className={PANE_HEAD}>
        <h3 className="hud-label">Reader</h3>
        {item ? (
          <HudButton variant="quiet" onClick={() => onOpen(item.item_id)}>
            Open transcript
          </HudButton>
        ) : null}
      </div>
      <div className="hud-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {item && meta ? (
          <article data-inbox-reader={item.item_id}>
            <h3 className="text-base leading-snug break-words text-fg">{meta.title}</h3>
            <p className="mt-1 text-sm text-muted">
              {meta.channel}
              {meta.date ? " · " + meta.date : ""}
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-3">
              <Field label="Status" value={meta.statusLabel} tone={TONE[meta.statusTone]} />
              <Field label="Duration" value={meta.duration || "—"} />
              <Field label="Source" value={meta.source || "—"} />
              <Field label="Language" value={meta.language || "—"} />
              <Field label="Origin" value={meta.origin || "—"} />
              <Field label="Lines" value={String(meta.lines)} />
            </dl>
            <YttNoteReader item={item} link={link} />
          </article>
        ) : (
          <div data-inbox-reader-empty>
            <Empty>Select a transcript to see its details.</Empty>
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="hud-label">{label}</dt>
      <dd className={"truncate text-sm " + (tone || "text-fg")}>{value}</dd>
    </div>
  );
}

