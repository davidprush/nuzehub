import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { globeCentreOffset } from "@/lib/desk/globe-centre";
import Globe, { type GlobeMethods } from "react-globe.gl";
import * as THREE from "three";
import { alpha, useHudColors } from "@/components/hud/theme-colors";
import { useReducedMotion } from "@/components/hud/use-desktop";
import { exchangeFor } from "@/lib/desk/exchanges";
import { countryById } from "@/lib/desk/gazetteer";
import { useGlobePrefs } from "@/lib/desk/globe-prefs";
import { useGlobe } from "@/lib/desk/globe-store";
import { heatLevel, useDeskData, useMapData, type MapArc, type MapLocation } from "@/lib/desk/map-data";
import { useDesk } from "@/lib/desk/store";
import { worldFeatures } from "@/lib/desk/world";
import { focusHazard, magLabel, useVisibleHazards } from "@/components/hud/hazard-ui";
import { isImmersive } from "@/components/hud/nav";
import { useHazards } from "@/lib/desk/hazard-store";
import { useUi } from "@/lib/desk/ui-store";
import type { HazardEvent } from "@/lib/desk/hazard-sources";
import { layoutTags, type Rect, type TagBox } from "@/lib/desk/tag-layout";

/** 1.2.6: selection highlight on the globe, off-white instead of #ffffff. */
const SELECTED_OFF_WHITE = "#f0f6fc";

type Feature = (typeof worldFeatures)[number];
type LabelDatum =
  | { kind: "pin"; id: string; lat: number; lng: number; text: string }
  | { kind: "quote"; id: string; lat: number; lng: number; text: string; up: boolean };
type RingDatum = { lat: number; lng: number; kind: "fresh" | "sel" | "hazard"; tone?: string };
type PathDatum = { id: string; points: [number, number][]; kind: "past" | "forecast" | "cone"; severity: number };
type TagDatum = { id: string; lat: number; lng: number; name: string; count: number; rank: number };

const HOME = { lat: 24, lng: 12, altitude: 2.25 };
const HEAT_ALPHA = [0, 0.1, 0.17, 0.25, 0.35, 0.48];

