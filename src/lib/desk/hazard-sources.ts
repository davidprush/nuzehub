/**
 * Natural-hazard sources (earthquakes, volcanoes, tropical storms): catalogue, request builders, parsers,
 * merge/dedupe and the fallback chain with per-source cooldown. Pure (no fetch, no Node APIs) so it runs in
 * unit tests; hazard-fetch.ts wires the real requests on the host. Every parser keeps the coordinates
 * exactly as the source published them (GeoJSON order is [lon, lat]; JTWC text is "23.0N 140.2E").
 */

export type HazardKind = "quake" | "volcano" | "storm";
export type HazardWindow = "1h" | "24h" | "7d" | "30d";
export type HazardSourceId =
  | "usgs"
  | "emsc"
  | "gfz"
  | "gdacs-eq"
  | "usgs-hans"
  | "gvp"
  | "eonet-volcanoes"
  | "gdacs-vo"
  | "nhc"
  | "jtwc"
  | "gdacs-tc"
  | "eonet-storms"
  | "xweather";

export const HAZARD_KINDS: HazardKind[] = ["quake", "volcano", "storm"];
export const HAZARD_WINDOWS: HazardWindow[] = ["1h", "24h", "7d", "30d"];
export const WINDOW_MS: Record<HazardWindow, number> = { "1h": 3_600_000, "24h": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000 };
export const KIND_LABEL: Record<HazardKind, string> = { quake: "Earthquakes", volcano: "Volcanic activity", storm: "Major weather" };

export type HazardSourceInfo = {
  id: HazardSourceId;
  kind: HazardKind;
  label: string;
  needsKey: boolean;
  covers: string;
  url: string;
  keyUrl?: string;
};

export const HAZARD_SOURCES: HazardSourceInfo[] = [
  { id: "usgs", kind: "quake", label: "USGS earthquake feeds", needsKey: false, covers: "Global quakes (GeoJSON summary feeds; M2.5+ for 7d, M4.5+ for 30d)", url: "https://earthquake.usgs.gov/earthquakes/feed/" },
  { id: "emsc", kind: "quake", label: "EMSC seismicportal (FDSN)", needsKey: false, covers: "Global quakes, strong Euro-Med coverage", url: "https://seismicportal.eu/fdsnws/event/1/" },
  { id: "gfz", kind: "quake", label: "GFZ GEOFON (FDSN)", needsKey: false, covers: "Global quakes M4+", url: "https://geofon.gfz.de/fdsnws/event/1/" },
  { id: "gdacs-eq", kind: "quake", label: "GDACS earthquakes", needsKey: false, covers: "Significant quakes with humanitarian alert level", url: "https://www.gdacs.org/" },
  { id: "usgs-hans", kind: "volcano", label: "USGS HANS elevated volcanoes", needsKey: false, covers: "US volcanoes at elevated alert (aviation colour + alert level)", url: "https://volcanoes.usgs.gov/hans-public/" },
  { id: "gvp", kind: "volcano", label: "Smithsonian GVP weekly report", needsKey: false, covers: "Global weekly volcanic activity report (Thursdays)", url: "https://volcano.si.edu/reports_weekly.cfm" },
  { id: "eonet-volcanoes", kind: "volcano", label: "NASA EONET volcanoes", needsKey: false, covers: "Open volcano events worldwide", url: "https://eonet.gsfc.nasa.gov/" },
  { id: "gdacs-vo", kind: "volcano", label: "GDACS volcanoes", needsKey: false, covers: "Eruptions with humanitarian alert level", url: "https://www.gdacs.org/" },
  { id: "nhc", kind: "storm", label: "NOAA NHC CurrentStorms", needsKey: false, covers: "Atlantic, East and Central Pacific tropical cyclones", url: "https://www.nhc.noaa.gov/" },
  { id: "jtwc", kind: "storm", label: "JTWC warnings", needsKey: false, covers: "West Pacific, Indian Ocean, Southern Hemisphere cyclones with forecast track", url: "https://www.metoc.navy.mil/jtwc/jtwc.html" },
  { id: "gdacs-tc", kind: "storm", label: "GDACS tropical cyclones", needsKey: false, covers: "All basins, alert level, forecast cone and track", url: "https://www.gdacs.org/" },
  { id: "eonet-storms", kind: "storm", label: "NASA EONET severe storms", needsKey: false, covers: "Open storms worldwide with past track", url: "https://eonet.gsfc.nasa.gov/" },
  { id: "xweather", kind: "storm", label: "Xweather (AerisWeather) tropical cyclones", needsKey: true, covers: "All basins (commercial; client id + secret)", url: "https://www.xweather.com/docs/weather-api/endpoints/tropicalcyclones", keyUrl: "https://www.xweather.com/pricing" },
];

export const HAZARD_SOURCE_IDS = HAZARD_SOURCES.map((item) => item.id);
/** Host key-store ids for key-based hazard sources (stored with the market keys, never sent to the browser). */
export const HAZARD_KEY_IDS = ["xweather_id", "xweather_secret"] as const;

export function hazardSourceLabel(id: string): string {
  return HAZARD_SOURCES.find((item) => item.id === id)?.label ?? id;
}

export type HazardSourcePref = { id: HazardSourceId; enabled: boolean };

export const DEFAULT_HAZARD_SOURCES: HazardSourcePref[] = HAZARD_SOURCES.map((item) => ({ id: item.id, enabled: !item.needsKey }));

