import { useEffect } from "react";
import { Activity, ArrowUpRight, ExternalLink, RefreshCw, Settings2 } from "lucide-react";
import { fmtCoord, focusHazard, KIND_ICON, MAG_FLOORS, magLabel, SEVERITY_TONE, useVisibleHazards, WINDOW_LABEL } from "@/components/hud/hazard-ui";
import { FlatMap } from "@/components/hud/flat-map";
import { HudCheckbox, HudRadio, HudRadioGroup, hudRowClass } from "@/components/hud/controls";
import { AlertsTicker, MarketTape } from "@/components/hud/ops-panels";
import { ageLabel, HudPanel, Stat } from "@/components/hud/panel";
import { useClock, useDesktop } from "@/components/hud/use-desktop";
import { useGlobe } from "@/lib/desk/globe-store";
import { HAZARD_KINDS, HAZARD_WINDOWS, hazardSourceLabel, KIND_LABEL, stormClass } from "@/lib/desk/hazard-sources";
import { SEVERITY_LABEL, useHazards } from "@/lib/desk/hazard-store";
import { useDesk } from "@/lib/desk/store";

/** Keeps the hazard feeds loaded app-wide (GEO, the brief, AUT alerts) at the user's refresh interval. */
export function HazardRunner() {
  const refreshMin = useHazards((s) => s.refreshMin);
  const refresh = useHazards((s) => s.refresh);
  useEffect(() => {
    const first = window.setTimeout(() => void refresh(), 2500);
    const timer = refreshMin > 0 ? window.setInterval(() => void refresh(), refreshMin * 60_000) : null;
    return () => {
      window.clearTimeout(first);
      if (timer) window.clearInterval(timer);
    };
  }, [refreshMin, refresh]);
  return null;
}