function featureId(feature: object): string {
  return String((feature as Feature).id ?? "").padStart(3, "0");
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Subsolar point (declination from day of year, longitude from UTC time; equation of time ignored, about ±4°). */
export function sunPosition(date = new Date()): { lat: number; lng: number } {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const day = (date.getTime() - start) / 86_400_000;
  const lat = -23.44 * Math.cos(((2 * Math.PI) / 365) * (day + 10));
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  let lng = -15 * (hours - 12);
  if (lng < -180) lng += 360;
  if (lng > 180) lng -= 360;
  return { lat, lng };
}

const DAY_NIGHT_VERTEX = `
varying vec3 vNormalW;
varying vec2 vUv;
void main() {
  vUv = uv;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const DAY_NIGHT_FRAGMENT = `
uniform sampler2D dayTexture;
uniform sampler2D nightTexture;
uniform vec3 sunDirection;
varying vec3 vNormalW;
varying vec2 vUv;
void main() {
  float i = dot(normalize(vNormalW), normalize(sunDirection));
  vec3 day = texture2D(dayTexture, vUv).rgb;
  vec3 night = texture2D(nightTexture, vUv).rgb;
  float k = smoothstep(-0.12, 0.16, i);
  vec3 nightCol = night * vec3(1.35, 1.15, 0.85) + day * 0.07;
  vec3 dayCol = day * (0.86 + 0.2 * max(i, 0.0));
  vec3 col = mix(nightCol, dayCol, k);
  float band = 1.0 - smoothstep(0.0, 0.14, abs(i));
  col += vec3(0.95, 0.5, 0.2) * band * 0.07;
  gl_FragColor = vec4(col, 1.0);
}`;

function useTextures() {
  return useMemo(() => {
    const loader = new THREE.TextureLoader();
    const dayRaw = loader.load("/globe/earth-day.jpg");
    const night = loader.load("/globe/earth-night.jpg");
    const bump = loader.load("/globe/earth-bump.jpg");
    const daySrgb = loader.load("/globe/earth-day.jpg");
    daySrgb.colorSpace = THREE.SRGBColorSpace;
    for (const texture of [dayRaw, night, bump, daySrgb]) texture.anisotropy = 4;
    return { dayRaw, daySrgb, night, bump };
  }, []);
}

export default function GlobeView({ covered, onReady }: { covered: boolean; onReady?: () => void }) {
  const ref = useRef<GlobeMethods | undefined>(undefined);
  const map = useMapData();
  const { quotes, tape } = useDeskData();
  const prefs = useGlobePrefs();
  const reduced = useReducedMotion();
  const colors = useHudColors();
  const pins = useDesk((s) => s.mapPins) ?? [];
  const addMapPin = useDesk((s) => s.addMapPin);
  const selected = useGlobe((s) => s.selected);
  const select = useGlobe((s) => s.select);
  const hoverCountry = useGlobe((s) => s.hoverCountry);
  const setHoverCountry = useGlobe((s) => s.setHoverCountry);
  const pinMode = useGlobe((s) => s.pinMode);
  const setPinMode = useGlobe((s) => s.setPinMode);
  const flight = useGlobe((s) => s.flight);
  const resetSeq = useGlobe((s) => s.resetSeq);
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  // 1.2.14: centre the globe in the free band between the top bar and the Day panel (was the whole window).
  const [offset, setOffset] = useState<[number, number]>([28, 0]);
  useEffect(() => {
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const dock = document.querySelector<HTMLElement>('[data-hud-zone="bottom"] [aria-label="Day"]');
        const top = document.querySelector<HTMLElement>("[data-desk-topbar]");
        const next = globeCentreOffset({
          height: window.innerHeight,
          headerBottom: top ? top.getBoundingClientRect().bottom : 40,
          panelTop: dock && dock.getClientRects().length ? dock.getBoundingClientRect().top : null,
        });
        (window as unknown as { __nuzehubGlobeOffset?: [number, number] }).__nuzehubGlobeOffset = next;
        setOffset((prev) => (prev[0] === next[0] && prev[1] === next[1] ? prev : next));
      });
    };
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    const watch = () => {
      ro?.disconnect();
      const dock = document.querySelector('[data-hud-zone="bottom"] [aria-label="Day"]');
      if (dock) ro?.observe(dock);
      measure();
    };
    watch();
    const timer = window.setInterval(watch, 2000);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.clearInterval(timer);
      window.removeEventListener("resize", measure);
    };
  }, []);
  const [ready, setReady] = useState(false);
  const idleTimer = useRef<number | null>(null);
  const textures = useTextures();
  const deskView = useDesk((s) => s.view);
  const hudBase = useUi((s) => s.hudBase);
  const hazardMode = deskView === "geo" || (!isImmersive(deskView) && hudBase === "geo");
  const hazardEvents = useVisibleHazards();
  const hazardLayers = useHazards((s) => s.layers);
  const hazardSelected = useHazards((s) => s.selectedId);
  const tactical = prefs.quality === "tactical";
  const terminator = !tactical && prefs.layers.terminator;

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const dayNight = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          dayTexture: { value: textures.dayRaw },
          nightTexture: { value: textures.night },
          sunDirection: { value: new THREE.Vector3(1, 0, 0) },
        },
        vertexShader: DAY_NIGHT_VERTEX,
        fragmentShader: DAY_NIGHT_FRAGMENT,
      }),
    [textures],
  );
  const photo = useMemo(
    () => new THREE.MeshPhongMaterial({ map: textures.daySrgb, bumpMap: textures.bump, bumpScale: 3, shininess: 8, specular: new THREE.Color("#1b2a3a") }),
    [textures],
  );
  const tacticalMaterial = useMemo(
    () => new THREE.MeshPhongMaterial({ color: new THREE.Color("#04101d"), emissive: new THREE.Color("#020912"), shininess: 4, transparent: true, opacity: 0.96 }),
    [],
  );
  const material = tactical ? tacticalMaterial : terminator ? dayNight : photo;

  const updateSun = useCallback(() => {
    const globe = ref.current;
    if (!globe) return;
    const sun = sunPosition();
    const point = globe.getCoords(sun.lat, sun.lng, 0);
    (dayNight.uniforms.sunDirection!.value as THREE.Vector3).set(point.x, point.y, point.z).normalize();
  }, [dayNight]);

  useEffect(() => {
    if (!ready) return;
    updateSun();
    const timer = window.setInterval(updateSun, 60_000);
    return () => window.clearInterval(timer);
  }, [ready, updateSun]);

  const setRotate = useCallback(
    (on: boolean) => {
      const controls = ref.current?.controls();
      if (!controls) return;
      controls.autoRotate = on && prefs.autoRotate && !reduced;
    },
    [prefs.autoRotate, reduced],
  );

  const pauseRotation = useCallback(() => {
    setRotate(false);
    if (idleTimer.current) window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setRotate(true), 25_000);
  }, [setRotate]);

  useEffect(() => {
    if (ready) setRotate(true);
  }, [ready, setRotate]);

  useEffect(() => () => {
    if (idleTimer.current) window.clearTimeout(idleTimer.current);
  }, []);

  // Pause the render loop when the tab is hidden or a focus sheet covers the globe.
  useEffect(() => {
    const globe = ref.current;
    if (!globe || !ready) return;
    const sync = () => {
      if (document.hidden || covered) globe.pauseAnimation();
      else globe.resumeAnimation();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [covered, ready]);

  useEffect(() => {
    if (!flight || !ref.current) return;
    const pov = ref.current.pointOfView();
    ref.current.pointOfView({ lat: flight.lat, lng: flight.lng, altitude: flight.altitude ?? Math.min(pov.altitude, 1.65) }, reduced ? 0 : 1400);
    pauseRotation();
  }, [flight, reduced, pauseRotation]);

  useEffect(() => {
    if (resetSeq === 0 || !ref.current) return;
    ref.current.pointOfView(HOME, reduced ? 0 : 1200);
  }, [resetSeq, reduced]);

  const selectedArticle = selected?.type === "article" ? map.displayed.find((item) => item.url === selected.url) ?? null : null;
  const activeCountry = selected?.type === "country" ? selected.id : selectedArticle?.countryId ?? null;
  const selectedPin = selected?.type === "pin" ? pins.find((pin) => pin.id === selected.id) ?? null : null;

  const capColor = useCallback(
    (feature: object) => {
      const id = featureId(feature);
      const level = prefs.layers.heat ? heatLevel(map.counts.get(id) ?? 0) : 0;
      if (id === activeCountry) return alpha(colors.accent, 0.4);
      const base = tactical ? 0.05 : 0;
      const hover = id === hoverCountry ? 0.18 : 0;
      return alpha(colors.accent, Math.min(0.9, Math.max(base, HEAT_ALPHA[level]!) + hover));
    },
    [prefs.layers.heat, map.counts, activeCountry, hoverCountry, colors.accent, tactical],
  );
  const sideColor = useCallback(
    (feature: object) => {
      const id = featureId(feature);
      const level = prefs.layers.heat ? heatLevel(map.counts.get(id) ?? 0) : 0;
      if (id === activeCountry) return alpha(colors.accent, 0.35);
      return level ? alpha(colors.accent, 0.1) : "rgba(0,0,0,0)";
    },
    [prefs.layers.heat, map.counts, activeCountry, colors.accent],
  );
  const strokeColor = useCallback(
    (feature: object) => {
      const id = featureId(feature);
      if (id === activeCountry || id === hoverCountry) return colors.accent;
      return alpha(colors.accent, tactical ? 0.38 : 0.2);
    },
    [activeCountry, hoverCountry, colors.accent, tactical],
  );
  const polygonAltitude = useCallback(
    (feature: object) => {
      const id = featureId(feature);
      if (id === activeCountry) return 0.022;
      if (id === hoverCountry) return 0.018;
      const level = prefs.layers.heat ? heatLevel(map.counts.get(id) ?? 0) : 0;
      return 0.004 + level * 0.0025;
    },
    [activeCountry, hoverCountry, prefs.layers.heat, map.counts],
  );
  const polygonLabel = useCallback(
    (feature: object) => {
      const id = featureId(feature);
      const country = countryById(id);
      const count = map.counts.get(id) ?? 0;
      return `<div class="globe-tip"><b>${escapeHtml(country?.name ?? "Country")}</b><span>${count} ${count === 1 ? "story" : "stories"}</span></div>`;
    },
    [map.counts],
  );

  const points = hazardMode ? [] : prefs.layers.points ? map.locations : [];
  const isHazard = (d: object): d is HazardEvent => "source" in d && "kind" in d;
  const sevColor = useCallback((sev: number) => [alpha(colors.accent, 0.55), colors.accent, colors.warn, colors.down][sev] ?? colors.accent, [colors]);
  const hazardPaths = useMemo<PathDatum[]>(() => {
    if (!hazardMode || !hazardLayers.storm) return [];
    const list: PathDatum[] = [];
    for (const event of hazardEvents) {
      if (event.kind !== "storm") continue;
      const track = event.track ?? [];
      if (hazardLayers.tracks && track.length > 1) {
        const past = track.filter((p) => !p.forecast);
        const future = track.filter((p) => p.forecast);
        // Forecast line starts at the last observed position so the two join.
        if (past.length > 1) list.push({ id: `${event.id}:past`, kind: "past", severity: event.severity, points: past.map((p) => [p.lat, p.lon]) });
        if (future.length) list.push({ id: `${event.id}:fc`, kind: "forecast", severity: event.severity, points: [...(past.length ? [past[past.length - 1]!] : [{ lat: event.lat, lon: event.lon }]), ...future].map((p) => [p.lat, p.lon]) });
      }
      if (hazardLayers.cones) for (const [i, ring] of (event.cone ?? []).entries()) list.push({ id: `${event.id}:cone${i}`, kind: "cone", severity: event.severity, points: ring.map(([lon, lat]) => [lat, lon]) });
    }
    return list;
  }, [hazardMode, hazardEvents, hazardLayers]);
  const selectedKey = selectedArticle ? `${selectedArticle.lat.toFixed(2)},${selectedArticle.lon.toFixed(2)}` : null;

  const rings = useMemo<RingDatum[]>(() => {
    const list: RingDatum[] = [];
    if (hazardMode) {
      if (!reduced) for (const event of hazardEvents) if (event.severity >= 2) list.push({ lat: event.lat, lng: event.lon, kind: "hazard", tone: sevColor(event.severity) });
      const sel = hazardEvents.find((e) => e.id === hazardSelected);
      if (sel) list.push({ lat: sel.lat, lng: sel.lon, kind: "sel" });
      return list.slice(0, 40);
    }
    if (prefs.layers.rings && !reduced) {
      for (const location of map.locations) if (location.freshest !== null && location.freshest < 120) list.push({ lat: location.lat, lng: location.lng, kind: "fresh" });
    }
    if (selectedArticle) list.push({ lat: selectedArticle.lat, lng: selectedArticle.lon, kind: "sel" });
    else if (selectedPin) list.push({ lat: selectedPin.lat, lng: selectedPin.lon, kind: "sel" });
    else if (activeCountry) {
      const country = countryById(activeCountry);
      if (country) list.push({ lat: country.lat, lng: country.lon, kind: "sel" });
    }
    return list.slice(0, 40);
  }, [prefs.layers.rings, reduced, map.locations, selectedArticle, selectedPin, activeCountry, hazardMode, hazardEvents, hazardSelected, sevColor]);

  const labels = useMemo<LabelDatum[]>(() => {
    const list: LabelDatum[] = [];
    if (hazardMode) return list;
    if (prefs.layers.pins) for (const pin of pins) list.push({ kind: "pin", id: pin.id, lat: pin.lat, lng: pin.lon, text: pin.title || "Pin" });
    if (prefs.layers.exchanges) {
      const seen = new Set<string>();
      const byCity = new Map<string, { lat: number; lng: number; items: { symbol: string; pct: number }[] }>();
      for (const quote of [...quotes, ...tape]) {
        if (!quote || quote.error || seen.has(quote.symbol)) continue;
        seen.add(quote.symbol);
        const city = exchangeFor(quote);
        if (!city) continue;
        const bucket = byCity.get(city.id) ?? { lat: city.lat, lng: city.lng, items: [] };
        bucket.items.push({ symbol: quote.symbol.replace(/^\^/, ""), pct: quote.changePct });
        byCity.set(city.id, bucket);
      }
      for (const [cityId, bucket] of byCity) {
        bucket.items.forEach((item, index) => {
          const ring = Math.floor(index / 8);
          const slots = Math.min(8, bucket.items.length - ring * 8);
          const angle = ((index % 8) / Math.max(slots, 1)) * Math.PI * 2;
          const radius = bucket.items.length === 1 ? 0 : 2.2 + ring * 1.6;
          list.push({
            kind: "quote",
            id: `${cityId}-${item.symbol}`,
            lat: bucket.lat + Math.sin(angle) * radius * 0.75,
            lng: bucket.lng + Math.cos(angle) * radius,
            text: `${item.symbol} ${item.pct >= 0 ? "+" : ""}${item.pct.toFixed(1)}%`,
            up: item.pct >= 0,
          });
        });
      }
    }
    return list;
  }, [prefs.layers.pins, prefs.layers.exchanges, pins, quotes, tape, hazardMode]);

  const tags = useMemo<TagDatum[]>(() => {
    if (!prefs.layers.heat || hazardMode) return [];
    return map.ranked.slice(0, 7).map(({ country, count }, rank) => ({ id: country.id, lat: country.lat, lng: country.lon, name: country.name, count, rank }));
  }, [prefs.layers.heat, map.ranked, hazardMode]);

  const tagElement = useCallback(
    (datum: object) => {
      const tag = datum as TagDatum;
      const el = document.createElement("button");
      el.type = "button";
      el.className = "globe-tag";
      el.dataset.tagId = tag.id;
      el.dataset.rank = String(tag.rank);
      el.dataset.culled = "";
      el.innerHTML = `<i></i><span>${escapeHtml(tag.name)}</span><b>${tag.count}</b>`;
      el.style.pointerEvents = "auto";
      el.onclick = (event) => {
        event.stopPropagation();
        const country = countryById(tag.id);
        select({ type: "country", id: tag.id }, country ? { lat: country.lat, lng: country.lon, altitude: 1.55 } : undefined);
      };
      return el;
    },
    [select],
  );

  // 1.2.7 item 4: collision avoidance and priority culling for the country tags (tag-layout.ts). Every ~120 ms
  // the tags are measured and each is moved right/left/above/below its point, or hidden, so none overlap, none
  // leave the viewport and none sit over the HUD panels. The offset uses the CSS `translate` property, which
  // composes with the transform the globe's label renderer writes every frame.
  const stageRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!tags.length) return;
    let frame = 0;
    let last = 0;
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      if (time - last < 120 || document.hidden) return;
      last = time;
      const root = stageRef.current;
      if (!root) return;
      const els = [...root.querySelectorAll<HTMLElement>(".globe-tag")];
      if (!els.length) return;
      const boxes: TagBox[] = els.map((el) => {
        const box = el.getBoundingClientRect();
        const dx = Number(el.dataset.dx || 0);
        const dy = Number(el.dataset.dy || 0);
        return {
          id: el.dataset.tagId ?? "",
          ax: box.left + box.width / 2 - dx,
          ay: box.top + box.height / 2 - dy,
          w: el.offsetWidth,
          h: el.offsetHeight,
          rank: Number(el.dataset.rank ?? 99),
          front: el.style.display !== "none" && el.dataset.side !== "back" && box.width > 0,
        };
      });
      const blockers: Rect[] = [];
      for (const node of document.querySelectorAll<HTMLElement>("[data-hud-zone], .hud-panel, .hud-scrim")) {
        if (root.contains(node)) continue;
        const box = node.getBoundingClientRect();
        if (box.width < 1 || box.height < 1 || getComputedStyle(node).visibility === "hidden") continue;
        blockers.push({ left: box.left, top: box.top, right: box.right, bottom: box.bottom });
      }
      const spots = layoutTags(boxes, { width: window.innerWidth, height: window.innerHeight }, blockers);
      for (const el of els) {
        const spot = spots.get(el.dataset.tagId ?? "");
        if (spot) {
          const dx = String(Math.round(spot.dx));
          const dy = String(Math.round(spot.dy));
          if (el.dataset.dx !== dx || el.dataset.dy !== dy) {
            el.dataset.dx = dx;
            el.dataset.dy = dy;
            el.style.translate = `${dx}px ${dy}px`;
          }
          el.dataset.place = spot.place;
          delete el.dataset.culled;
        } else {
          el.dataset.culled = "";
        }
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [tags]);

  const dropPin = useCallback(
    (lat: number, lng: number) => {
      const id = addMapPin({ lon: lng, lat, title: "Pin" });
      select({ type: "pin", id });
      setPinMode(false);
    },
    [addMapPin, select, setPinMode],
  );

  const arcs = prefs.layers.arcs && !hazardMode ? map.arcs.slice(0, 28) : [];

  return (
    <div ref={stageRef} data-globe-theme={colors.theme} className={`globe-stage-canvas transition-opacity duration-700 ${ready ? "opacity-100" : "opacity-0"}`}>
      <Globe
        key={prefs.quality}
        ref={ref}
        width={size.w}
        height={size.h}
        globeOffset={offset}
        backgroundColor="rgba(0,0,0,0)"
        backgroundImageUrl={tactical || colors.light ? null : "/globe/night-sky.jpg"}
        globeImageUrl={null}
        globeMaterial={material}
        showAtmosphere
        atmosphereColor={tactical || colors.theme !== "hud" ? colors.accent : "#7cc8ff"}
        atmosphereAltitude={tactical ? 0.12 : 0.17}
        showGraticules={tactical || prefs.layers.graticule}
        animateIn={!reduced}
        onGlobeReady={() => {
          const globe = ref.current;
          if (globe) {
            globe.pointOfView(HOME, 0);
            const controls = globe.controls();
            controls.autoRotateSpeed = 0.28;
            controls.minDistance = 130;
            controls.maxDistance = 620;
            controls.addEventListener("start", pauseRotation);
            const renderer = globe.renderer();
            renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
          }
          setReady(true);
          onReady?.();
        }}
        onGlobeClick={({ lat, lng }) => {
          if (pinMode) dropPin(lat, lng);
          else select(null);
        }}
        polygonsData={worldFeatures}
        polygonCapColor={capColor}
        polygonSideColor={sideColor}
        polygonStrokeColor={strokeColor}
        polygonAltitude={polygonAltitude}
        polygonLabel={polygonLabel}
        polygonsTransitionDuration={reduced ? 0 : 300}
        onPolygonHover={(feature) => setHoverCountry(feature ? featureId(feature) : null)}
        onPolygonClick={(feature, _event, coords) => {
          if (pinMode) {
            dropPin(coords.lat, coords.lng);
            return;
          }
          const id = featureId(feature);
          const country = countryById(id);
          select({ type: "country", id }, country ? { lat: country.lat, lng: country.lon, altitude: 1.55 } : { lat: coords.lat, lng: coords.lng });
        }}
        hexPolygonsData={tactical ? worldFeatures : []}
        hexPolygonResolution={3}
        hexPolygonMargin={0.42}
        hexPolygonUseDots
        hexPolygonColor={() => alpha(colors.accent, 0.42)}
        hexPolygonAltitude={0.002}
        pointsData={hazardMode ? hazardEvents : points}
        pointLat={(d) => (d as MapLocation).lat}
        pointLng={(d) => (isHazard(d) ? d.lon : (d as MapLocation).lng)}
        pointAltitude={(d) => (isHazard(d) ? 0.01 + d.severity * 0.02 + (d.kind === "quake" ? Math.max(0, (d.magnitude ?? 0) - 4) * 0.015 : 0.015) + (d.id === hazardSelected ? 0.05 : 0) : 0.012 + Math.min(0.16, Math.sqrt((d as MapLocation).articles.length) * 0.026))}
        pointRadius={(d) => {
          if (!isHazard(d)) return 0.2 + Math.min(0.32, Math.sqrt((d as MapLocation).articles.length) * 0.05);
          if (d.kind === "quake") return 0.22 + Math.max(0, (d.magnitude ?? 0) - 2) * 0.15;
          if (d.kind === "storm") return 0.7 + Math.min(0.8, (d.magnitude ?? 30) / 160);
          return 0.6 + d.severity * 0.12;
        }}
        pointColor={(d) => {
          if (isHazard(d)) return d.id === hazardSelected ? SELECTED_OFF_WHITE : sevColor(d.severity);
          const location = d as MapLocation;
          if (location.key === selectedKey) return SELECTED_OFF_WHITE;
          return location.freshest !== null && location.freshest < 120 ? colors.warn : colors.accent;
        }}
        pointLabel={(d) => {
          if (isHazard(d)) return `<div class="globe-tip"><b>${escapeHtml(d.title)}</b><span>${escapeHtml(magLabel(d))}${d.level ? ` · ${escapeHtml(d.level)}` : ""} · ${d.lat.toFixed(2)}, ${d.lon.toFixed(2)}</span></div>`;
          const location = d as MapLocation;
          const country = countryById(location.countryId);
          const titles = location.articles
            .slice(0, 3)
            .map((article) => `<li>${escapeHtml(article.title)}</li>`)
            .join("");
          return `<div class="globe-tip"><b>${escapeHtml(country?.name ?? "Stories")}</b><span>${location.articles.length} ${location.articles.length === 1 ? "story" : "stories"}${location.freshest !== null ? ` · newest ${formatAge(location.freshest)}` : ""}</span><ul>${titles}</ul></div>`;
        }}
        onPointClick={(d) => {
          if (isHazard(d)) {
            focusHazard(d);
            return;
          }
          const location = d as MapLocation;
          const article = location.articles[0];
          if (article) select({ type: "article", url: article.url }, { lat: location.lat, lng: location.lng, altitude: 1.5 });
        }}
        pointsTransitionDuration={reduced ? 0 : 500}
        ringsData={rings}
        ringLat={(d) => (d as RingDatum).lat}
        ringLng={(d) => (d as RingDatum).lng}
        ringColor={(d: object) => {
          const ring = d as RingDatum;
          const color = ring.kind === "sel" ? colors.accent : ring.tone ?? colors.warn;
          return (t: number) => alpha(color, Math.max(0, 1 - t) * 0.9);
        }}
        ringMaxRadius={(d) => ((d as RingDatum).kind === "sel" ? 5 : 3)}
        ringPropagationSpeed={(d) => ((d as RingDatum).kind === "sel" ? 3 : 2)}
        ringRepeatPeriod={(d) => ((d as RingDatum).kind === "sel" ? 1100 : 1600)}
        pathsData={hazardPaths}
        pathPoints={(d) => (d as PathDatum).points}
        pathPointLat={(p) => (p as [number, number])[0]}
        pathPointLng={(p) => (p as [number, number])[1]}
        pathPointAlt={0.006}
        pathColor={(d: object) => {
          const path = d as PathDatum;
          const color = sevColor(Math.max(1, path.severity));
          return path.kind === "cone" ? alpha(color, 0.55) : path.kind === "forecast" ? alpha(color, 0.9) : color;
        }}
        pathStroke={(d) => ((d as PathDatum).kind === "cone" ? 0.35 : 0.7)}
        pathDashLength={(d) => ((d as PathDatum).kind === "past" ? 1 : 0.02)}
        pathDashGap={(d) => ((d as PathDatum).kind === "past" ? 0 : 0.012)}
        pathDashAnimateTime={0}
        pathTransitionDuration={0}
        arcsData={arcs}
        arcStartLat={(d) => (d as MapArc).from.lat}
        arcStartLng={(d) => (d as MapArc).from.lon}
        arcEndLat={(d) => (d as MapArc).to.lat}
        arcEndLng={(d) => (d as MapArc).to.lon}
        arcColor={() => [alpha(colors.accent, 0.05), alpha(colors.accent, 0.55)]}
        arcStroke={(d) => 0.18 + Math.min(0.5, (d as MapArc).count * 0.08)}
        arcDashLength={0.5}
        arcDashGap={0.25}
        arcDashAnimateTime={reduced ? 0 : 3800}
        arcAltitudeAutoScale={0.38}
        arcLabel={(d) => {
          const arc = d as MapArc;
          return `<div class="globe-tip"><b>${escapeHtml(arc.from.name)} ↔ ${escapeHtml(arc.to.name)}</b><span>${arc.count} ${arc.count === 1 ? "story names both" : "stories name both"}</span></div>`;
        }}
        labelsData={labels}
        labelLat={(d) => (d as LabelDatum).lat}
        labelLng={(d) => (d as LabelDatum).lng}
        labelText={(d) => (d as LabelDatum).text}
        labelSize={(d) => ((d as LabelDatum).kind === "pin" ? 0.9 : 0.55)}
        labelDotRadius={(d) => ((d as LabelDatum).kind === "pin" ? 0.42 : 0.2)}
        labelColor={(d) => {
          const label = d as LabelDatum;
          if (label.kind === "pin") return selectedPin?.id === label.id ? SELECTED_OFF_WHITE : colors.warn;
          return label.up ? colors.up : colors.down;
        }}
        labelResolution={2}
        labelAltitude={0.012}
        onLabelClick={(d) => {
          const label = d as LabelDatum;
          if (label.kind === "pin") select({ type: "pin", id: label.id }, { lat: label.lat, lng: label.lng, altitude: 1.5 });
        }}
        htmlElementsData={tags}
        htmlLat={(d) => (d as TagDatum).lat}
        htmlLng={(d) => (d as TagDatum).lng}
        htmlAltitude={0.02}
        htmlElement={tagElement}
        htmlElementVisibilityModifier={(el, visible) => {
          el.dataset.side = visible ? "front" : "back";
          el.style.opacity = visible ? "1" : "0";
          el.style.pointerEvents = visible ? "auto" : "none";
        }}
      />
    </div>
  );
}

function formatAge(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)}m ago`;
  if (minutes < 60 * 48) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / 1440)}d ago`;
}