/** Safe read of stored prefs: unknown ids dropped, duplicates removed, new sources appended. */
export function hazardSourcesOrDefault(raw: unknown): HazardSourcePref[] {
  if (!Array.isArray(raw)) return DEFAULT_HAZARD_SOURCES.map((item) => ({ ...item }));
  const seen = new Set<string>();
  const out: HazardSourcePref[] = [];
  for (const row of raw) {
    const id = row && typeof row === "object" ? (row as { id?: unknown }).id : null;
    if (typeof id !== "string" || !HAZARD_SOURCE_IDS.includes(id as HazardSourceId) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id: id as HazardSourceId, enabled: (row as { enabled?: unknown }).enabled !== false });
  }
  for (const item of DEFAULT_HAZARD_SOURCES) if (!seen.has(item.id)) out.push({ ...item });
  return out;
}

/** Enabled sources for one hazard type, in the user's priority order. */
export function hazardChain(prefs: HazardSourcePref[] | undefined, kind: HazardKind): HazardSourceId[] {
  return hazardSourcesOrDefault(prefs)
    .filter((item) => item.enabled && HAZARD_SOURCES.find((s) => s.id === item.id)?.kind === kind)
    .map((item) => item.id);
}

// ---------------------------------------------------------------------------------------------
// Normalised events

export type TrackPoint = { lat: number; lon: number; t: number | null; forecast: boolean; windKt?: number | null };

export type HazardEvent = {
  id: string;
  kind: HazardKind;
  source: HazardSourceId;
  title: string;
  place: string;
  lat: number;
  lon: number;
  /** Event time (quake origin, report or advisory time), ms since epoch. */
  time: number;
  /** Ongoing status (elevated volcano, active storm): shown whatever the time filter. */
  ongoing: boolean;
  /** Quake magnitude, or storm max sustained wind in knots. */
  magnitude: number | null;
  magType?: string;
  depthKm?: number | null;
  /** 0 info, 1 minor, 2 moderate, 3 major. */
  severity: 0 | 1 | 2 | 3;
  /** Source alert words: "ORANGE / WATCH", "Typhoon", "Red". */
  level: string;
  url: string;
  summary: string;
  track?: TrackPoint[];
  /** Forecast cone rings as [lon, lat] pairs (GeoJSON order, straight from the source). */
  cone?: [number, number][][];
  /** Other sources that reported the same event (after dedupe). */
  alsoIn?: HazardSourceId[];
};

export class HazardError extends Error {
  kind: "http" | "timeout" | "parse" | "empty" | "key";
  constructor(kind: "http" | "timeout" | "parse" | "empty" | "key", message: string) {
    super(message);
    this.kind = kind;
  }
}

function validCoord(lat: unknown, lon: unknown): lat is number {
  return typeof lat === "number" && typeof lon === "number" && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

function json(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new HazardError("parse", `${label} sent something that is not JSON`);
  }
}

export function quakeSeverity(mag: number | null): 0 | 1 | 2 | 3 {
  if (mag === null) return 0;
  if (mag >= 7) return 3;
  if (mag >= 6) return 2;
  if (mag >= 4.5) return 1;
  return 0;
}

/** Saffir-Simpson style buckets on max sustained wind (kt). */
export function stormSeverity(kt: number | null): 0 | 1 | 2 | 3 {
  if (kt === null) return 0;
  if (kt >= 96) return 3; // major hurricane / typhoon cat 3+
  if (kt >= 64) return 2; // hurricane / typhoon
  if (kt >= 34) return 1; // tropical storm
  return 0;
}

export function stormClass(kt: number | null): string {
  if (kt === null) return "Storm";
  if (kt >= 130) return "Super typhoon / Cat 4-5";
  if (kt >= 96) return "Major (Cat 3+)";
  if (kt >= 64) return "Hurricane / Typhoon";
  if (kt >= 34) return "Tropical storm";
  return "Depression";
}

export function volcanoSeverity(color: string, alert: string): 0 | 1 | 2 | 3 {
  const c = color.toUpperCase();
  const a = alert.toUpperCase();
  if (c === "RED" || a === "WARNING") return 3;
  if (c === "ORANGE" || a === "WATCH") return 2;
  if (c === "YELLOW" || a === "ADVISORY") return 1;
  return 0;
}

function gdacsSeverity(level: string): 0 | 1 | 2 | 3 {
  const l = level.toLowerCase();
  return l === "red" ? 3 : l === "orange" ? 2 : l === "green" ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// Requests

export type HazardRequest = { url: string; headers: Record<string, string> };

const UA = { "User-Agent": "NuzeHub/1.0 (local dashboard)", Accept: "application/json, application/xml, text/plain, */*" };

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19);
}

/** Smallest quake magnitude asked for per window, so 30 days stays a few hundred events. */
export function minMagFor(window: HazardWindow): number {
  return window === "30d" ? 4.5 : window === "7d" ? 2.5 : window === "24h" ? 1 : 0;
}

