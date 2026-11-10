import { countryById } from "@/lib/desk/gazetteer";
import type { MapArticle, MapPin, MapPlacement, MapSnapshot } from "@/lib/desk/types";

export const MAP_KIND = "nuzehub-map";
export const MAP_URL_PREFIX = "nuzehub://map/";
const MAP_URL_PREFIXES = [MAP_URL_PREFIX, "dprdesk://map/", "inkdesk://map/"];

export function mapUrl(id: string): string {
  return `${MAP_URL_PREFIX}${id}`;
}

export function isMapUrl(url: string): boolean {
  return MAP_URL_PREFIXES.some((prefix) => url.startsWith(prefix));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readMapPin(raw: unknown): MapPin | null {
  if (!isRecord(raw)) return null;
  const lon = Number(raw.lon);
  const lat = Number(raw.lat);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 140) : "";
  return {
    id: typeof raw.id === "string" ? raw.id.trim().slice(0, 40) : "",
    lon,
    lat,
    title: title || "Pin",
    note: typeof raw.note === "string" ? raw.note.slice(0, 4000) : "",
    at: typeof raw.at === "string" ? raw.at : new Date().toISOString(),
  };
}

export function readMapArticle(raw: unknown): MapArticle | null {
  if (!isRecord(raw) || typeof raw.url !== "string" || !raw.url.trim()) return null;
  const country = countryById(typeof raw.countryId === "string" ? raw.countryId : "");
  if (!country) return null;
  const lon = Number(raw.lon);
  const lat = Number(raw.lat);
  return {
    url: raw.url.trim().slice(0, 500),
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 240) : raw.url,
    countryId: country.id,
    lon: Number.isFinite(lon) ? lon : country.lon,
    lat: Number.isFinite(lat) ? lat : country.lat,
    source: typeof raw.source === "string" ? raw.source.slice(0, 120) : "",
  };
}

export function readPlacements(raw: unknown): MapPlacement[] {
  if (!Array.isArray(raw)) return [];
  const placements: MapPlacement[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item) || typeof item.url !== "string" || typeof item.countryId !== "string") continue;
    if (!countryById(item.countryId) || seen.has(item.url)) continue;
    seen.add(item.url);
    placements.push({ url: item.url.slice(0, 500), countryId: item.countryId.padStart(3, "0") });
  }
  return placements.slice(0, 200);
}

export function readMapSnapshot(raw: unknown): MapSnapshot | null {
  if (!isRecord(raw)) return null;
  const pins = Array.isArray(raw.pins) ? raw.pins.map(readMapPin).filter((item): item is MapPin => item !== null) : [];
  const articles = Array.isArray(raw.articles) ? raw.articles.map(readMapArticle).filter((item): item is MapArticle => item !== null) : [];
  const placements = readPlacements(raw.placements);
  if (pins.length === 0 && articles.length === 0 && placements.length === 0 && (raw.kind === MAP_KIND || raw.kind === "dprdesk-map" || raw.kind === "inkdesk-map")) {
    return {
      id: typeof raw.id === "string" ? raw.id : "map",
      at: typeof raw.at === "string" ? raw.at : new Date().toISOString(),
      pins: [],
      placements: [],
      articles: [],
    };
  }
  if (pins.length === 0 && articles.length === 0 && placements.length === 0) return null;
  const pinsOut = pins.map((pin, index) => ({ ...pin, id: pin.id || `pin-${index}` })).slice(0, 80);
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 40) : "map",
    at: typeof raw.at === "string" ? raw.at : new Date().toISOString(),
    pins: pinsOut,
    placements,
    articles: articles.slice(0, 200),
  };
}

export function mapNoteBody(snapshot: MapSnapshot): string {
  const when = new Date(snapshot.at);
  const stamp = Number.isNaN(when.getTime()) ? snapshot.at : when.toLocaleString();
  const countries = new Set(snapshot.articles.map((item) => item.countryId));
  const headlines = snapshot.articles
    .slice(0, 12)
    .map((item) => `- ${item.title}`)
    .join("\n");
  const pins = snapshot.pins
    .map((pin) => `- ${pin.title}${pin.note.trim() ? `: ${pin.note.trim()}` : ""}`)
    .join("\n");
  const readable = [
    `# Map · ${stamp}`,
    "",
    `${snapshot.articles.length} article marker${snapshot.articles.length === 1 ? "" : "s"} across ${countries.size} ${countries.size === 1 ? "country" : "countries"}.`,
    `${snapshot.pins.length} pin${snapshot.pins.length === 1 ? "" : "s"}.`,
    headlines ? `\n## Headlines\n${headlines}` : "",
    pins ? `\n## Pins\n${pins}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return `${readable}\n\n\`\`\`nuzehub-map\n${JSON.stringify(snapshot)}\n\`\`\`\n`;
}

export function snapshotFromNote(body: string): MapSnapshot | null {
  const match = body.match(/```(?:nuzehub|dprdesk|inkdesk)-map\n([\s\S]*?)\n```/);
  if (!match?.[1]) return null;
  try {
    return readMapSnapshot(JSON.parse(match[1]) as unknown);
  } catch {
    return null;
  }
}
