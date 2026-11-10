import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { geoNaturalEarth1, geoPath, type GeoPermissibleObjects } from "d3-geo";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { countryById } from "@/lib/desk/gazetteer";
import { useGlobe } from "@/lib/desk/globe-store";
import { heatLevel, useMapData } from "@/lib/desk/map-data";
import { useDesk } from "@/lib/desk/store";
import { worldCollection, worldFeatures } from "@/lib/desk/world";
import { focusHazard, magLabel, useVisibleHazards } from "@/components/hud/hazard-ui";
import { isImmersive } from "@/components/hud/nav";
import { useHazards } from "@/lib/desk/hazard-store";
import { useUi } from "@/lib/desk/ui-store";

const SEV_VAR = ["var(--color-muted)", "var(--color-accent)", "var(--color-warn)", "var(--color-down)"];

export const VB_W = 960;
export const VB_H = 500;

const projection = geoNaturalEarth1().fitExtent(
  [
    [8, 12],
    [VB_W - 8, VB_H - 12],
  ],
  worldCollection as GeoPermissibleObjects,
);
const landPath = geoPath(projection);
const sphereD = landPath({ type: "Sphere" }) ?? "";
const graticuleD = buildGraticule(landPath);
const countryD = worldFeatures.map((shape) => ({ id: String(shape.id ?? "").padStart(3, "0"), d: landPath(shape) ?? "" })).filter((item) => item.d);

function buildGraticule(draw: (shape: { type: "LineString"; coordinates: number[][] }) => string | null | undefined): string {
  const parts: string[] = [];
  for (let lon = -180; lon <= 180; lon += 30) {
    const d = draw({ type: "LineString", coordinates: Array.from({ length: 33 }, (_, index) => [lon, -80 + (160 * index) / 32]) });
    if (d) parts.push(d);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const d = draw({ type: "LineString", coordinates: Array.from({ length: 73 }, (_, index) => [-180 + (360 * index) / 72, lat]) });
    if (d) parts.push(d);
  }
  return parts.join("");
}

/** Project lon/lat to the flat map's viewBox. */
export function projectPoint(lon: number, lat: number): { x: number; y: number } | null {
  const point = projection([lon, lat]);
  return point ? { x: point[0], y: point[1] } : null;
}

/** The static world picture: used inside the interactive map and for the PNG share. */
export const FlatMapSvg = forwardRef<
  SVGSVGElement,
  { counts: Map<string, number>; activeCountryId: string | null; hoverCountry?: string | null; k?: number; tx?: number; ty?: number; className?: string }
>(function FlatMapSvg({ counts, activeCountryId, hoverCountry = null, k = 1, tx = 0, ty = 0, className = "" }, ref) {
  return (
    <svg ref={ref} viewBox={`0 0 ${VB_W} ${VB_H}`} className={`block h-full w-full ${className}`} role="img" aria-label="World map of news coverage">
      <rect className="world-sky" width={VB_W} height={VB_H} />
      <g transform={`translate(${tx} ${ty}) scale(${k})`}>
        {sphereD ? <path d={sphereD} className="world-disc" /> : null}
        {graticuleD ? <path d={graticuleD} className="world-graticule" /> : null}
        {countryD.map(({ id, d }) => {
          const count = counts.get(id) ?? 0;
          const level = heatLevel(count);
          const on = activeCountryId === id || hoverCountry === id;
          return (
            <path key={id} d={d} data-country={id} className={`world-land ${level ? `heat-${level}` : ""} ${on ? "is-on" : ""}`}>
              <title>
                {countryById(id)?.name ?? "Country"}
                {count ? ` · ${count} ${count === 1 ? "story" : "stories"}` : ""}
              </title>
            </path>
          );
        })}
      </g>
    </svg>
  );
});