export function HazardSummary({ className = "" }: { className?: string }) {
  const events = useVisibleHazards();
  const status = useHazards((s) => s.status);
  const loadedAt = useHazards((s) => s.loadedAt);
  const results = useHazards((s) => s.results);
  const refresh = useHazards((s) => s.refresh);
  const window = useHazards((s) => s.window);
  const setView = useDesk((s) => s.setView);
  useClock(30_000);
  const quakes = events.filter((e) => e.kind === "quake");
  const big = quakes.filter((e) => (e.magnitude ?? 0) >= 5).length;
  const volcanoes = events.filter((e) => e.kind === "volcano");
  const storms = events.filter((e) => e.kind === "storm" && e.ongoing);
  const top = [...events].sort((a, b) => b.severity - a.severity || (b.magnitude ?? 0) - (a.magnitude ?? 0)).slice(0, 5);
  return (
    <HudPanel
      label="Hazards"
      meta={status === "loading" ? "syncing…" : loadedAt ? `${WINDOW_LABEL[window]} · ${ageLabel(loadedAt)}` : "—"}
      icon={Activity}
      className={className}
      bodyClassName="hud-scroll overflow-y-auto p-3"
      action={
        <button type="button" className="hud-chip" onClick={() => void refresh()} disabled={status === "loading"} title="Reload every hazard feed now">
          <RefreshCw className={`size-3 ${status === "loading" ? "animate-spin" : ""}`} /> Refresh
        </button>
      }
    >
      <div className="grid grid-cols-4 gap-1.5">
        <Stat label="Quakes" value={quakes.length} />
        <Stat label="M5+" value={big} tone={big ? "text-warn" : ""} />
        <Stat label="Volcano" value={volcanoes.length} />
        <Stat label="Storms" value={storms.length} tone={storms.some((s) => s.severity >= 2) ? "text-down" : ""} />
      </div>
      <p className="hud-label mt-3 mb-1 !text-[9.5px]">Highest severity</p>
      {top.length === 0 ? (
        <p className="text-sm text-muted">{status === "loading" ? "Loading hazard feeds…" : "Nothing in this window with the layers that are on."}</p>
      ) : (
        <ol className="grid gap-1">
          {top.map((event) => {
            const Icon = KIND_ICON[event.kind];
            return (
              <li key={event.id}>
                <button type="button" data-hazard-id={event.id} className="grid w-full grid-cols-[1rem_3.2rem_1fr] items-baseline gap-1.5 text-left text-[13px] leading-snug text-fg hover:text-accent" onClick={() => focusHazard(event)}>
                  <Icon className={`size-3 self-center ${SEVERITY_TONE[event.severity]}`} aria-hidden />
                  <span className={`hud-num text-[11px] ${SEVERITY_TONE[event.severity]}`}>{magLabel(event)}</span>
                  <span className="truncate">{event.kind === "quake" ? event.place || event.title : event.title}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <p className="hud-label mt-3 mb-1 !text-[9.5px]">Sources in use</p>
      <ul className="grid gap-0.5 text-[12px]">
        {HAZARD_KINDS.map((kind) => {
          const r = results[kind];
          return (
            <li key={kind} className="grid grid-cols-[5.5rem_1fr] gap-1">
              <span className="text-muted">{KIND_LABEL[kind].split(" ")[0]}</span>
              <span className={r?.error ? "text-down" : "text-fg"} title={r?.skipped.map((s) => `${hazardSourceLabel(s.id)}: ${s.reason}`).join("\n")}>
                {r ? (r.used.length ? r.used.map(hazardSourceLabel).map((l) => l.split(" ")[0]).join(" + ") : "all sources failed") : "—"}
                {r && r.skipped.length ? <span className="text-warn"> · {r.skipped.length} skipped</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
      <button type="button" className="hud-chip mt-3" onClick={() => setView("settings")} title="Choose and order hazard sources in Settings">
        <Settings2 className="size-3" /> Sources · CFG <ArrowUpRight className="size-3" />
      </button>
    </HudPanel>
  );
}

export function HazardLayersPanel({ className = "" }: { className?: string }) {
  const layers = useHazards((s) => s.layers);
  const setLayer = useHazards((s) => s.setLayer);
  const window = useHazards((s) => s.window);
  const setWindow = useHazards((s) => s.setWindow);
  const minQuakeMag = useHazards((s) => s.minQuakeMag);
  const setMinQuakeMag = useHazards((s) => s.setMinQuakeMag);
  const resetView = useGlobe((s) => s.resetView);
  return (
    <HudPanel label="Hazard layers" meta="time · type" className={className} bodyClassName="p-2">
      <div className="grid gap-px" role="group" aria-label="Hazard types">
        {HAZARD_KINDS.map((kind) => {
          const Icon = KIND_ICON[kind];
          return (
            <HudCheckbox key={kind} checked={layers[kind]} onChange={() => setLayer(kind, !layers[kind])}>
              <span className="inline-flex items-center gap-1.5">
                <Icon className="size-3 text-accent" aria-hidden /> {KIND_LABEL[kind]}
              </span>
            </HudCheckbox>
          );
        })}
        <HudCheckbox checked={layers.tracks} disabled={!layers.storm} onChange={() => setLayer("tracks", !layers.tracks)}>
          Storm tracks (past + forecast)
        </HudCheckbox>
        <HudCheckbox checked={layers.cones} disabled={!layers.storm} onChange={() => setLayer("cones", !layers.cones)}>
          Forecast cones
        </HudCheckbox>
      </div>
      <div className="mt-2 border-t border-line pt-2">
        <p className="hud-label mb-1 !text-[9.5px]">Time window</p>
        <HudRadioGroup label="Time window">
          {HAZARD_WINDOWS.map((w) => (
            <HudRadio key={w} checked={window === w} onChange={() => setWindow(w)}>
              {WINDOW_LABEL[w]}
            </HudRadio>
          ))}
        </HudRadioGroup>
        <p className="hud-label mt-2 mb-1 !text-[9.5px]">Quake magnitude ≥</p>
        <HudRadioGroup label="Minimum quake magnitude">
          {MAG_FLOORS.map((m) => (
            <HudRadio key={m} checked={minQuakeMag === m} onChange={() => setMinQuakeMag(m)}>
              {m === 0 ? "All" : m.toFixed(1)}
            </HudRadio>
          ))}
        </HudRadioGroup>
        <p className="mt-1.5 text-[11px] leading-snug text-muted">Elevated volcanoes and active storms stay on whatever the window. Feeds: 7 d lists M2.5+, 30 d M4.5+.</p>
        <button type="button" onClick={resetView} className="hud-chip mt-2">
          Reset view
        </button>
      </div>
    </HudPanel>
  );
}

export function HazardList({ className = "" }: { className?: string }) {
  const events = useVisibleHazards();
  const selectedId = useHazards((s) => s.selectedId);
  const status = useHazards((s) => s.status);
  const error = useHazards((s) => s.error);
  useClock(60_000);
  const rows = events.slice(0, 250);
  return (
    <HudPanel label="Event list" meta={status === "loading" ? "syncing…" : `${rows.length}${events.length > rows.length ? ` of ${events.length}` : ""}`} icon={Activity} className={className} bodyClassName="hud-scroll overflow-y-auto">
      {error ? <p className="border-b border-line px-3 py-1.5 text-[11.5px] text-warn">{error}</p> : null}
      {rows.length === 0 ? (
        <p className="p-3 text-sm text-muted">{status === "loading" ? "Loading…" : "No events match the layers and time window."}</p>
      ) : (
        <ul>
          {rows.map((event) => {
            const Icon = KIND_ICON[event.kind];
            return (
              <li key={event.id}>
                <button
                  type="button"
                  data-hazard-id={event.id}
                  aria-current={event.id === selectedId ? "true" : undefined}
                  className={hudRowClass(event.id === selectedId, "grid w-full grid-cols-[1rem_3.4rem_1fr_auto] items-center gap-2 px-3 py-1.5 text-left")}
                  onClick={() => focusHazard(event)}
                >
                  <Icon className={`size-3 ${SEVERITY_TONE[event.severity]}`} aria-label={KIND_LABEL[event.kind]} />
                  <span className={`hud-num text-[11.5px] ${SEVERITY_TONE[event.severity]}`}>{magLabel(event)}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] text-fg">{event.kind === "quake" ? event.place || event.title : event.title}</span>
                    <span className="hud-num block truncate text-[10.5px] text-muted">
                      {fmtCoord(event.lat, event.lon)} · {hazardSourceLabel(event.source).split(" ")[0]}
                      {event.alsoIn?.length ? ` +${event.alsoIn.length}` : ""}
                    </span>
                  </span>
                  <span className="hud-num text-[10.5px] text-muted">{event.ongoing && event.kind !== "quake" ? "live" : ageLabel(event.time)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </HudPanel>
  );
}

export function HazardDetails({ className = "" }: { className?: string }) {
  const events = useVisibleHazards();
  const selectedId = useHazards((s) => s.selectedId);
  const select = useHazards((s) => s.select);
  const event = events.find((e) => e.id === selectedId) ?? null;
  return (
    <HudPanel label="Details" meta={event ? KIND_LABEL[event.kind] : "select an event"} className={className} bodyClassName="hud-scroll overflow-y-auto p-3" action={event ? <button type="button" className="hud-chip" onClick={() => select(null)}>Clear</button> : null}>
      {!event ? (
        <p className="text-sm text-muted">Click an event in the list or on the globe to focus it and read its details.</p>
      ) : (
        <div className="grid gap-2" data-hazard-details={event.id}>
          <p className="text-[15px] font-semibold leading-snug text-fg">{event.title}</p>
          <div className="grid grid-cols-3 gap-1.5">
            <Stat label={event.kind === "quake" ? "Magnitude" : event.kind === "storm" ? "Max wind" : "Alert"} value={magLabel(event)} tone={SEVERITY_TONE[event.severity]} />
            <Stat label="Severity" value={SEVERITY_LABEL[event.severity]} tone={SEVERITY_TONE[event.severity]} />
            <Stat label={event.kind === "quake" ? "Depth" : "Updated"} value={event.kind === "quake" ? (event.depthKm != null ? `${Math.round(event.depthKm)} km` : "—") : ageLabel(event.time) || "—"} />
          </div>
          <dl className="grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-0.5 text-[12.5px]">
            <dt className="text-muted">Location</dt>
            <dd className="hud-num text-fg" data-lat={event.lat} data-lon={event.lon}>{fmtCoord(event.lat, event.lon)}</dd>
            {event.place ? (
              <>
                <dt className="text-muted">Place</dt>
                <dd className="text-fg">{event.place}</dd>
              </>
            ) : null}
            <dt className="text-muted">Time</dt>
            <dd className="text-fg">{new Date(event.time).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</dd>
            {event.level ? (
              <>
                <dt className="text-muted">Level</dt>
                <dd className="text-fg">{event.level}</dd>
              </>
            ) : null}
            {event.kind === "storm" ? (
              <>
                <dt className="text-muted">Category</dt>
                <dd className="text-fg">{stormClass(event.magnitude)}</dd>
                <dt className="text-muted">Track</dt>
                <dd className="text-fg">
                  {event.track?.length ? `${event.track.filter((p) => !p.forecast).length} past · ${event.track.filter((p) => p.forecast).length} forecast` : "none published"}
                  {event.cone?.length ? " · cone" : ""}
                </dd>
              </>
            ) : null}
            <dt className="text-muted">Source</dt>
            <dd className="text-fg">
              {hazardSourceLabel(event.source)}
              {event.alsoIn?.length ? <span className="text-muted"> · also {event.alsoIn.map(hazardSourceLabel).join(", ")}</span> : null}
            </dd>
          </dl>
          {event.summary ? <p className="text-[12.5px] leading-relaxed text-fg/90">{event.summary}</p> : null}
          <a href={event.url} target="_blank" rel="noreferrer" className="hud-chip w-fit">
            Source page <ExternalLink className="size-3" />
          </a>
        </div>
      )}
    </HudPanel>
  );
}

/** GEO: natural hazards over the live globe, laid out like Ops. */
export function HazardsPage() {
  const desktop = useDesktop();
  if (!desktop) {
    return (
      <div className="grid gap-3">
        <HazardSummary />
        <div className="hud-panel overflow-hidden">
          <FlatMap />
        </div>
        <HazardDetails />
        <HazardList className="max-h-[32rem]" />
        <HazardLayersPanel />
      </div>
    );
  }
  return (
    <div className="pointer-events-none fixed top-10 right-0 bottom-0 left-14 z-10" data-page="geo">
      <div data-hud-zone="left" className="absolute top-3 bottom-11 left-3 hidden w-[19rem] flex-col gap-2 lg:flex 2xl:w-[21rem]">
        <HazardSummary className="min-h-0 flex-1" />
        <HazardLayersPanel className="shrink-0" />
      </div>
      <div data-hud-zone="right" className="absolute top-3 right-3 bottom-11 flex w-[21rem] flex-col gap-2 2xl:w-[23rem]">
        <HazardList className="min-h-0 flex-[3]" />
        <HazardDetails className="min-h-0 flex-[2]" />
      </div>
      <div className="absolute top-3 right-[22.5rem] left-3 lg:left-[20.5rem] 2xl:right-[24.5rem] 2xl:left-[22.5rem]">
        <div data-hud-zone="top" className="mx-auto w-full max-w-[44rem]">
          <AlertsTicker className="w-full" />
        </div>
      </div>
      <div className="absolute right-[22.5rem] bottom-11 left-3 flex justify-center lg:left-[20.5rem] 2xl:right-[24.5rem] 2xl:left-[22.5rem]">
        <div data-hud-zone="bottom" className="hud-panel pointer-events-auto flex w-full max-w-[44rem] items-center gap-3 px-3 py-1.5 text-[11.5px] text-muted">
          <span className="hud-label !text-[9.5px]">Legend</span>
          <span className="text-muted">● info</span>
          <span className="text-accent">● minor</span>
          <span className="text-warn">● moderate</span>
          <span className="text-down">● major</span>
          <span className="ml-auto">Size = magnitude / wind · dashed = forecast · source order in CFG</span>
        </div>
      </div>
      <div data-hud-zone="bottom" className="absolute inset-x-0 bottom-0">
        <MarketTape />
      </div>
    </div>
  );
}