export function buildHazardRequest(id: HazardSourceId, window: HazardWindow, now: number, keys: Partial<Record<string, string>> = {}): HazardRequest {
  const start = iso(now - WINDOW_MS[window]);
  const minmag = minMagFor(window);
  switch (id) {
    case "usgs": {
      const feed = window === "1h" ? "all_hour" : window === "24h" ? "1.0_day" : window === "7d" ? "2.5_week" : "4.5_month";
      return { url: `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/${feed}.geojson`, headers: UA };
    }
    case "emsc":
      return { url: `https://seismicportal.eu/fdsnws/event/1/query?format=json&orderby=time&limit=1500&minmag=${minmag}&starttime=${start}`, headers: UA };
    case "gfz":
      return { url: `https://geofon.gfz.de/fdsnws/event/1/query?format=text&orderby=time&limit=1500&minmag=${Math.max(minmag, 0)}&starttime=${start}`, headers: UA };
    case "gdacs-eq":
      return { url: `https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=EQ&fromdate=${start.slice(0, 10)}`, headers: UA };
    case "usgs-hans":
      return { url: "https://volcanoes.usgs.gov/hans-public/api/volcano/getCapElevated", headers: UA };
    case "gvp":
      return { url: "https://volcano.si.edu/news/WeeklyVolcanoRSS.xml", headers: UA };
    case "eonet-volcanoes":
      return { url: "https://eonet.gsfc.nasa.gov/api/v3/events?category=volcanoes&status=open&days=60", headers: UA };
    case "gdacs-vo":
      return { url: `https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=VO&fromdate=${iso(now - 60 * 86_400_000).slice(0, 10)}`, headers: UA };
    case "nhc":
      return { url: "https://www.nhc.noaa.gov/CurrentStorms.json", headers: UA };
    case "jtwc":
      return { url: "https://www.metoc.navy.mil/jtwc/rss/jtwc.rss", headers: UA };
    case "gdacs-tc":
      return { url: `https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC&fromdate=${iso(now - 14 * 86_400_000).slice(0, 10)}`, headers: UA };
    case "eonet-storms":
      return { url: "https://eonet.gsfc.nasa.gov/api/v3/events?category=severeStorms&status=open&days=30", headers: UA };
    case "xweather": {
      const cid = keys.xweather_id ?? "";
      const secret = keys.xweather_secret ?? "";
      if (!cid || !secret) throw new HazardError("key", "Xweather needs a client id and secret");
      return { url: `https://data.api.xweather.com/tropicalcyclones/?filter=active&limit=50&client_id=${encodeURIComponent(cid)}&client_secret=${encodeURIComponent(secret)}`, headers: UA };
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Parsers

type GeoFeature = { id?: unknown; geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> };

export function parseUsgs(text: string): HazardEvent[] {
  const data = json(text, "USGS") as { features?: GeoFeature[] };
  if (!data || !Array.isArray(data.features)) throw new HazardError("parse", "USGS answer had no features");
  const out: HazardEvent[] = [];
  for (const f of data.features) {
    const c = f.geometry?.coordinates as number[] | undefined;
    const p = f.properties ?? {};
    if (!Array.isArray(c)) continue;
    const [lon, lat, depth] = c; // GeoJSON: [longitude, latitude, depth km]
    if (!validCoord(lat, lon) || p.type === "quarry blast" || p.type === "explosion") continue;
    const mag = typeof p.mag === "number" ? p.mag : null;
    out.push({
      id: `usgs:${String(f.id)}`,
      kind: "quake",
      source: "usgs",
      title: typeof p.title === "string" ? p.title : `M${mag ?? "?"} earthquake`,
      place: typeof p.place === "string" ? p.place : "",
      lat,
      lon: lon!,
      time: typeof p.time === "number" ? p.time : Date.now(),
      ongoing: false,
      magnitude: mag,
      magType: typeof p.magType === "string" ? p.magType : undefined,
      depthKm: typeof depth === "number" ? depth : null,
      severity: quakeSeverity(mag),
      level: [typeof p.alert === "string" ? `PAGER ${p.alert.toUpperCase()}` : "", p.tsunami === 1 ? "Tsunami flag" : ""].filter(Boolean).join(" · "),
      url: typeof p.url === "string" ? p.url : "https://earthquake.usgs.gov/",
      summary: [typeof p.felt === "number" ? `${p.felt} felt reports` : "", typeof p.status === "string" ? `status ${p.status}` : ""].filter(Boolean).join(" · "),
    });
  }
  return out;
}

export function parseEmsc(text: string): HazardEvent[] {
  if (!text.trim()) return []; // FDSN answers 204 (empty) when nothing matches
  const data = json(text, "EMSC") as { features?: GeoFeature[] };
  if (!data || !Array.isArray(data.features)) throw new HazardError("parse", "EMSC answer had no features");
  const out: HazardEvent[] = [];
  for (const f of data.features) {
    const p = f.properties ?? {};
    const c = f.geometry?.coordinates as number[] | undefined;
    const lat = typeof p.lat === "number" ? p.lat : c?.[1];
    const lon = typeof p.lon === "number" ? p.lon : c?.[0];
    if (!validCoord(lat, lon)) continue;
    const mag = typeof p.mag === "number" ? p.mag : null;
    const region = typeof p.flynn_region === "string" ? titleCase(p.flynn_region) : "";
    const unid = String(p.unid ?? f.id ?? `${lat},${lon}`);
    out.push({
      id: `emsc:${unid}`,
      kind: "quake",
      source: "emsc",
      title: `M ${mag ?? "?"} - ${region}`,
      place: region,
      lat,
      lon: lon as number,
      time: Date.parse(String(p.time)) || Date.now(),
      ongoing: false,
      magnitude: mag,
      magType: typeof p.magtype === "string" ? p.magtype : undefined,
      depthKm: typeof p.depth === "number" ? p.depth : null,
      severity: quakeSeverity(mag),
      level: "",
      url: `https://www.seismicportal.eu/eventdetails.html?unid=${encodeURIComponent(unid)}`,
      summary: typeof p.auth === "string" ? `author ${p.auth}` : "",
    });
  }
  return out;
}

/** FDSN text format: #EventID|Time|Latitude|Longitude|Depth/km|Author|Catalog|Contributor|ContributorID|MagType|Magnitude|MagAuthor|EventLocationName|EventType */
export function parseFdsnText(text: string, source: HazardSourceId = "gfz"): HazardEvent[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() && !line.startsWith("#"));
  if (/retired|error/i.test(text.slice(0, 200)) && lines.length && !lines[0]!.includes("|")) throw new HazardError("parse", "FDSN service answered with an error page");
  const out: HazardEvent[] = [];
  for (const line of lines) {
    const cols = line.split("|");
    if (cols.length < 13) continue;
    const lat = Number(cols[2]);
    const lon = Number(cols[3]);
    if (!validCoord(lat, lon)) continue;
    const mag = cols[10] ? Number(cols[10]) : null;
    const place = cols[12] ?? "";
    out.push({
      id: `${source}:${cols[0]}`,
      kind: "quake",
      source,
      title: `M ${mag ?? "?"} - ${place}`,
      place,
      lat,
      lon,
      time: Date.parse(`${cols[1]}${/Z|[+-]\d\d:?\d\d$/.test(cols[1]!) ? "" : "Z"}`) || Date.now(),
      ongoing: false,
      magnitude: mag !== null && Number.isFinite(mag) ? mag : null,
      magType: cols[9] || undefined,
      depthKm: cols[4] ? Number(cols[4]) : null,
      severity: quakeSeverity(mag),
      level: "",
      url: `https://geofon.gfz.de/eqinfo/event.php?id=${encodeURIComponent(cols[0]!)}`,
      summary: "",
    });
  }
  return out;
}

function titleCase(text: string): string {
  return text.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

export function parseGdacs(text: string, kind: HazardKind, source: HazardSourceId): HazardEvent[] {
  if (!text.trim()) return [];
  const data = json(text, "GDACS") as { features?: GeoFeature[] };
  if (!data || !Array.isArray(data.features)) throw new HazardError("parse", "GDACS answer had no features");
  const out: HazardEvent[] = [];
  for (const f of data.features) {
    const p = f.properties ?? {};
    const c = f.geometry?.coordinates as number[] | undefined;
    if (f.geometry?.type !== "Point" || !Array.isArray(c)) continue;
    const [lon, lat] = c;
    if (!validCoord(lat, lon)) continue;
    const sev = (p.severitydata ?? {}) as { severity?: number; severitytext?: string; severityunit?: string };
    const level = String(p.alertlevel ?? "");
    let magnitude: number | null = typeof sev.severity === "number" && sev.severity > 0 ? sev.severity : null;
    if (kind === "storm" && magnitude !== null && sev.severityunit === "km/h") magnitude = Math.round(magnitude / 1.852);
    const url = ((p.url ?? {}) as { report?: string }).report ?? "https://www.gdacs.org/";
    const current = String(p.iscurrent) === "true";
    const to = Date.parse(`${String(p.todate ?? p.fromdate)}Z`);
    out.push({
      id: `${source}:${String(p.eventid)}`,
      kind,
      source,
      title: String(p.name ?? p.eventname ?? "GDACS event"),
      place: String(p.country ?? ""),
      lat,
      lon: lon!,
      time: Number.isFinite(to) ? to : Date.now(),
      ongoing: kind !== "quake" && current,
      magnitude,
      severity: kind === "storm" ? (Math.max(gdacsSeverity(level), stormSeverity(magnitude)) as 0 | 1 | 2 | 3) : kind === "quake" ? (Math.max(gdacsSeverity(level) - 1, quakeSeverity(magnitude)) as 0 | 1 | 2 | 3) : gdacsSeverity(level),
      level: level ? `GDACS ${level}` : "",
      url,
      summary: sev.severitytext ?? "",
    });
    const geometry = ((p.url ?? {}) as { geometry?: string }).geometry;
    if (geometry) (out[out.length - 1] as HazardEvent & { geometryUrl?: string }).geometryUrl = geometry;
  }
  return out;
}

/** GDACS getgeometry: forecast cone (Poly_Cones) and track lines/points. */
export function parseGdacsGeometry(text: string): { cone: [number, number][][]; track: TrackPoint[] } {
  const data = json(text, "GDACS geometry") as { features?: GeoFeature[] };
  const cone: [number, number][][] = [];
  const track: TrackPoint[] = [];
  for (const f of data?.features ?? []) {
    const cls = String(f.properties?.Class ?? "");
    if (cls === "Poly_Cones" && f.geometry?.type === "Polygon") {
      for (const ring of (f.geometry.coordinates as [number, number][][]) ?? []) cone.push(ring.filter((pt) => validCoord(pt[1], pt[0])));
    } else if (cls === "Poly_Cones" && f.geometry?.type === "MultiPolygon") {
      for (const poly of (f.geometry.coordinates as [number, number][][][]) ?? []) for (const ring of poly) cone.push(ring);
    } else if (cls.startsWith("Line_") && f.geometry?.type === "LineString") {
      // Track segments, past and forecast ("forecast": true), each [lon, lat] pairs.
      const forecast = f.properties?.forecast === true;
      for (const pt of (f.geometry.coordinates as number[][]) ?? []) {
        const [lon, lat] = pt;
        if (!validCoord(lat, lon)) continue;
        const prev = track[track.length - 1];
        if (prev && prev.lat === lat && prev.lon === lon) continue;
        track.push({ lat: lat as number, lon: lon!, t: null, forecast });
      }
    }
  }
  return { cone, track };
}

export function parseHans(text: string): HazardEvent[] {
  const data = json(text, "USGS HANS");
  if (!Array.isArray(data)) throw new HazardError("parse", "USGS HANS answer was not a list");
  const out: HazardEvent[] = [];
  for (const v of data as Record<string, unknown>[]) {
    const lat = v.latitude;
    const lon = v.longitude;
    if (!validCoord(lat, lon)) continue;
    const color = String(v.color_code ?? "");
    const alert = String(v.alert_level ?? "");
    out.push({
      id: `usgs-hans:${String(v.vnum ?? v.volcano_name_appended)}`,
      kind: "volcano",
      source: "usgs-hans",
      title: String(v.volcano_name_appended ?? "Volcano"),
      place: String(v.obs_fullname ?? ""),
      lat,
      lon: lon as number,
      time: Date.parse(String(v.sent_date_cap ?? v.pubDate)) || Date.now(),
      ongoing: true,
      magnitude: null,
      severity: volcanoSeverity(color, alert),
      level: [color, alert].filter(Boolean).join(" / "),
      url: typeof v.notice_url === "string" ? v.notice_url : `https://volcanoes.usgs.gov/volcanoes/`,
      summary: [String(v.mail_subject ?? ""), v.prev_is_elevated_cap === false ? "newly elevated" : ""].filter(Boolean).join(" · "),
    });
  }
  return out;
}

function xmlText(block: string, tag: string): string {
  const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(block);
  if (!m) return "";
  return decodeEntities(m[1]!.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim();
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function parseGvp(text: string): HazardEvent[] {
  if (!/<rss|<channel/i.test(text)) throw new HazardError("parse", "GVP answer was not RSS");
  const out: HazardEvent[] = [];
  for (const m of text.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = m[1]!;
    const point = xmlText(block, "georss:point").split(/\s+/).map(Number); // GeoRSS: "lat lon"
    const [lat, lon] = point;
    if (!validCoord(lat, lon)) continue;
    const title = xmlText(block, "title");
    const name = title.split(" - ")[0] ?? title;
    const isNew = /new/i.test(title.split(" - ").slice(2).join(" - "));
    out.push({
      id: `gvp:${xmlText(block, "guid") || name}`,
      kind: "volcano",
      source: "gvp",
      title: name,
      place: title.split(" - ").slice(1).join(" - "),
      lat,
      lon: lon as number,
      time: Date.parse(xmlText(block, "pubDate")) || Date.now(),
      ongoing: false,
      magnitude: null,
      severity: isNew ? 2 : 1,
      level: isNew ? "New activity" : "Ongoing activity",
      url: xmlText(block, "guid") || "https://volcano.si.edu/reports_weekly.cfm",
      summary: stripTags(xmlText(block, "description")).slice(0, 600),
    });
  }
  return out;
}

type EonetEvent = { id?: string; title?: string; link?: string; closed?: string | null; sources?: { id?: string; url?: string }[]; geometry?: { date?: string; type?: string; coordinates?: unknown; magnitudeValue?: number | null; magnitudeUnit?: string | null }[] };

export function parseEonet(text: string, kind: HazardKind, source: HazardSourceId): HazardEvent[] {
  const data = json(text, "NASA EONET") as { events?: EonetEvent[] };
  if (!data || !Array.isArray(data.events)) throw new HazardError("parse", "EONET answer had no events");
  const out: HazardEvent[] = [];
  for (const e of data.events) {
    const points = (e.geometry ?? []).filter((g) => g.type === "Point" && Array.isArray(g.coordinates));
    if (!points.length) continue;
    const sorted = [...points].sort((a, b) => Date.parse(a.date ?? "") - Date.parse(b.date ?? ""));
    const last = sorted[sorted.length - 1]!;
    const [lon, lat] = last.coordinates as number[]; // GeoJSON order
    if (!validCoord(lat, lon)) continue;
    const kt = last.magnitudeUnit === "kts" && typeof last.magnitudeValue === "number" ? last.magnitudeValue : null;
    out.push({
      id: `${source}:${e.id}`,
      kind,
      source,
      title: e.title ?? "Event",
      place: (e.sources ?? []).map((s) => s.id).filter(Boolean).join(", "),
      lat,
      lon: lon!,
      time: Date.parse(last.date ?? "") || Date.now(),
      ongoing: !e.closed,
      magnitude: kind === "storm" ? kt : null,
      severity: kind === "storm" ? stormSeverity(kt) : 1,
      level: kind === "storm" ? stormClass(kt) : "Open event",
      url: e.sources?.[0]?.url ?? e.link ?? "https://eonet.gsfc.nasa.gov/",
      summary: "",
      track:
        kind === "storm"
          ? sorted.map((g) => {
              const [plon, plat] = g.coordinates as number[];
              return { lat: plat!, lon: plon!, t: Date.parse(g.date ?? "") || null, forecast: false, windKt: g.magnitudeUnit === "kts" ? (g.magnitudeValue ?? null) : null };
            })
          : undefined,
    });
  }
  return out;
}

export function parseNhc(text: string): HazardEvent[] {
  const data = json(text, "NHC") as { activeStorms?: Record<string, unknown>[] };
  if (!data || !Array.isArray(data.activeStorms)) throw new HazardError("parse", "NHC answer had no activeStorms list");
  const out: HazardEvent[] = [];
  for (const s of data.activeStorms) {
    const lat = s.latitudeNumeric;
    const lon = s.longitudeNumeric;
    if (!validCoord(lat, lon)) continue;
    const kt = Number(s.intensity);
    const wind = Number.isFinite(kt) ? kt : null;
    const cls = String(s.classification ?? "");
    const clsName: Record<string, string> = { TD: "Tropical depression", TS: "Tropical storm", HU: "Hurricane", MH: "Major hurricane", STD: "Subtropical depression", STS: "Subtropical storm", PTC: "Potential tropical cyclone", PC: "Post-tropical cyclone", TY: "Typhoon" };
    const advisory = (s.publicAdvisory ?? {}) as { url?: string };
    out.push({
      id: `nhc:${String(s.id)}`,
      kind: "storm",
      source: "nhc",
      title: `${clsName[cls] ?? cls} ${String(s.name ?? "")}`.trim(),
      place: `${String(s.latitude ?? "")} ${String(s.longitude ?? "")}`.trim(),
      lat,
      lon: lon as number,
      time: Date.parse(String(s.lastUpdate)) || Date.now(),
      ongoing: true,
      magnitude: wind,
      severity: stormSeverity(wind),
      level: clsName[cls] ?? cls,
      url: advisory.url ?? "https://www.nhc.noaa.gov/",
      summary: [s.pressure ? `${String(s.pressure)} mb` : "", typeof s.movementDir === "number" ? `moving ${s.movementDir}° at ${String(s.movementSpeed)} mph` : ""].filter(Boolean).join(" · "),
    });
  }
  return out;
}

/** Warning-text links (wp3026web.txt, io0426web.txt, sh..) in the JTWC RSS; advisories (abpw/abio) skipped. */
export function jtwcWarningLinks(rss: string): string[] {
  const links = new Set<string>();
  for (const m of rss.matchAll(/https:\/\/www\.metoc\.navy\.mil\/jtwc\/products\/((?:wp|io|sh|ep|cp)\d{4})web\.txt/g)) links.add(m[0]);
  return [...links];
}

function latLonFromText(lat: string, ns: string, lon: string, ew: string): { lat: number; lon: number } {
  return { lat: Number(lat) * (ns === "S" ? -1 : 1), lon: Number(lon) * (ew === "W" ? -1 : 1) };
}

/** Decode a JTWC day/hour stamp like 021200Z against the issue time. */
function jtwcTime(stamp: string, now: number): number | null {
  const m = /^(\d{2})(\d{2})(\d{2})Z$/.exec(stamp);
  if (!m) return null;
  const ref = new Date(now);
  let t = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), Number(m[1]), Number(m[2]), Number(m[3]));
  if (t - now > 20 * 86_400_000) t = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - 1, Number(m[1]), Number(m[2]), Number(m[3]));
  if (now - t > 20 * 86_400_000) t = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + 1, Number(m[1]), Number(m[2]), Number(m[3]));
  return t;
}

export function parseJtwcWarning(text: string, url: string, now = Date.now()): HazardEvent | null {
  const head = /\d+\.\s+([A-Z ]+?)\s+(\d{2}[A-Z])\s+\(([^)]+)\)\s+WARNING NR\s+(\d+)/.exec(text);
  const pos = /WARNING POSITION:\s*\n\s*(\d{6}Z)\s*-+\s*NEAR\s+([\d.]+)([NS])\s+([\d.]+)([EW])/.exec(text);
  if (!pos) return null;
  const at = latLonFromText(pos[2]!, pos[3]!, pos[4]!, pos[5]!);
  if (!validCoord(at.lat, at.lon)) return null;
  const winds = [...text.matchAll(/MAX SUSTAINED WINDS - (\d+) KT/g)].map((m) => Number(m[1]));
  const kt = winds[0] ?? null;
  const t0 = jtwcTime(pos[1]!, now) ?? now;
  const track: TrackPoint[] = [{ lat: at.lat, lon: at.lon, t: t0, forecast: false, windKt: kt }];
  const forecastPart = text.split(/FORECASTS:/)[1] ?? "";
  let index = 1;
  for (const m of forecastPart.matchAll(/(\d{6}Z)\s*-+\s*([\d.]+)([NS])\s+([\d.]+)([EW])/g)) {
    const p = latLonFromText(m[2]!, m[3]!, m[4]!, m[5]!);
    if (validCoord(p.lat, p.lon)) track.push({ lat: p.lat, lon: p.lon, t: jtwcTime(m[1]!, now), forecast: true, windKt: winds[index] ?? null });
    index += 1;
  }
  const kindWord = head ? titleCase(head[1]!.trim()) : "Tropical cyclone";
  const name = head ? titleCase(head[3]!) : "";
  const code = head?.[2] ?? (/\/([a-z]{2}\d{4})web/.exec(url)?.[1] ?? "").toUpperCase();
  return {
    id: `jtwc:${code}`,
    kind: "storm",
    source: "jtwc",
    title: `${kindWord} ${code}${name ? ` (${name})` : ""}`,
    place: `${Math.abs(at.lat).toFixed(1)}${at.lat >= 0 ? "N" : "S"} ${Math.abs(at.lon).toFixed(1)}${at.lon >= 0 ? "E" : "W"}`,
    lat: at.lat,
    lon: at.lon,
    time: t0,
    ongoing: true,
    magnitude: kt,
    severity: stormSeverity(kt),
    level: `${kindWord}${head ? ` · warning ${Number(head[4])}` : ""}`,
    url,
    summary: kt !== null ? `Max sustained winds ${kt} kt (1-min)` : "",
    track,
  };
}

