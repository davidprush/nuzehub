/**
 * Server-side hazard loading: real fetches, per-source cache, health/backoff and the per-type chain.
 * Imported only from server functions. Keys (Xweather) come from the host store and only go into the
 * provider request URL; they are never logged or returned.
 */
import {
  buildHazardRequest,
  emptyHazardHealth,
  HAZARD_SOURCES,
  HazardError,
  hazardSourceLabel,
  jtwcWarningLinks,
  parseGdacsGeometry,
  parseHazard,
  parseJtwcWarning,
  runHazardChain,
  type HazardEvent,
  type HazardHealth,
  type HazardKind,
  type HazardSourceId,
  type HazardWindow,
  type KindResult,
} from "./hazard-sources.ts";

const TIMEOUT_MS = 15_000;
const TTL: Record<HazardKind, number> = { quake: 2 * 60_000, volcano: 30 * 60_000, storm: 10 * 60_000 };
const MAX_BODY = 6_000_000;
const health = new Map<HazardSourceId, HazardHealth>();
const cache = new Map<string, { at: number; events: HazardEvent[] }>();

type Keys = Partial<Record<string, string>>;

/** Comma list in NUZEHUB_HAZARD_FAIL makes those sources fail on purpose (QA of the fallback chain). */
function injectedFailure(id: HazardSourceId): boolean {
  const raw = typeof process !== "undefined" ? process.env.NUZEHUB_HAZARD_FAIL : undefined;
  return Boolean(raw && raw.split(",").map((s) => s.trim()).includes(id));
}

async function getText(url: string, headers: Record<string, string>, label: string, timeoutMs = TIMEOUT_MS): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: "follow" });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw new HazardError("timeout", `${label} timed out`);
    throw new HazardError("http", `${label} could not be reached`);
  }
  if (res.status === 204) return "";
  if (res.status === 401 || res.status === 403) throw new HazardError("key", `${label} refused the request (${res.status})`);
  if (!res.ok) throw new HazardError("http", `${label} answered ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BODY) throw new HazardError("parse", `${label} answer too large`);
  return text;
}

async function loadJtwc(window: HazardWindow, now: number): Promise<HazardEvent[]> {
  const req = buildHazardRequest("jtwc", window, now);
  const rss = await getText(req.url, req.headers, "JTWC");
  if (!/<rss/i.test(rss)) throw new HazardError("parse", "JTWC answer was not RSS");
  const links = jtwcWarningLinks(rss).slice(0, 8);
  const events: HazardEvent[] = [];
  for (const link of links) {
    try {
      const event = parseJtwcWarning(await getText(link, req.headers, "JTWC warning"), link, now);
      if (event) events.push(event);
    } catch {
      /* one warning missing does not fail the source */
    }
  }
  return events;
}

/** GDACS storms: attach the forecast cone and track from the geometry endpoint (current storms only). */
async function withGdacsGeometry(events: HazardEvent[]): Promise<HazardEvent[]> {
  const current = events.filter((e) => e.ongoing).slice(0, 8);
  await Promise.all(
    current.map(async (event) => {
      const url = (event as HazardEvent & { geometryUrl?: string }).geometryUrl;
      if (!url || !url.startsWith("https://www.gdacs.org/")) return;
      try {
        const geo = parseGdacsGeometry(await getText(url, { "User-Agent": "NuzeHub/1.0" }, "GDACS geometry"));
        if (geo.cone.length) event.cone = geo.cone;
        if (geo.track.length) event.track = geo.track;
      } catch {
        /* the point still shows without a cone */
      }
    }),
  );
  for (const event of events) delete (event as HazardEvent & { geometryUrl?: string }).geometryUrl;
  return events;
}

export async function loadHazardSource(id: HazardSourceId, window: HazardWindow, keys: Keys, now = Date.now(), useCache = true): Promise<HazardEvent[]> {
  const label = hazardSourceLabel(id);
  if (injectedFailure(id)) throw new HazardError("http", `${label} failed (simulated by NUZEHUB_HAZARD_FAIL)`);
  const info = HAZARD_SOURCES.find((s) => s.id === id)!;
  // Volcano and storm feeds do not take a window; one cached copy serves all windows.
  const cacheKey = info.kind === "quake" || id === "gdacs-eq" ? `${id}:${window}` : id;
  const hit = cache.get(cacheKey);
  if (useCache && hit && now - hit.at < TTL[info.kind]) return hit.events;
  let events: HazardEvent[];
  if (id === "jtwc") events = await loadJtwc(window, now);
  else {
    const req = buildHazardRequest(id, window, now, keys);
    // EMSC answers large windows slowly (10-30 s seen from this host); give it longer before falling back.
    events = parseHazard(id, await getText(req.url, req.headers, label, id === "emsc" ? 30_000 : TIMEOUT_MS));
    if (id === "gdacs-tc") events = await withGdacsGeometry(events);
  }
  cache.set(cacheKey, { at: now, events });
  return events;
}

export async function loadHazards(kinds: HazardKind[], chains: Record<HazardKind, HazardSourceId[]>, window: HazardWindow, keys: Keys): Promise<KindResult[]> {
  return Promise.all(
    kinds.map((kind) =>
      runHazardChain({
        kind,
        chain: chains[kind],
        health,
        hasKey: (id) => (id === "xweather" ? Boolean(keys.xweather_id && keys.xweather_secret) : true),
        load: (id) => loadHazardSource(id, window, keys),
      }),
    ),
  );
}

/** One live call for the Test button (bypasses cache and cooldown). */
export async function testHazardSource(id: HazardSourceId, keys: Keys) {
  const started = Date.now();
  const h = health.get(id) ?? emptyHazardHealth();
  health.set(id, h);
  const info = HAZARD_SOURCES.find((s) => s.id === id)!;
  if (info.needsKey && !(keys.xweather_id && keys.xweather_secret)) return { ok: false as const, ms: 0, error: "No key saved" };
  try {
    const events = await loadHazardSource(id, info.kind === "quake" ? "24h" : "7d", keys, Date.now(), false);
    h.ok += 1;
    h.lastOkAt = Date.now();
    h.failStreak = 0;
    h.cooldownUntil = 0;
    const sample = events[0];
    return { ok: true as const, ms: Date.now() - started, count: events.length, sample: sample ? { title: sample.title, lat: sample.lat, lon: sample.lon } : null };
  } catch (error) {
    const message = error instanceof HazardError ? error.message : `${info.label} request failed`;
    h.errors += 1;
    h.lastErrorAt = Date.now();
    h.lastError = message;
    return { ok: false as const, ms: Date.now() - started, error: message };
  }
}

export function hazardHealth(): Partial<Record<HazardSourceId, HazardHealth>> {
  return Object.fromEntries(health.entries());
}
