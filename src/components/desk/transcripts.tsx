import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Plus, Search, Trash2 } from "lucide-react";
import { HudButton, HudCheckbox, HudInput, HudSelect, HudSectionLabel, HudTextArea, hudRowClass } from "@/components/hud/controls";
import { useNavLanding } from "@/components/hud/use-nav-landing";
import { Empty, Panel, TextInput } from "@/components/desk/ui";
import { PanelBoundary } from "@/components/desk/panel-boundary";
import { YttInbox } from "@/components/desk/ytt-inbox";
import { YttSchedules } from "@/components/desk/ytt-schedules";
import { YttAdvanced } from "@/components/desk/ytt-advanced";
import { fetchSavedSearches, fetchSnapshot, fetchTranscript, postSavedSearches, postYoutube } from "@/lib/youtube/client";
import { ALL_SCOPE, channelScope } from "@/lib/youtube/inbox";
import { getPlatform } from "@/lib/youtube/platforms";
import { settingDisplayValue, settingKeySegments, settingRowWide } from "@/lib/youtube/setting-layout";
import { searchTranscripts } from "@/lib/youtube/search";
import { useYoutube } from "@/lib/youtube/store";
import type { RunRecord, SavedSearch, TranscriptFilters, TranscriptItem, TranscriptSegment } from "@/lib/youtube/types";
import { normalizeRun, runCountParts, runKindLabel, runWhen, safeText } from "@/lib/youtube/status";
import type { Snapshot } from "@/lib/youtube/snapshot-core";
import type { NavIntent } from "@/lib/desk/nav-intent";

const PRESET_HELP = "Preset: last 50 videos per channel. Whisper is off unless you turn it on.";

export function YoutubeBoot() {
  const loaded = useYoutube((s) => s.loaded);
  const setSnapshot = useYoutube((s) => s.setSnapshot);
  useEffect(() => {
    if (loaded) return;
    void fetchSnapshot()
      .then(setSnapshot)
      .catch(() => {
        /* search simply has no transcript hits until the page loads */
      });
  }, [loaded, setSnapshot]);
  return null;
}