export function parseXweather(text: string): HazardEvent[] {
  const data = json(text, "Xweather") as { success?: boolean; error?: { description?: string } | null; response?: Record<string, unknown>[] };
  if (data?.success === false) throw new HazardError(/auth|key|client/i.test(data.error?.description ?? "") ? "key" : "http", "Xweather refused the request");
  const out: HazardEvent[] = [];
  for (const item of data?.response ?? []) {
    const pos = ((item.position ?? {}) as { loc?: { lat?: number; long?: number }; details?: { stormName?: string; windSpeedKTS?: number; stormCat?: string }; timestamp?: number });
    const lat = pos.loc?.lat;
    const lon = pos.loc?.long;
    if (!validCoord(lat, lon)) continue;
    const kt = typeof pos.details?.windSpeedKTS === "number" ? pos.details.windSpeedKTS : null;
    out.push({
      id: `xweather:${String(item.id ?? pos.details?.stormName)}`,
      kind: "storm",
      source: "xweather",
      title: pos.details?.stormName ?? "Tropical cyclone",
      place: "",
      lat,
      lon: lon as number,
      time: typeof pos.timestamp === "number" ? pos.timestamp * 1000 : Date.now(),
      ongoing: true,
      magnitude: kt,
      severity: stormSeverity(kt),
      level: pos.details?.stormCat ?? stormClass(kt),
      url: "https://www.xweather.com/",
      summary: "",
    });
  }
  return out;
}

