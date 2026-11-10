import { useMemo, useRef, useState } from "react";
import { Download, Upload, BrainCircuit, MapPin, Images } from "lucide-react";
import { FlatMap, FlatMapSvg, projectPoint } from "@/components/hud/flat-map";
import { Inspector } from "@/components/hud/inspector";
import { LayersPanel } from "@/components/hud/layers-panel";
import { HudPanel } from "@/components/hud/panel";
import { useDesktop } from "@/components/hud/use-desktop";
import { ShareButton } from "@/components/desk/share";
import { useBrain } from "@/lib/brain/store";
import { useGlobe } from "@/lib/desk/globe-store";
import { MAP_KIND, isMapUrl, mapNoteBody, mapUrl, snapshotFromNote } from "@/lib/desk/map-file";
import { renderMapImage } from "@/lib/desk/map-image";
import { useMapData } from "@/lib/desk/map-data";
import { useDesk } from "@/lib/desk/store";
import { uid } from "@/lib/desk/time";
import type { Story } from "@/lib/desk/types";

/**
 * Map view. On desktop the globe in the shell's stage is the map; this view adds the tools around it:
 * coverage ranking, an editable inspector, pins, brain saves, export/import, and PNG share (drawn from the flat map).
 */
export function MapPage(_props: { stories: Story[] }) {
  const map = useMapData();
  const pins = useDesk((s) => s.mapPins) ?? [];
  const placements = useDesk((s) => s.mapPlacements) ?? [];
  const importMap = useDesk((s) => s.importMap);
  const notes = useBrain((s) => s.notes);
  const capture = useBrain((s) => s.capture);
  const removeNote = useBrain((s) => s.removeNote);
  const selected = useGlobe((s) => s.selected);
  const select = useGlobe((s) => s.select);
  const setHoverCountry = useGlobe((s) => s.setHoverCountry);
  const picture = useGlobe((s) => s.picture);
  const setPicture = useGlobe((s) => s.setPicture);
  const pinMode = useGlobe((s) => s.pinMode);
  const setPinMode = useGlobe((s) => s.setPinMode);
  const desktop = useDesktop();
  const fileRef = useRef<HTMLInputElement>(null);
  const shareRef = useRef<SVGSVGElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const brainSaves = useMemo(
    () => notes.filter((item) => item.sourceTag === "map" && isMapUrl(item.url)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [notes],
  );
  const activeCountryId = selected?.type === "country" ? selected.id : null;

  function downloadMap() {
    const payload = { kind: MAP_KIND, version: 1, exportedAt: new Date().toISOString(), id: uid(), at: new Date().toISOString(), pins, placements, articles: map.displayed };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = `nuzehub-map-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(href);
  }

  function onImport(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const error = importMap(JSON.parse(String(reader.result)));
        setNote(error ?? "Map imported. Markers and pins match that file.");
        if (!error) setPicture(true);
      } catch {
        setNote("That file was not valid JSON.");
      }
    };
    reader.readAsText(file);
  }

  function saveBrain() {
    const snapshot = { id: uid(), at: new Date().toISOString(), pins, placements, articles: map.displayed };
    const error = importMap({ kind: MAP_KIND, ...snapshot });
    if (error) {
      setNote(error);
      return;
    }
    void capture({
      title: `Map · ${new Date(snapshot.at).toLocaleString()}`,
      body: mapNoteBody(snapshot),
      sourceKind: "markdown",
      sourceTag: "map",
      url: mapUrl(snapshot.id),
      para: "resources",
      tags: ["map"],
    });
    setPicture(true);
    setNote("Map saved to the brain. Load it later to put the same markers back.");
  }

  function loadBrain(body: string) {
    const snapshot = snapshotFromNote(body);
    if (!snapshot) {
      setNote("That brain note has no map to load.");
      return;
    }
    const error = importMap(snapshot);
    setNote(error ?? "Loaded the brain save. The map is showing that picture.");
    if (!error) setPicture(true);
  }

  const toolbar = (
    <div className="hud-panel pointer-events-auto flex flex-wrap items-center gap-1.5 p-1.5">
      <button type="button" aria-pressed={pinMode} className="hud-chip" onClick={() => setPinMode(!pinMode)}>
        <MapPin className="size-3" /> {pinMode ? "Click to drop" : "Drop pin"}
      </button>
      <button type="button" aria-pressed={picture} className="hud-chip" onClick={() => setPicture(!picture)} title="Show only the saved brain picture">
        <Images className="size-3" /> {picture ? "Saved only" : "Live"}
      </button>
      <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
      <button type="button" className="hud-chip" onClick={downloadMap}>
        <Download className="size-3" /> Export
      </button>
      <button type="button" className="hud-chip" onClick={() => fileRef.current?.click()}>
        <Upload className="size-3" /> Import
      </button>
      <span className="hud-chipwrap contents">
      <ShareButton
        label="Share"
        getPayload={async () => {
          const svg = shareRef.current;
          if (!svg) throw new Error("The map is not ready to share.");
          const points = map.locations.flatMap((location) => {
            const point = projectPoint(location.lng, location.lat);
            return point ? [point] : [];
          });
          const image = await renderMapImage(svg, points);
          const stamp = new Date().toISOString().slice(0, 10);
          return {
            title: `NuzeHub map · ${new Date().toLocaleDateString()}`,
            text: `Map from NuzeHub. ${map.displayed.length} ${map.displayed.length === 1 ? "story" : "stories"} on the map.`,
            image: { ...image, filename: `nuzehub-map-${stamp}` },
          };
        }}
      />
      </span>
      <button type="button" className="hud-chip !text-accent" onClick={saveBrain}>
        <BrainCircuit className="size-3" /> To Brain
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onImport(file);
        }}
      />
    </div>
  );

  const coverage = (
    <HudPanel label="Coverage" meta={`${map.ranked.length} nations`} className="min-h-0 flex-1" bodyClassName="hud-scroll overflow-y-auto">
      {map.ranked.length === 0 ? (
        <p className="p-3 text-sm text-muted">No story has named a country yet. Refresh News, save a link on History, or load a brain save.</p>
      ) : (
        <ul onMouseLeave={() => setHoverCountry(null)}>
          {map.ranked.map(({ country, count }) => (
            <li key={country.id}>
              <button
                type="button"
                onMouseEnter={() => setHoverCountry(country.id)}
                onClick={() => select({ type: "country", id: country.id }, { lat: country.lat, lng: country.lon, altitude: 1.55 })}
                className={`grid w-full grid-cols-[2rem_1fr_5rem_2rem] items-center gap-2 border-b border-line/60 px-3 py-1.5 text-left text-[13px] hover:bg-surface-2 ${activeCountryId === country.id ? "bg-[color-mix(in_srgb,var(--color-accent)_10%,transparent)] text-fg" : "text-fg/85"}`}
              >
                <span className="hud-num text-[11px] text-accent">{country.iso2}</span>
                <span className="truncate">{country.name}</span>
                <span className="h-1 bg-line">
                  <span className="block h-full bg-accent" style={{ width: `${(count / Math.max(map.maxCount, 1)) * 100}%` }} />
                </span>
                <span className="hud-num text-right text-[12px] text-fg">{count}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </HudPanel>
  );

  const pinsPanel = (
    <HudPanel label="Pins" meta={String(pins.length)} className="max-h-[14rem] shrink-0" bodyClassName="hud-scroll overflow-y-auto">
      {pins.length === 0 ? (
        <p className="p-3 text-sm text-muted">Press Drop pin (or P), then click the globe.</p>
      ) : (
        <ul>
          {pins.map((pin) => (
            <li key={pin.id}>
              <button type="button" onClick={() => select({ type: "pin", id: pin.id }, { lat: pin.lat, lng: pin.lon, altitude: 1.5 })} className="flex w-full items-center gap-2 border-b border-line/60 px-3 py-1.5 text-left text-[13px] text-fg hover:bg-surface-2">
                <span aria-hidden className="size-2 rotate-45 bg-warn" />
                <span className="truncate">{pin.title || "Pin"}</span>
                <span className="hud-num ml-auto text-[10.5px] text-muted">
                  {pin.lat.toFixed(1)}, {pin.lon.toFixed(1)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </HudPanel>
  );

  const savesPanel = (
    <HudPanel label="Brain saves" meta={String(brainSaves.length)} className="max-h-[12rem] shrink-0" bodyClassName="hud-scroll overflow-y-auto">
      {brainSaves.length === 0 ? (
        <p className="p-3 text-sm text-muted">Save to Brain keeps the markers, pins, and country choices.</p>
      ) : (
        <ul>
          {brainSaves.map((item) => (
            <li key={item.id} className="flex items-center gap-2 border-b border-line/60 px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg">{item.title}</span>
              <button type="button" className="hud-chip" onClick={() => loadBrain(item.body)}>
                Load
              </button>
              <button type="button" className="hud-chip" onClick={() => removeNote(item.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </HudPanel>
  );

  const hiddenShareSvg = (
    <div aria-hidden className="pointer-events-none fixed -left-[9999px] top-0 h-[500px] w-[960px] opacity-0">
      <FlatMapSvg ref={shareRef} counts={map.counts} activeCountryId={activeCountryId} />
    </div>
  );

  if (!desktop) {
    return (
      <div className="grid gap-3">
        <div className="flex flex-wrap">{toolbar}</div>
        {note ? <p className="text-sm text-fg">{note}</p> : null}
        <div className="hud-panel overflow-hidden">
          <FlatMap />
        </div>
        <Inspector editable />
        <div className="flex max-h-[28rem] flex-col">{coverage}</div>
        {pinsPanel}
        {savesPanel}
        {hiddenShareSvg}
      </div>
    );
  }

  return (
    <div className="pointer-events-none fixed top-10 right-0 bottom-0 left-14 z-10">
      <div data-hud-zone="left" className="absolute top-3 bottom-3 left-3 hidden w-[19rem] flex-col gap-2 lg:flex">
        {coverage}
        <LayersPanel className="shrink-0" />
      </div>
      <div data-hud-zone="right" className="absolute top-3 right-3 bottom-3 flex w-[21rem] flex-col gap-2">
        <div className="hud-scroll min-h-0 flex-1 overflow-y-auto">
          {selected ? (
            <Inspector editable />
          ) : (
            <div className="hud-panel pointer-events-auto p-3">
              <p className="hud-label text-accent">Inspector</p>
              <p className="mt-1.5 text-sm text-muted">Click a country, a story column, or a pin on the globe. Stories can be moved to another country here.</p>
            </div>
          )}
        </div>
        {pinsPanel}
        {savesPanel}
      </div>
      <div data-hud-zone="top" className="pointer-events-none absolute top-3 right-[22.5rem] left-3 flex flex-col items-center gap-2 lg:left-[20.5rem]">
        {toolbar}
        {note ? (
          <button type="button" onClick={() => setNote(null)} className="hud-panel pointer-events-auto px-3 py-1.5 text-[12.5px] text-fg">
            {note}
          </button>
        ) : null}
      </div>
      {hiddenShareSvg}
    </div>
  );
}