function clusterPoints<T extends { x: number; y: number }>(items: T[], reach: number): T[][] {
  const used = new Array(items.length).fill(false);
  const groups: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    if (used[i]) continue;
    const group = [items[i]!];
    used[i] = true;
    const queue = [items[i]!];
    while (queue.length) {
      const current = queue.pop()!;
      for (let j = 0; j < items.length; j++) {
        if (used[j]) continue;
        if (Math.hypot(current.x - items[j]!.x, current.y - items[j]!.y) <= reach) {
          used[j] = true;
          group.push(items[j]!);
          queue.push(items[j]!);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

/**
 * Interactive 2D map (d3-geo Natural Earth). It is the WebGL fallback, the "Flat" quality,
 * and the phone view. Selection, hover, and pin mode are shared with the globe.
 */
export function FlatMap({ className = "", showZoom = true }: { className?: string; showZoom?: boolean }) {
  const map = useMapData();
  const pins = useDesk((s) => s.mapPins) ?? [];
  const addMapPin = useDesk((s) => s.addMapPin);
  const selected = useGlobe((s) => s.selected);
  const select = useGlobe((s) => s.select);
  const hoverCountry = useGlobe((s) => s.hoverCountry);
  const pinMode = useGlobe((s) => s.pinMode);
  const setPinMode = useGlobe((s) => s.setPinMode);
  const resetSeq = useGlobe((s) => s.resetSeq);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; ox: number; oy: number; moved: boolean } | null>(null);
  const view = useRef({ k: 1, tx: 0, ty: 0 });
  const [k, setK] = useState(1);
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  const [frameW, setFrameW] = useState(960);
  view.current = { k, tx, ty };
  const deskView = useDesk((s) => s.view);
  const hudBase = useUi((s) => s.hudBase);
  const hazardMode = deskView === "geo" || (!isImmersive(deskView) && hudBase === "geo");
  const hazardEvents = useVisibleHazards();
  const hazardLayers = useHazards((s) => s.layers);
  const hazardSelected = useHazards((s) => s.selectedId);
  const hazardDots = useMemo(
    () =>
      hazardMode
        ? hazardEvents.flatMap((event) => {
            const point = projectPoint(event.lon, event.lat);
            return point ? [{ event, x: point.x * k + tx, y: point.y * k + ty }] : [];
          })
        : [],
    [hazardMode, hazardEvents, k, tx, ty],
  );
  const hazardLines = useMemo(() => {
    if (!hazardMode || !hazardLayers.storm) return [];
    const out: { id: string; d: string; dashed: boolean; sev: number }[] = [];
    const toPath = (pts: { lat: number; lon: number }[]) =>
      pts
        .map((p) => projectPoint(p.lon, p.lat))
        .filter((p): p is { x: number; y: number } => Boolean(p))
        .map((p, i) => `${i ? "L" : "M"}${(p.x * k + tx).toFixed(1)},${(p.y * k + ty).toFixed(1)}`)
        .join("");
    for (const event of hazardEvents) {
      if (event.kind !== "storm") continue;
      if (hazardLayers.tracks && event.track?.length) {
        const past = event.track.filter((p) => !p.forecast);
        const future = event.track.filter((p) => p.forecast);
        if (past.length > 1) out.push({ id: `${event.id}p`, d: toPath(past), dashed: false, sev: event.severity });
        if (future.length) out.push({ id: `${event.id}f`, d: toPath([past.at(-1) ?? event, ...future]), dashed: true, sev: event.severity });
      }
      if (hazardLayers.cones) for (const [i, ring] of (event.cone ?? []).entries()) out.push({ id: `${event.id}c${i}`, d: `${toPath(ring.map(([lon, lat]) => ({ lat, lon })))}Z`, dashed: true, sev: event.severity });
    }
    return out;
  }, [hazardMode, hazardEvents, hazardLayers, k, tx, ty]);

  const activeArticle = selected?.type === "article" ? map.displayed.find((item) => item.url === selected.url) ?? null : null;
  const activeCountryId = selected?.type === "country" ? selected.id : activeArticle?.countryId ?? null;

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => setFrameW(frame.clientWidth || 960);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (resetSeq === 0) return;
    view.current = { k: 1, tx: 0, ty: 0 };
    setK(1);
    setTx(0);
    setTy(0);
  }, [resetSeq]);

  const reach = (30 / Math.max(frameW, 1)) * VB_W;
  const dots = useMemo(() => {
    const placed = map.locations.flatMap((location) => {
      const point = projectPoint(location.lng, location.lat);
      return point ? [{ location, x: point.x * k + tx, y: point.y * k + ty }] : [];
    });
    return clusterPoints(placed, reach).map((group) => ({
      key: group.map((item) => item.location.key).join("|"),
      x: group.reduce((sum, item) => sum + item.x, 0) / group.length,
      y: group.reduce((sum, item) => sum + item.y, 0) / group.length,
      articles: group.flatMap((item) => item.location.articles),
      fresh: group.some((item) => item.location.freshest !== null && item.location.freshest < 120),
    }));
  }, [map.locations, k, tx, ty, reach]);

  const pinDots = useMemo(
    () =>
      pins.flatMap((pin) => {
        const point = projectPoint(pin.lon, pin.lat);
        return point ? [{ pin, x: point.x * k + tx, y: point.y * k + ty }] : [];
      }),
    [pins, k, tx, ty],
  );

  function pointer(event: { clientX: number; clientY: number }) {
    const frame = frameRef.current;
    if (!frame) return null;
    const rect = frame.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return { x: ((event.clientX - rect.left) / rect.width) * VB_W, y: ((event.clientY - rect.top) / rect.height) * VB_H };
  }

  function zoomAt(px: number, py: number, factor: number) {
    const current = view.current;
    const next = Math.min(14, Math.max(1, current.k * factor));
    if (next === current.k) return;
    const ratio = next / current.k;
    const ntx = px - (px - current.tx) * ratio;
    const nty = py - (py - current.ty) * ratio;
    view.current = { k: next, tx: ntx, ty: nty };
    setK(next);
    setTx(ntx);
    setTy(nty);
  }
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element | null)?.closest?.("[data-map-ui]")) return;
      event.preventDefault();
      const rect = frame.getBoundingClientRect();
      zoomRef.current(((event.clientX - rect.left) / rect.width) * VB_W, ((event.clientY - rect.top) / rect.height) * VB_H, event.deltaY < 0 ? 1.18 : 1 / 1.18);
    };
    frame.addEventListener("wheel", onWheel, { passive: false });
    return () => frame.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div
      ref={frameRef}
      className={`relative aspect-[96/50] w-full touch-none overflow-hidden select-none ${pinMode ? "cursor-crosshair" : "cursor-grab"} ${className}`}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const pt = pointer(event);
        if (!pt) return;
        drag.current = { px: pt.x, py: pt.y, ox: tx, oy: ty, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current) return;
        const pt = pointer(event);
        if (!pt) return;
        const dx = pt.x - current.px;
        const dy = pt.y - current.py;
        if (Math.hypot(dx, dy) > 4) current.moved = true;
        if (current.moved) {
          setTx(current.ox + dx);
          setTy(current.oy + dy);
        }
      }}
      onPointerUp={(event) => {
        const current = drag.current;
        drag.current = null;
        if (!current || current.moved) return;
        const target = event.target as Element | null;
        if (target?.closest("[data-map-ui]")) return;
        const pt = pointer(event);
        if (!pt) return;
        if (pinMode) {
          const world = projection.invert?.([(pt.x - tx) / k, (pt.y - ty) / k]);
          if (!world || Math.abs(world[1]) > 90) return;
          const id = addMapPin({ lon: world[0], lat: world[1], title: "Pin" });
          select({ type: "pin", id });
          setPinMode(false);
          return;
        }
        const country = target?.closest?.("[data-country]")?.getAttribute("data-country");
        if (country) {
          select({ type: "country", id: country });
          return;
        }
        select(null);
      }}
    >
      <FlatMapSvg counts={map.counts} activeCountryId={activeCountryId} hoverCountry={hoverCountry} k={k} tx={tx} ty={ty} />
      {hazardMode ? (
        <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="pointer-events-none absolute inset-0 size-full" aria-hidden>
          {hazardLines.map((line) => (
            <path key={line.id} d={line.d} fill="none" stroke={SEV_VAR[Math.max(1, line.sev)]} strokeWidth={1.2} strokeDasharray={line.dashed ? "4 3" : undefined} opacity={0.85} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
      ) : null}
      {hazardDots.map(({ event, x, y }) => {
        const size = event.kind === "quake" ? 6 + Math.max(0, (event.magnitude ?? 0) - 2) * 3 : event.kind === "storm" ? 14 : 11;
        const on = event.id === hazardSelected;
        return (
          <button
            key={event.id}
            type="button"
            data-map-ui
            data-hazard-id={event.id}
            className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center"
            style={{ left: `${(x / VB_W) * 100}%`, top: `${(y / VB_H) * 100}%`, width: Math.max(size, 16), height: Math.max(size, 16) }}
            aria-label={`${event.title} ${magLabel(event)}`}
            title={`${event.title} · ${magLabel(event)}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              focusHazard(event);
            }}
          >
            <span
              className={`block border border-bg ${event.kind === "volcano" ? "rotate-45" : "rounded-full"}`}
              style={{ width: size, height: size, background: on ? "var(--color-fg)" : SEV_VAR[event.severity], opacity: 0.85 }}
            />
          </button>
        );
      })}
      {(hazardMode ? [] : dots).map((dot) => {
        const article = dot.articles[0];
        if (!article) return null;
        const count = dot.articles.length;
        const on = dot.articles.some((item) => selected?.type === "article" && selected.url === item.url);
        return (
          <button
            key={dot.key}
            type="button"
            data-map-ui
            className="absolute flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
            style={{ left: `${(dot.x / VB_W) * 100}%`, top: `${(dot.y / VB_H) * 100}%` }}
            aria-label={count > 1 ? `${count} stories here. ${article.title}` : article.title}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              select({ type: "article", url: article.url });
            }}
          >
            {count > 1 ? (
              <span className={`flex h-[18px] min-w-[18px] items-center justify-center rounded-full border px-1 font-mono text-[10px] leading-none font-semibold ${on ? "border-fg bg-fg text-bg" : dot.fresh ? "border-warn bg-[color-mix(in_srgb,var(--color-warn)_25%,var(--color-bg))] text-warn" : "border-accent bg-[color-mix(in_srgb,var(--color-accent)_22%,var(--color-bg))] text-accent"}`}>
                {count > 99 ? "99+" : count}
              </span>
            ) : (
              <span className={`size-2.5 rounded-full border-2 border-bg ${on ? "bg-fg" : dot.fresh ? "bg-warn" : "bg-accent"}`} />
            )}
          </button>
        );
      })}
      {(hazardMode ? [] : pinDots).map(({ pin, x, y }) => (
        <button
          key={pin.id}
          type="button"
          data-map-ui
          className="absolute flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
          style={{ left: `${(x / VB_W) * 100}%`, top: `${(y / VB_H) * 100}%` }}
          aria-label={pin.title}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            select({ type: "pin", id: pin.id });
          }}
        >
          <span className={`size-2.5 rotate-45 border-2 border-bg ${selected?.type === "pin" && selected.id === pin.id ? "bg-accent" : "bg-warn"}`} />
        </button>
      ))}
      {showZoom ? (
        <div data-map-ui className="absolute right-2 bottom-2 z-20 flex gap-1" onPointerDown={(event) => event.stopPropagation()}>
          <button type="button" className="hud-chip w-8 justify-center px-0" aria-label="Zoom in" onClick={() => zoomAt(VB_W / 2, VB_H / 2, 1.4)}>
            <Plus className="size-3.5" />
          </button>
          <button type="button" className="hud-chip w-8 justify-center px-0" aria-label="Zoom out" onClick={() => zoomAt(VB_W / 2, VB_H / 2, 1 / 1.4)}>
            <Minus className="size-3.5" />
          </button>
          <button type="button" className="hud-chip w-8 justify-center px-0" aria-label="Reset zoom" onClick={() => { view.current = { k: 1, tx: 0, ty: 0 }; setK(1); setTx(0); setTy(0); }}>
            <RotateCcw className="size-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