export function parseHazard(id: HazardSourceId, text: string): HazardEvent[] {
  switch (id) {
    case "usgs":
      return parseUsgs(text);
    case "emsc":
      return parseEmsc(text);
    case "gfz":
      return parseFdsnText(text, "gfz");
    case "gdacs-eq":
      return parseGdacs(text, "quake", id);
    case "usgs-hans":
      return parseHans(text);
    case "gvp":
      return parseGvp(text);
    case "eonet-volcanoes":
      return parseEonet(text, "volcano", id);
    case "gdacs-vo":
      return parseGdacs(text, "volcano", id);
    case "nhc":
      return parseNhc(text);
    case "gdacs-tc":
      return parseGdacs(text, "storm", id);
    case "eonet-storms":
      return parseEonet(text, "storm", id);
    case "xweather":
      return parseXweather(text);
    case "jtwc":
      throw new HazardError("parse", "JTWC needs the warning texts (see hazard-fetch)");
  }
}

// ---------------------------------------------------------------------------------------------
// Filter, dedupe, chain

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function nameTokens(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/volcano|tropical|cyclone|storm|typhoon|hurricane|super|depression|eruption|-\d{2}\b/g, " ")
    .split(/[^a-z]+/)
    .filter((w) => w.length > 2);
}

/** Same event from two sources: same name word (storms, volcanoes) or close in place and time (quakes). */
export function sameEvent(a: HazardEvent, b: HazardEvent): boolean {
  if (a.kind !== b.kind) return false;
  const km = distanceKm(a, b);
  if (a.kind === "quake") return km < 120 && Math.abs(a.time - b.time) < 90_000 && Math.abs((a.magnitude ?? 0) - (b.magnitude ?? 0)) < 0.8;
  const ta = nameTokens(a.title);
  const shared = nameTokens(b.title).some((w) => ta.includes(w));
  return a.kind === "volcano" ? (shared && km < 150) || km < 8 : (shared && km < 1500) || km < 150;
}