export function Transcripts() {
  const snapshot = useYoutube((s) => s.snapshot);
  const setSnapshot = useYoutube((s) => s.setSnapshot);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scope, setScope] = useState<string>(ALL_SCOPE);
  const [inboxItem, setInboxItem] = useState<string | null>(null);
  // Stage B12: the line a timestamp deep link lands on in the inbox reader.
  const [inboxLink, setInboxLink] = useState<string | null>(null);
  const [item, setItem] = useState<TranscriptItem | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [panel, setPanel] = useState<"list" | "reader" | "search" | "grab">("list");
  const [addRef, setAddRef] = useState("");
  const [grab, setGrab] = useState({ url: "", first: 50, follow: false, languages: "en,en-US,en-GB", whisper: false });
  const [filters, setFilters] = useState<TranscriptFilters>({ sort: "date", query: "" });
  const [saved, setSaved] = useState<SavedSearch[]>([]);
  const [saveName, setSaveName] = useState("");
  const grabRef = useRef<HTMLDivElement>(null);
  const fileTakeout = useRef<HTMLInputElement>(null);
  const fileOpml = useRef<HTMLInputElement>(null);
  const [schedulesOpen, setSchedulesOpen] = useState(false);
  const schedulesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Bring the opened pane into view by scrolling its sheet vertically only (never sideways, so no inbox element moves).
    const el = schedulesRef.current;
    if (!schedulesOpen || !el) return;
    let sc = el.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    if (!sc) return;
    const box = el.getBoundingClientRect();
    const view = sc.getBoundingClientRect();
    const below = box.bottom - view.bottom;
    if (below > 0) sc.scrollTop += Math.min(below, box.top - view.top);
  }, [schedulesOpen]);
  // Stage B13: the Advanced view (saved searches, source health, queue detail) opens from Sync and health; closed by default.
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const advancedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Same as the Schedules pane: bring the opened view into view by scrolling its sheet vertically only.
    const el = advancedRef.current;
    if (!advancedOpen || !el) return;
    let sc = el.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    if (!sc) return;
    const box = el.getBoundingClientRect();
    const view = sc.getBoundingClientRect();
    const below = box.bottom - view.bottom;
    if (below > 0) sc.scrollTop += Math.min(below, box.top - view.top);
  }, [advancedOpen]);

  useEffect(() => {
    void fetchSnapshot().then(setSnapshot).catch((error) => setNote(String(error.message || error)));
    void fetchSavedSearches().then(setSaved).catch(() => setSaved([]));
  }, [setSnapshot]);

  const hits = useMemo(() => searchTranscripts(snapshot.items, filters), [snapshot.items, filters]);

  useEffect(() => {
    const onPanel = (event: Event) => {
      const detail = (event as CustomEvent<{ panel?: string; query?: string }>).detail || {};
      if (detail.panel === "list" || detail.panel === "reader" || detail.panel === "search" || detail.panel === "grab") {
        setPanel(detail.panel);
      }
      if (typeof detail.query === "string") {
        setFilters((current) => ({ ...current, query: detail.query as string }));
      }
      if (detail.panel === "list") {
        const first = useYoutube.getState().snapshot.channels[0];
        if (first) setScope(channelScope(first.channel_id));
      }
      if (detail.panel === "search") {
        const snap = useYoutube.getState().snapshot;
        const first = snap.items[0];
        if (first) setSelectedId(first.item_id);
      }
      if (detail.panel === "reader") {
        const first = useYoutube.getState().snapshot.items[0];
        if (first) void openItem(first.item_id, first.segments[0]?.anchor ?? "s0000");
      }
    };
    window.addEventListener("nuzehub-ytt-panel", onPanel);
    return () => window.removeEventListener("nuzehub-ytt-panel", onPanel);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one listener; openItem reads the latest snapshot
  }, []);

  useNavLanding("transcripts", (intent: NavIntent) => {
    if (intent.view !== "transcripts") return;
    if ("panel" in intent && intent.panel) {
      setPanel(intent.panel);
      if (intent.panel === "grab") queueMicrotask(() => grabRef.current?.querySelector("input")?.focus());
      return { key: `transcripts:panel:${intent.panel}` };
    }
    if ("itemId" in intent && intent.itemId) {
      // Stage B12: a transcript deep link opens the note in the inbox reader and lands on its line.
      const snap = useYoutube.getState().snapshot;
      const hit = snap.items.find((row) => row.item_id === intent.itemId || row.video_id === intent.itemId);
      setPanel("list");
      setScope(ALL_SCOPE);
      setInboxItem(hit ? hit.item_id : intent.itemId);
      setInboxLink(intent.anchor ?? null);
      return { key: intent.anchor ? `transcripts:${intent.itemId}:${intent.anchor}` : `transcripts:${intent.itemId}` };
    }
    return { key: "transcripts:panel:list" };
  });

  async function refresh(next?: Snapshot) {
    if (next) {
      setSnapshot(next);
      return;
    }
    setSnapshot(await fetchSnapshot());
  }

  async function act(action: Parameters<typeof postYoutube>[0], okMessage?: string) {
    setBusy(action.type);
    setNote("");
    try {
      const result = await postYoutube(action);
      await refresh(result.snapshot);
      setNote(result.ok ? okMessage || result.message : result.message || "That command did not succeed.");
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy("");
    }
  }

  async function openItem(id: string, anchor?: string) {
    setSelectedId(id);
    setPanel("reader");
    const full = await fetchTranscript(id);
    const found = full || snapshot.items.find((row) => row.item_id === id || row.video_id === id) || null;
    setItem(found);
    setHighlight(anchor ?? null);
  }

  async function onFile(kind: "import-takeout" | "import-opml", file: File | undefined) {
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    buf.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    await act({ type: kind, file: file.name, fileName: file.name, fileBase64: btoa(binary) } as Parameters<typeof postYoutube>[0], "Import finished.");
  }

  function applyPreset() {
    void act({ type: "preset-last-50" }, "Preset applied: last 50 per channel.");
  }

  async function saveCurrentSearch() {
    const name = saveName.trim();
    if (!name) return;
    const next = [...saved, { id: `s${Date.now().toString(36)}`, name, filters: { ...filters } }];
    setSaved(await postSavedSearches(next));
    setSaveName("");
  }

  const status = snapshot.status;
  const aut = snapshot.settings.filter((row) => row.group === "aut");
  // Stage B11: the Schedules pane opens from the CFG panel (closed by default); it reloads when the followed sources change.
  const scheduleSources = snapshot.channels.map((ch) => ch.channel_id).join(",") + "|" + snapshot.playlists.map((pl) => pl.playlist_id).join(",");
  const cfg = snapshot.settings.filter((row) => row.group === "cfg");

  return (
    <div className="ytt-page flex flex-col gap-4" data-page-overlay="transcripts">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="hud-label">YTT</p>
          <h1 className="text-lg text-fg">Transcripts</h1>
          <p className="mt-1 text-sm text-muted">{PRESET_HELP}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <HudButton onClick={() => setPanel("list")} aria-pressed={panel === "list"}>List</HudButton>
          <HudButton onClick={() => setPanel("search")} aria-pressed={panel === "search"}>Advanced search</HudButton>
          <HudButton onClick={() => setPanel("grab")} aria-pressed={panel === "grab"}>Get transcript</HudButton>
          <HudButton variant="primary" disabled={Boolean(busy)} onClick={() => void act({ type: "sync" })}>
            {busy === "sync" ? "Syncing…" : "Run now"}
          </HudButton>
        </div>
      </header>

      {note ? <p className="text-sm text-muted">{note}</p> : null}
      {!snapshot.available && snapshot.message ? <Empty>{snapshot.message}</Empty> : null}

      {panel === "list" ? (
        <div data-nav-target="transcripts:panel:list">
          <PanelBoundary name="Inbox" compact resetKey={snapshot}>
            <YttInbox snapshot={snapshot} scope={scope} onScope={setScope} itemId={inboxItem} onItem={(id) => { setInboxItem(id); setInboxLink(null); }} onOpen={(id) => void openItem(id)} link={inboxLink} onSnapshot={setSnapshot} />
          </PanelBoundary>
        </div>
      ) : null}

      <section className="grid gap-4 @2xl:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <PanelBoundary name="Channels" compact resetKey={snapshot}>
          <Panel title="Channels" kicker={`${snapshot.channels.length} watched`} action={
            <span className="flex gap-1">
              <HudButton variant="quiet" disabled={Boolean(busy)} onClick={() => fileTakeout.current?.click()}>Takeout</HudButton>
              <HudButton variant="quiet" disabled={Boolean(busy)} onClick={() => fileOpml.current?.click()}>OPML</HudButton>
            </span>
          }>
            <input ref={fileTakeout} type="file" accept=".csv,.zip,text/csv,application/zip" className="hidden" onChange={(event) => void onFile("import-takeout", event.target.files?.[0])} />
            <input ref={fileOpml} type="file" accept=".opml,.xml,text/xml" className="hidden" onChange={(event) => void onFile("import-opml", event.target.files?.[0])} />
            <form className="mb-2 flex gap-1" onSubmit={(event) => { event.preventDefault(); if (addRef.trim()) void act({ type: "add", ref: addRef.trim() }, "Channel added.").then(() => setAddRef("")); }}>
              <TextInput value={addRef} onChange={(event) => setAddRef(event.target.value)} placeholder="URL, @handle or playlist" aria-label="Add a channel" />
              <HudButton type="submit" icon disabled={!addRef.trim() || Boolean(busy)} aria-label="Add channel"><Plus className="size-3.5" /></HudButton>
            </form>
            {snapshot.channels.length === 0 ? <Empty>No channels yet. Import a Takeout CSV or add a handle.</Empty> : null}
            <ul className="divide-y divide-line">
              {snapshot.channels.map((channel) => {
                const on = scope === channelScope(channel.channel_id);
                const platform = getPlatform(channel.platform);
                return (
                  <li key={channel.channel_id}>
                    <button type="button" className={`ytt-row ${hudRowClass(on)} w-full text-left`} aria-selected={on} onClick={() => setScope(on ? ALL_SCOPE : channelScope(channel.channel_id))}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm">{channel.title || channel.channel_id}</span>
                        <span className="hud-label !normal-case">{platform.label}</span>
                      </div>
                      <p className="hud-label !normal-case tracking-normal">{channel.sources.join(" · ")}{channel.paused ? " · paused" : ""}</p>
                    </button>
                    {on ? (
                      <div className="flex flex-wrap gap-1 px-2 pb-2">
                        <HudButton variant="quiet" onClick={() => void act({ type: channel.paused ? "resume" : "pause", channel: channel.channel_id })}>
                          {channel.paused ? <><Play className="size-3" /> Resume</> : <><Pause className="size-3" /> Pause</>}
                        </HudButton>
                        <HudButton variant="danger" onClick={() => void act({ type: "remove", ref: channel.channel_id }, "Channel removed.")}><Trash2 className="size-3" /> Remove</HudButton>
                        <HudButton variant="quiet" onClick={() => void act({ type: "retry", channel: channel.channel_id })}>Retry failed</HudButton>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Panel>
          </PanelBoundary>

          <PanelBoundary name="Sync and health" compact resetKey={snapshot}>
          <Panel title="Sync and health" kicker={status.in_progress ? "in progress" : status.paused ? "paused" : "idle"}>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              <LastRun run={status.last_run} />
              <Stat label="Queue" value={String(status.queue_depth ?? 0)} />
              <Stat label="Notes" value={String(status.notes_written ?? snapshot.items.length)} />
              <Stat label="Whisper" value={status.whisper ? "on" : "off"} />
              <Stat label="Google" value={status.oauth_connected ? "connected" : "not connected"} />
              <Stat label="Backoff" value={safeText(status.backoff) || "—"} />
            </dl>
            <div className="mt-2 flex flex-wrap gap-1">
              <HudButton variant="quiet" disabled={Boolean(busy)} onClick={() => void act({ type: "auth", mode: status.oauth_connected ? "status" : "start" }, status.oauth_connected ? "Google is connected." : "Connect Google: follow the link in the host terminal (the token is never shown here).")}>{status.oauth_connected ? "Google connected" : "Connect Google"}</HudButton>
              <HudButton variant="quiet" disabled={Boolean(busy)} onClick={() => void act({ type: status.paused ? "resume" : "pause" })}>{status.paused ? "Resume all" : "Pause all"}</HudButton>
              <HudButton variant="quiet" disabled={Boolean(busy)} onClick={() => void act({ type: "retry" })}>Retry failed</HudButton>
              <HudButton variant="quiet" aria-pressed={advancedOpen} aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((open) => !open)}>Advanced view</HudButton>
            </div>
            {status.by_status && Object.keys(status.by_status).length ? (
              <p className="mt-2 hud-label !normal-case tracking-normal">
                {Object.entries(status.by_status).map(([key, n]) => `${key} ${n}`).join(" · ")}
              </p>
            ) : null}
            {status.fetchers && Object.keys(status.fetchers).length ? (
              <ul className="mt-2 text-sm text-muted">
                {Object.entries(status.fetchers).map(([name, health]) => (
                  <li key={name}>{name}: {health.cooling_down ? "cooling down" : safeText(health.last_error_class) || (health.last_ok ? "ok" : "—")}</li>
                ))}
              </ul>
            ) : null}
          </Panel>
          </PanelBoundary>
        </div>

        <div className="flex flex-col gap-4">
          <div data-nav-target="transcripts:panel:grab" ref={grabRef} className={panel === "grab" ? "" : "hidden"}>
            {panel === "grab" ? (
              <PanelBoundary name="Get transcript" compact resetKey={snapshot}>
              <Panel title="Get transcript" kicker="one-off, no subscription">
                <GrabBox grab={grab} setGrab={setGrab} busy={Boolean(busy)} onSubmit={() => void act({ type: "grab", url: grab.url.trim(), first: grab.first, follow: grab.follow, languages: grab.languages, whisper: grab.whisper }, "Grab finished.")} />
              </Panel>
              </PanelBoundary>
            ) : null}
          </div>

          {panel === "search" ? (
            <div data-nav-target="transcripts:panel:search">
              <PanelBoundary name="Advanced search" compact resetKey={snapshot}>
              <Panel title="Advanced search" kicker="channel, date, duration, source, language, tags, phrase / boolean / field" action={<Search className="size-3.5 text-muted" />}>
                <SearchForm filters={filters} setFilters={setFilters} channels={snapshot.channels.map((ch) => ch.title || ch.channel_id)} saved={saved} saveName={saveName} setSaveName={setSaveName} onSave={() => void saveCurrentSearch()} onApply={(row) => setFilters({ ...row.filters })} onDelete={(id) => void postSavedSearches(saved.filter((row) => row.id !== id)).then(setSaved)} />
                <ul className="mt-2 divide-y divide-line">
                  {hits.map((hit) => {
                    const on = selectedId === hit.item_id || selectedId === hit.video_id;
                    return (
                      <li key={hit.item_id}>
                        <button type="button" className={`ytt-row ${hudRowClass(on)} w-full text-left`} aria-selected={on} onClick={() => void openItem(hit.item_id, hit.anchor)}>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-sm">{hit.title}</span>
                            <span className="hud-label !normal-case">{hit.published || hit.platform}</span>
                          </div>
                          <p className="text-sm text-muted">{hit.channel}{hit.snippet ? ` · ${hit.snippet}` : ""}{hit.anchor ? ` · #${hit.anchor}` : ""}</p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {hits.length === 0 ? <Empty>No transcripts match those filters.</Empty> : null}
              </Panel>
              </PanelBoundary>
            </div>
          ) : null}

          <div data-nav-target="transcripts:panel:list" hidden={panel !== "reader" ? true : undefined}>
            <PanelBoundary name="Transcripts list" compact resetKey={snapshot}>
            {panel === "reader" && item ? (
              <Reader item={item} highlight={highlight} />
            ) : null}
            </PanelBoundary>
          </div>

          <PanelBoundary name="AUT" compact resetKey={snapshot}>
          <Panel title="AUT" kicker="retrieval" action={<HudButton variant="quiet" onClick={applyPreset}>Preset: last 50</HudButton>}>
            <SettingsList rows={aut} segmentKeys busy={Boolean(busy)} onSet={(key, value, channel) => void act({ type: "set", key, value, channel })} />
          </Panel>
          </PanelBoundary>
          <PanelBoundary name="CFG" compact resetKey={snapshot}>
          <Panel title="CFG" kicker="sources, rate limits, notes" action={<HudButton variant="quiet" aria-pressed={schedulesOpen} aria-expanded={schedulesOpen} onClick={() => setSchedulesOpen((open) => !open)}>Schedules</HudButton>}>
            <SettingsList rows={cfg} busy={Boolean(busy)} onSet={(key, value, channel) => void act({ type: "set", key, value, channel })} />
          </Panel>
          </PanelBoundary>
          {schedulesOpen ? (
            <div ref={schedulesRef} data-ytt-schedules>
              <PanelBoundary name="Schedules" compact resetKey={scheduleSources}>
                <YttSchedules reloadKey={scheduleSources} />
              </PanelBoundary>
            </div>
          ) : null}
        </div>
      </section>

      {advancedOpen ? (
        <div ref={advancedRef} data-ytt-advanced>
          <PanelBoundary name="Advanced" compact resetKey={snapshot}>
            <YttAdvanced snapshot={snapshot} reloadKey={JSON.stringify(saved)} onApply={(next) => { setFilters({ sort: "date", query: "", ...next }); setPanel("search"); }} />
          </PanelBoundary>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="hud-label">{label}</dt>
      <dd className="truncate text-sm text-fg">{safeText(value)}</dd>
    </div>
  );
}

/** 1.2.16: the newest Second Brain run as words: kind, a dry-run badge, when it finished (ET), and its counts. */
function LastRun({ run: raw }: { run: unknown }) {
  const run: RunRecord | null = normalizeRun(raw);
  if (!run) {
    return (
      <div className="col-span-2" data-ytt-last-run="none">
        <dt className="hud-label">Last run</dt>
        <dd className="text-sm text-muted">No run yet</dd>
      </div>
    );
  }
  const parts = runCountParts(run);
  const when = run.finished ? `finished ${runWhen(run.finished)}` : run.started ? `started ${runWhen(run.started)}, not finished` : "no times recorded";
  return (
    <div className="col-span-2 min-w-0" data-ytt-last-run={run.dry_run ? "dry-run" : "run"}>
      <dt className="hud-label">Last run</dt>
      <dd className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fg">
        <span>{runKindLabel(run)}</span>
        {run.dry_run ? (
          <span className="border border-accent/50 bg-accent/10 px-1.5 font-mono text-[0.6875rem] uppercase leading-5 tracking-[0.08em] text-accent" data-ytt-dry-run>
            dry run
          </span>
        ) : null}
        <span className="text-muted">{when}</span>
      </dd>
      {parts.length ? (
        <dd className="mt-0.5 flex flex-wrap gap-x-2 text-sm text-muted" data-ytt-run-counts>
          {parts.map((part, index) => (
            <span key={part.key} className={part.warn ? "text-down" : undefined}>
              {index > 0 ? <span aria-hidden className="mr-2 text-line">·</span> : null}
              {part.text}
            </span>
          ))}
        </dd>
      ) : null}
    </div>
  );
}

function GrabBox({
  grab,
  setGrab,
  busy,
  onSubmit,
}: {
  grab: { url: string; first: number; follow: boolean; languages: string; whisper: boolean };
  setGrab: (next: { url: string; first: number; follow: boolean; languages: string; whisper: boolean }) => void;
  busy: boolean;
  onSubmit: () => void;
}) {
  return (
    <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); if (grab.url.trim()) onSubmit(); }}>
      <label className="text-sm">
        <span className="hud-label mb-1 block">Video or playlist URL</span>
        <TextInput value={grab.url} onChange={(event) => setGrab({ ...grab, url: event.target.value })} placeholder="https://www.youtube.com/watch?v=…" aria-label="Video or playlist URL" />
      </label>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="hud-label mb-1 block">First N (playlist)</span>
          <HudInput type="number" min={0} value={grab.first} onChange={(event) => setGrab({ ...grab, first: Number(event.target.value) || 0 })} className="w-24" />
        </label>
        <label className="text-sm">
          <span className="hud-label mb-1 block">Languages</span>
          <HudInput value={grab.languages} onChange={(event) => setGrab({ ...grab, languages: event.target.value })} className="w-48" />
        </label>
        <HudCheckbox checked={grab.whisper} onChange={() => setGrab({ ...grab, whisper: !grab.whisper })}>Whisper for this grab</HudCheckbox>
        <HudCheckbox checked={grab.follow} onChange={() => setGrab({ ...grab, follow: !grab.follow })}>Follow this playlist</HudCheckbox>
        <HudButton variant="primary" type="submit" disabled={busy || !grab.url.trim()}>Get transcript</HudButton>
      </div>
      <p className="text-sm text-muted">Saved under 30 Resources/YouTube/One-Off, tagged one-off, deduped by video id. Whisper stays off unless you tick it.</p>
    </form>
  );
}

function SearchForm({
  filters,
  setFilters,
  channels,
  saved,
  saveName,
  setSaveName,
  onSave,
  onApply,
  onDelete,
}: {
  filters: TranscriptFilters;
  setFilters: (next: TranscriptFilters) => void;
  channels: string[];
  saved: SavedSearch[];
  saveName: string;
  setSaveName: (value: string) => void;
  onSave: () => void;
  onApply: (row: SavedSearch) => void;
  onDelete: (id: string) => void;
}) {
  const patch = (partial: Partial<TranscriptFilters>) => setFilters({ ...filters, ...partial });
  return (
    <div className="flex flex-col gap-2">
      <TextInput value={filters.query ?? ""} onChange={(event) => patch({ query: event.target.value })} placeholder='Phrase, AND / OR / NOT, or field: title:official' aria-label="Search query" />
      <div className="flex flex-wrap gap-2">
        <HudSelect value={filters.channel ?? ""} onChange={(event) => patch({ channel: event.target.value || undefined })} aria-label="Channel">
          <option value="">All channels</option>
          {channels.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </HudSelect>
        <HudInput type="date" value={filters.dateFrom ?? ""} onChange={(event) => patch({ dateFrom: event.target.value || undefined })} aria-label="From date" />
        <HudInput type="date" value={filters.dateTo ?? ""} onChange={(event) => patch({ dateTo: event.target.value || undefined })} aria-label="To date" />
        <HudInput type="number" min={0} placeholder="Min sec" className="w-24" value={filters.durationMinS ?? ""} onChange={(event) => patch({ durationMinS: event.target.value ? Number(event.target.value) : undefined })} aria-label="Minimum duration (seconds)" />
        <HudInput type="number" min={0} placeholder="Max sec" className="w-24" value={filters.durationMaxS ?? ""} onChange={(event) => patch({ durationMaxS: event.target.value ? Number(event.target.value) : undefined })} aria-label="Maximum duration (seconds)" />
        <HudInput placeholder="Source (yt-dlp-manual)" value={filters.source ?? ""} onChange={(event) => patch({ source: event.target.value || undefined })} aria-label="Transcript source" />
        <HudInput placeholder="Language" className="w-24" value={filters.language ?? ""} onChange={(event) => patch({ language: event.target.value || undefined })} aria-label="Language" />
        <HudInput placeholder="Tags (comma)" value={(filters.tags ?? []).join(",")} onChange={(event) => patch({ tags: event.target.value ? event.target.value.split(",").map((t) => t.trim()).filter(Boolean) : undefined })} aria-label="Tags" />
        <HudSelect value={filters.sort ?? "date"} onChange={(event) => patch({ sort: event.target.value === "relevance" ? "relevance" : "date" })} aria-label="Sort">
          <option value="date">Sort by date</option>
          <option value="relevance">Sort by relevance</option>
        </HudSelect>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <TextInput value={saveName} onChange={(event) => setSaveName(event.target.value)} placeholder="Save this search as…" aria-label="Saved search name" className="max-w-xs" />
        <HudButton variant="quiet" onClick={onSave} disabled={!saveName.trim()}>Save search</HudButton>
        {saved.map((row) => (
          <span key={row.id} className="inline-flex items-center gap-1">
            <HudButton variant="quiet" onClick={() => onApply(row)}>{row.name}</HudButton>
            <HudButton variant="quiet" icon aria-label={`Delete ${row.name}`} onClick={() => onDelete(row.id)}>×</HudButton>
          </span>
        ))}
      </div>
    </div>
  );
}

function Reader({ item, highlight }: { item: TranscriptItem; highlight: string | null }) {
  const platform = getPlatform(item.platform);
  return (
    <Panel
      title={item.title}
      kicker={`${item.channel} · ${item.duration || ""} · ${item.transcript_source || item.status}`}
      action={
        <a className="hud-btn hud-btn--primary" href={item.watch_url} target="_blank" rel="noreferrer">Watch on {platform.label}</a>
      }
    >
      <p className="mb-3 text-sm text-muted">{item.published || ""} · {item.language || ""} · {item.origin} · {item.privacy || "local"}</p>
      <ol className="flex flex-col">
        {item.segments.map((seg) => (
          <SegmentLine key={seg.anchor} item={item} seg={seg} active={highlight === seg.anchor} />
        ))}
      </ol>
      {item.segments.length === 0 ? <Empty>No transcript lines for this item.</Empty> : null}
    </Panel>
  );
}

function SegmentLine({ item, seg, active }: { item: TranscriptItem; seg: TranscriptSegment; active: boolean }) {
  return (
    <li data-nav-target={`transcripts:${item.item_id}:${seg.anchor}`} data-ytt-anchor={seg.anchor} className={active ? "ytt-hit" : undefined}>
      <a href={seg.url} target="_blank" rel="noreferrer" className={`ytt-line ${active ? "ytt-line--on" : ""}`}>
        <span className="hud-label w-16 shrink-0 !normal-case tabular-nums tracking-normal">{clock(seg.t)}</span>
        <span className="text-sm">{seg.text}</span>
      </a>
    </li>
  );
}

function clock(t: number): string {
  const s = Math.max(0, Math.floor(t));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const rest = `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
  return hh ? `${hh}:${rest}` : rest;
}

function SettingKey({ value }: { value: string }) {
  const parts = settingKeySegments(value);
  return (
    <HudSectionLabel className="ytt-set-keytext">
      {parts.map((part, i) => (
        <span key={i} className="ytt-key-seg">
          {part}
          {i < parts.length - 1 ? <wbr /> : null}
        </span>
      ))}
    </HudSectionLabel>
  );
}

/** 1.2.7 items 1-2: key and control share the first line, help spans the row, list/long values get a full-width control. */
function SettingsList({ rows, busy, onSet }: { rows: Snapshot["settings"]; busy: boolean; onSet: (key: string, value: string, channel?: string) => void; segmentKeys?: boolean }) {
  if (!rows.length) return null; // B15: blank until the settings snapshot loads
  return (
    <ul className="ytt-set-list">
      {rows.map((row) => (
        <li key={row.key} data-setting-key={row.key} className={`ytt-set ${settingRowWide(row) ? "ytt-set--wide" : ""}`}>
          <div className="ytt-set-key">
            <SettingKey value={row.key} />
          </div>
          <div className="ytt-set-ctl">
            <SettingControl row={row} wide={settingRowWide(row)} disabled={busy} onSet={(value) => onSet(row.key, value)} />
            {Array.isArray(row.value) && row.value.length ? (
              <ol className="ytt-set-chips" aria-label={`${row.key} in order`} data-setting-chips={row.key}>
                {row.value.map((item, index) => (
                  <li key={`${index}-${String(item)}`}>
                    <span className="hud-num">{index + 1}</span> {String(item)}
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
          {row.help ? <p className="ytt-set-help text-sm text-muted">{row.help}</p> : null}
        </li>
      ))}
    </ul>
  );
}

function SettingControl({ row, wide, disabled, onSet }: { row: Snapshot["settings"][number]; wide: boolean; disabled: boolean; onSet: (value: string) => void }) {
  const value = settingDisplayValue(row);
  if (row.type === "bool") {
    return <HudCheckbox checked={row.value === true || value === "true"} disabled={disabled} onChange={() => onSet(row.value === true || value === "true" ? "false" : "true")}>{row.value === true || value === "true" ? "On" : "Off"}</HudCheckbox>;
  }
  if (row.type.startsWith("choice:")) {
    const choices = row.type.slice("choice:".length).split("|").filter(Boolean);
    return (
      <HudSelect disabled={disabled} value={value} onChange={(event) => onSet(event.target.value)} aria-label={row.key}>
        {choices.map((choice) => (
          <option key={choice} value={choice}>{choice}</option>
        ))}
      </HudSelect>
    );
  }
  if (wide) {
    return <WrapField value={value} disabled={disabled} label={row.key} placeholder={row.type === "list" ? "comma separated" : undefined} onCommit={onSet} />;
  }
  return <HudInput className="w-full" disabled={disabled} defaultValue={value} title={value || undefined} aria-label={row.key} placeholder={row.type === "list" ? "comma separated" : undefined} onBlur={(event) => { if (event.target.value !== value) onSet(event.target.value); }} />;
}

/**
 * 1.2.8 item 1: list and path values (sources.order, sources.manual.path) are shown whole. A one-line input cut the value
 * at 'dat' at 1024 px; this wraps it and grows with its content. Enter commits (it never adds a line break).
 */
function WrapField({ value, disabled, label, placeholder, onCommit }: { value: string; disabled: boolean; label: string; placeholder?: string; onCommit: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    fit();
    const host = el.parentElement;
    if (!host || typeof ResizeObserver === "undefined") return;
    let width = host.clientWidth;
    const watch = new ResizeObserver(() => {
      if (host.clientWidth !== width) {
        width = host.clientWidth;
        fit();
      }
    });
    watch.observe(host);
    return () => watch.disconnect();
  }, [value]);
  return (
    <HudTextArea
      ref={ref}
      rows={1}
      spellCheck={false}
      className="ytt-set-area w-full"
      disabled={disabled}
      defaultValue={value}
      title={value || undefined}
      aria-label={label}
      placeholder={placeholder}
      onInput={(event) => {
        const el = event.currentTarget;
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight + 2}px`;
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        const next = event.target.value.replace(/\s*[\r\n]+\s*/g, "");
        if (next !== value) onCommit(next);
      }}
    />
  );
}