/** Merge per-source lists in priority order. The first source wins; later duplicates add tracks/cones it lacks. */
export function mergeEvents(lists: HazardEvent[][]): HazardEvent[] {
  const out: HazardEvent[] = [];
  for (const list of lists) {
    for (const event of list) {
      const twin = out.find((have) => sameEvent(have, event));
      if (!twin) {
        out.push({ ...event });
        continue;
      }
      twin.alsoIn = [...new Set([...(twin.alsoIn ?? []), event.source])];
      if (!twin.cone?.length && event.cone?.length) twin.cone = event.cone;
      if (event.track?.length) {
        const past = (twin.track ?? []).filter((p) => !p.forecast);
        const future = (twin.track ?? []).filter((p) => p.forecast);
        if (!past.length || past.length < event.track.filter((p) => !p.forecast).length) {
          twin.track = [...event.track.filter((p) => !p.forecast), ...(future.length ? future : event.track.filter((p) => p.forecast))];
        } else if (!future.length) twin.track = [...past, ...event.track.filter((p) => p.forecast)];
      }
      if (twin.magnitude === null && event.magnitude !== null) twin.magnitude = event.magnitude;
      twin.ongoing = twin.ongoing || event.ongoing;
      twin.severity = Math.max(twin.severity, event.severity) as 0 | 1 | 2 | 3;
    }
  }
  return out;
}

/** Events inside the time window; ongoing ones (elevated volcano, active storm) always stay. */
export function inWindow(events: HazardEvent[], window: HazardWindow, now = Date.now()): HazardEvent[] {
  const cut = now - WINDOW_MS[window];
  return events.filter((event) => event.ongoing || event.time >= cut);
}

export type HazardHealth = { ok: number; errors: number; lastOkAt: number | null; lastErrorAt: number | null; lastError: string | null; cooldownUntil: number; failStreak: number };

export function emptyHazardHealth(): HazardHealth {
  return { ok: 0, errors: 0, lastOkAt: null, lastErrorAt: null, lastError: null, cooldownUntil: 0, failStreak: 0 };
}

/** Backoff after failures: 1 min, 2, 4, ... capped at 30 min. */
export function cooldownMs(failStreak: number): number {
  return Math.min(30 * 60_000, 60_000 * 2 ** Math.max(0, failStreak - 1));
}

export type KindResult = { kind: HazardKind; events: HazardEvent[]; used: HazardSourceId[]; skipped: { id: HazardSourceId; reason: string }[]; error: string | null };

/**
 * Walk a hazard type's chain. Quakes stop at the first source that answers (they all cover the globe);
 * volcanoes and storms merge every answering source, since each covers different regions or basins.
 * A failing source goes on cooldown with exponential backoff and is skipped until it expires.
 */
export async function runHazardChain(opts: {
  kind: HazardKind;
  chain: HazardSourceId[];
  health: Map<HazardSourceId, HazardHealth>;
  hasKey: (id: HazardSourceId) => boolean;
  load: (id: HazardSourceId) => Promise<HazardEvent[]>;
  now?: () => number;
}): Promise<KindResult> {
  const now = opts.now ?? Date.now;
  const lists: HazardEvent[][] = [];
  const used: HazardSourceId[] = [];
  const skipped: { id: HazardSourceId; reason: string }[] = [];
  const firstOnly = opts.kind === "quake";
  for (const id of opts.chain) {
    const info = HAZARD_SOURCES.find((s) => s.id === id);
    if (!info || info.kind !== opts.kind) continue;
    if (info.needsKey && !opts.hasKey(id)) {
      skipped.push({ id, reason: "no key saved" });
      continue;
    }
    const h = opts.health.get(id) ?? emptyHazardHealth();
    opts.health.set(id, h);
    if (h.cooldownUntil > now()) {
      skipped.push({ id, reason: `paused after errors until ${new Date(h.cooldownUntil).toISOString().slice(11, 16)} UTC` });
      continue;
    }
    try {
      const events = await opts.load(id);
      h.ok += 1;
      h.lastOkAt = now();
      h.failStreak = 0;
      h.cooldownUntil = 0;
      lists.push(events);
      used.push(id);
      if (firstOnly) break;
    } catch (error) {
      h.errors += 1;
      h.failStreak += 1;
      h.lastErrorAt = now();
      h.lastError = error instanceof Error ? error.message : "failed";
      h.cooldownUntil = now() + cooldownMs(h.failStreak);
      skipped.push({ id, reason: h.lastError });
    }
  }
  const events = mergeEvents(lists);
  return { kind: opts.kind, events, used, skipped, error: used.length ? null : skipped.map((s) => `${hazardSourceLabel(s.id)}: ${s.reason}`).join("; ") || "No source enabled" };
}

// ---------------------------------------------------------------------------------------------
// Alerts (AUT)

export type HazardAlertRule = { kind: HazardKind; minMagnitude: number; region: string };

/**
 * Region filter for alerts: empty matches all; "lat,lon,radiusKm" is a circle; anything else is a
 * comma list of words matched against the place and title ("japan, chile").
 */
export function regionMatches(event: HazardEvent, region: string): boolean {
  const text = region.trim();
  if (!text) return true;
  const circle = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*(?:km)?\s*$/i.exec(text);
  if (circle) return distanceKm(event, { lat: Number(circle[1]), lon: Number(circle[2]) }) <= Number(circle[3]);
  const blob = `${event.title} ${event.place}`.toLowerCase();
  return text
    .split(",")
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
    .some((w) => blob.includes(w));
}

/** Alert key: changes when a volcano's level or a storm's category goes up, so the alert fires again. */
export function alertKey(event: HazardEvent): string {
  if (event.kind === "quake") return `hz:${event.id}`;
  if (event.kind === "storm") return `hz:${event.id}:${stormSeverity(event.magnitude) || event.severity}`;
  return `hz:${event.id}:${event.severity}`;
}

export function alertMatches(event: HazardEvent, rule: HazardAlertRule): boolean {
  if (event.kind !== rule.kind || !regionMatches(event, rule.region)) return false;
  if (rule.kind === "quake") return (event.magnitude ?? 0) >= rule.minMagnitude;
  if (rule.kind === "storm") return rule.minMagnitude <= 0 || (event.magnitude ?? 0) >= rule.minMagnitude;
  return event.severity >= Math.max(1, Math.round(rule.minMagnitude));
}

/**
 * New alerts since the last run. A seen key list keeps repeats out; storms and volcanoes whose
 * category or alert level rose get a new key and alert again ("strengthening" / "elevated").
 */
export function newAlerts(events: HazardEvent[], rule: HazardAlertRule, seen: string[]): { fresh: HazardEvent[]; seen: string[] } {
  const fresh = events.filter((event) => alertMatches(event, rule) && !seen.includes(alertKey(event)));
  return { fresh, seen: [...new Set([...fresh.map(alertKey), ...seen])].slice(0, 400) };
}

export function describeEvent(event: HazardEvent): string {
  if (event.kind === "quake") return `M${event.magnitude?.toFixed(1) ?? "?"} ${event.place || event.title}${event.depthKm != null ? ` (${Math.round(event.depthKm)} km deep)` : ""}`;
  if (event.kind === "storm") return `${event.title}${event.magnitude !== null ? ` ${event.magnitude} kt` : ""} at ${event.lat.toFixed(1)}, ${event.lon.toFixed(1)}`;
  return `${event.title}${event.level ? ` [${event.level}]` : ""}`;
}

/** Plain-text hazard block for the brief prompt and the model analysis. */
export function hazardContext(events: HazardEvent[], now = Date.now()): string {
  if (!events.length) return "Natural hazards: no data loaded.";
  const quakes = events.filter((e) => e.kind === "quake" && (e.magnitude ?? 0) >= 5 && now - e.time < 86_400_000 * 2).sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0)).slice(0, 6);
  const volcanoes = events.filter((e) => e.kind === "volcano" && e.severity >= 2).slice(0, 6);
  const storms = events.filter((e) => e.kind === "storm" && e.ongoing).sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0)).slice(0, 6);
  const lines = ["Natural hazards (live feeds):"];
  lines.push(quakes.length ? `- Earthquakes M5+ last 48h: ${quakes.map(describeEvent).join("; ")}` : "- Earthquakes: none M5+ in the last 48h");
  lines.push(volcanoes.length ? `- Volcanoes at elevated alert / new activity: ${volcanoes.map(describeEvent).join("; ")}` : "- Volcanoes: none elevated");
  lines.push(storms.length ? `- Active tropical cyclones: ${storms.map(describeEvent).join("; ")}` : "- Tropical cyclones: none active");
  return lines.join("\n");
}
