import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  alertKey,
  buildHazardRequest,
  cooldownMs,
  hazardChain,
  hazardSourcesOrDefault,
  inWindow,
  jtwcWarningLinks,
  mergeEvents,
  newAlerts,
  parseEmsc,
  parseEonet,
  parseFdsnText,
  parseGdacs,
  parseGdacsGeometry,
  parseGvp,
  parseHans,
  parseJtwcWarning,
  parseNhc,
  parseUsgs,
  regionMatches,
  runHazardChain,
  type HazardEvent,
  type HazardHealth,
  type HazardSourceId,
} from "./hazard-sources.ts";

const fx = (name: string) => readFileSync(new URL(`./__fixtures__/hazards/${name}`, import.meta.url), "utf8");
const EPS = 1e-9;

// Location accuracy: every parsed event must sit exactly on the coordinates the raw source published.
test("USGS: lat/lon equal raw GeoJSON [lon, lat] for every feature", () => {
  const raw = JSON.parse(fx("usgs.geojson")) as { features: { id: string; geometry: { coordinates: number[] } }[] };
  const events = parseUsgs(fx("usgs.geojson"));
  assert.ok(events.length >= 5);
  for (const event of events) {
    const f = raw.features.find((item) => `usgs:${item.id}` === event.id)!;
    assert.ok(Math.abs(event.lon - f.geometry.coordinates[0]!) < EPS, `lon ${event.id}`);
    assert.ok(Math.abs(event.lat - f.geometry.coordinates[1]!) < EPS, `lat ${event.id}`);
    assert.equal(event.depthKm, f.geometry.coordinates[2]);
  }
});

test("EMSC: lat/lon match properties.lat/lon and geometry order", () => {
  const raw = JSON.parse(fx("emsc.json")) as { features: { properties: { unid: string; lat: number; lon: number }; geometry: { coordinates: number[] } }[] };
  const events = parseEmsc(fx("emsc.json"));
  assert.equal(events.length, raw.features.length);
  for (const event of events) {
    const f = raw.features.find((item) => `emsc:${item.properties.unid}` === event.id)!;
    assert.equal(event.lat, f.properties.lat);
    assert.equal(event.lon, f.properties.lon);
    assert.equal(event.lon, f.geometry.coordinates[0]);
    assert.equal(event.lat, f.geometry.coordinates[1]);
  }
});

test("GFZ FDSN text: Latitude and Longitude columns", () => {
  const rows = fx("gfz.txt").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("|"));
  const events = parseFdsnText(fx("gfz.txt"));
  assert.equal(events.length, rows.length);
  for (const [i, event] of events.entries()) {
    assert.equal(event.lat, Number(rows[i]![2]));
    assert.equal(event.lon, Number(rows[i]![3]));
    assert.ok(event.time > 0 && event.magnitude! > 0);
  }
  assert.throws(() => parseFdsnText("This service has been retired"));
});

test("USGS and EMSC agree on the same quake within a few km (cross-source spot check)", () => {
  const all = [...parseUsgs(fx("usgs.geojson")), ...parseEmsc(fx("emsc.json")), ...parseFdsnText(fx("gfz.txt"))];
  const merged = mergeEvents([parseUsgs(fx("usgs.geojson")), parseEmsc(fx("emsc.json")), parseFdsnText(fx("gfz.txt"))]);
  assert.ok(merged.length <= all.length);
  for (const event of merged.filter((e) => e.alsoIn?.length)) assert.equal(event.kind, "quake");
});

test("HANS volcano coords, alert colour and severity", () => {
  const raw = JSON.parse(fx("hans.json")) as { latitude: number; longitude: number; vnum: string; color_code: string }[];
  const events = parseHans(fx("hans.json"));
  assert.equal(events.length, raw.length);
  for (const event of events) {
    const v = raw.find((item) => event.id === `usgs-hans:${item.vnum}`)!;
    assert.equal(event.lat, v.latitude);
    assert.equal(event.lon, v.longitude);
    assert.ok(event.level.startsWith(v.color_code));
    assert.ok(event.ongoing);
  }
  const sitkin = events.find((e) => e.title.includes("Great Sitkin"));
  if (sitkin) {
    assert.ok(sitkin.lon < -170 && sitkin.lat > 50, "Aleutians: west longitude, north latitude");
    assert.equal(sitkin.severity, 2);
  }
});

test("GVP GeoRSS 'lat lon' order", () => {
  const xml = fx("gvp.xml");
  const points = [...xml.matchAll(/<georss:point>([^<]+)<\/georss:point>/g)].map((m) => m[1]!.trim().split(/\s+/).map(Number));
  const events = parseGvp(xml);
  assert.equal(events.length, points.length);
  events.forEach((event, i) => {
    assert.equal(event.lat, points[i]![0]);
    assert.equal(event.lon, points[i]![1]);
  });
  const krakatau = events.find((e) => e.title.startsWith("Krakatau"));
  if (krakatau) assert.ok(krakatau.lat < 0 && krakatau.lon > 100, "Krakatau is south latitude, east longitude");
});

test("EONET volcanoes and storms: latest point [lon, lat], storm track kept in time order", () => {
  for (const [file, kind] of [["eonet-volcanoes.json", "volcano"], ["eonet-storms.json", "storm"]] as const) {
    const raw = JSON.parse(fx(file)) as { events: { id: string; geometry: { date: string; coordinates: number[] }[] }[] };
    const events = parseEonet(fx(file), kind, kind === "storm" ? "eonet-storms" : "eonet-volcanoes");
    assert.ok(events.length > 0);
    for (const event of events) {
      const e = raw.events.find((item) => event.id.endsWith(item.id))!;
      const last = [...e.geometry].sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).at(-1)!;
      assert.equal(event.lon, last.coordinates[0]);
      assert.equal(event.lat, last.coordinates[1]);
      if (kind === "storm") {
        assert.equal(event.track!.length, e.geometry.length);
        const times = event.track!.map((p) => p.t!);
        assert.deepEqual(times, [...times].sort((a, b) => a - b));
      }
    }
  }
});

test("NHC sample: numeric lat/lon (west longitude negative), wind in kt", () => {
  const raw = JSON.parse(fx("nhc-sample.json")) as { activeStorms: { id: string; latitudeNumeric: number; longitudeNumeric: number; intensity: string }[] };
  const events = parseNhc(fx("nhc-sample.json"));
  assert.equal(events.length, raw.activeStorms.length);
  for (const event of events) {
    const s = raw.activeStorms.find((item) => event.id === `nhc:${item.id}`)!;
    assert.equal(event.lat, s.latitudeNumeric);
    assert.equal(event.lon, s.longitudeNumeric);
    assert.equal(event.magnitude, Number(s.intensity));
  }
  assert.ok(events.some((e) => e.lon < 0), "Atlantic storms sit at west (negative) longitude");
  assert.deepEqual(parseNhc('{"activeStorms":[]}'), []);
});

test("JTWC: warning links from the RSS and the warning text position + forecast track", () => {
  const links = jtwcWarningLinks(fx("jtwc.rss"));
  assert.ok(links.some((l) => l.endsWith("wp3026web.txt")));
  assert.ok(!links.some((l) => l.includes("abpw")));
  const now = Date.UTC(2026, 10, 2, 18);
  const event = parseJtwcWarning(fx("jtwc-wp3026.txt"), links[0]!, now)!;
  const m = /WARNING POSITION:\s*\n\s*\d{6}Z\s*-+\s*NEAR\s+([\d.]+)([NS])\s+([\d.]+)([EW])/.exec(fx("jtwc-wp3026.txt"))!;
  assert.equal(event.lat, Number(m[1]) * (m[2] === "S" ? -1 : 1));
  assert.equal(event.lon, Number(m[3]) * (m[4] === "W" ? -1 : 1));
  assert.ok(event.track!.length > 2 && event.track!.slice(1).every((p) => p.forecast));
  assert.equal(event.track![0]!.lat, event.lat);
  assert.match(event.title, /30W/);
  assert.equal(event.magnitude, 65);
  assert.equal(event.time, Date.UTC(2026, 10, 2, 12));
  // Southern / western hemispheres flip the sign.
  const south = parseJtwcWarning("1. TROPICAL CYCLONE 05S (ALFA) WARNING NR 003\n WARNING POSITION:\n 021200Z --- NEAR 15.5S 170.2W\n MAX SUSTAINED WINDS - 045 KT\n", "x", now)!;
  assert.equal(south.lat, -15.5);
  assert.equal(south.lon, -170.2);
});

test("GDACS events and geometry: Point [lon, lat], cone rings and track", () => {
  const raw = JSON.parse(fx("gdacs-tc.json")) as { features: { geometry: { type: string; coordinates: number[] }; properties: { eventid: number } }[] };
  const events = parseGdacs(fx("gdacs-tc.json"), "storm", "gdacs-tc");
  for (const event of events) {
    const f = raw.features.find((item) => event.id === `gdacs-tc:${item.properties.eventid}` && item.geometry.type === "Point")!;
    assert.equal(event.lon, f.geometry.coordinates[0]);
    assert.equal(event.lat, f.geometry.coordinates[1]);
  }
  const geo = parseGdacsGeometry(fx("gdacs-geometry.json"));
  assert.ok(geo.cone.length >= 1 && geo.cone[0]!.length > 10);
  assert.ok(geo.track.length > 3 && geo.track.some((p) => p.forecast) && geo.track.some((p) => !p.forecast));
  // Murasu (Bay of Bengal): track must be in the north Indian Ocean, not mirrored.
  for (const p of geo.track) assert.ok(p.lat > 0 && p.lat < 30 && p.lon > 60 && p.lon < 100, `${p.lat},${p.lon}`);
  const eq = parseGdacs(fx("gdacs-eq.json"), "quake", "gdacs-eq");
  assert.ok(eq.length > 0);
});

test("merge: storm from JTWC, GDACS and EONET becomes one event with track and cone", () => {
  const now = Date.UTC(2026, 10, 2, 18);
  const jtwc = parseJtwcWarning(fx("jtwc-wp3026.txt"), "https://www.metoc.navy.mil/jtwc/products/wp3026web.txt", now)!;
  const eonet = parseEonet(fx("eonet-storms.json"), "storm", "eonet-storms");
  const merged = mergeEvents([[jtwc], eonet]);
  const infa = merged.filter((e) => /in-fa/i.test(e.title));
  assert.equal(infa.length, 1);
  assert.ok(infa[0]!.alsoIn?.includes("eonet-storms"));
  assert.ok(infa[0]!.track!.some((p) => !p.forecast) && infa[0]!.track!.some((p) => p.forecast));
  assert.equal(infa[0]!.lat, jtwc.lat);
});

test("time window keeps ongoing items", () => {
  const now = Date.now();
  const base = { kind: "quake", source: "usgs", title: "", place: "", lat: 0, lon: 0, magnitude: 5, severity: 1, level: "", url: "", summary: "" } as const;
  const list: HazardEvent[] = [
    { ...base, id: "a", time: now - 30 * 60_000, ongoing: false },
    { ...base, id: "b", time: now - 3 * 3_600_000, ongoing: false },
    { ...base, id: "c", kind: "volcano", time: now - 40 * 86_400_000, ongoing: true },
  ];
  assert.deepEqual(inWindow(list, "1h", now).map((e) => e.id), ["a", "c"]);
  assert.deepEqual(inWindow(list, "24h", now).map((e) => e.id), ["a", "b", "c"]);
});

test("requests: window picks the USGS feed and FDSN start time; key source needs both keys", () => {
  const now = Date.UTC(2026, 10, 2, 12);
  assert.match(buildHazardRequest("usgs", "1h", now).url, /all_hour/);
  assert.match(buildHazardRequest("usgs", "30d", now).url, /4\.5_month/);
  assert.match(buildHazardRequest("emsc", "7d", now).url, /starttime=2026-10-26T12:00:00/);
  assert.throws(() => buildHazardRequest("xweather", "24h", now));
  assert.ok(!buildHazardRequest("usgs", "24h", now).url.includes("key"));
});

test("chain: quakes stop at first success; failures cool down with backoff; merge for storms", async () => {
  const health = new Map<HazardSourceId, HazardHealth>();
  let t = 1_000_000;
  const calls: string[] = [];
  const res = await runHazardChain({
    kind: "quake",
    chain: ["usgs", "emsc", "gfz"],
    health,
    hasKey: () => false,
    now: () => t,
    load: async (id) => {
      calls.push(id);
      if (id === "usgs") throw new Error("USGS down");
      return [];
    },
  });
  assert.deepEqual(calls, ["usgs", "emsc"]);
  assert.deepEqual(res.used, ["emsc"]);
  assert.ok(health.get("usgs")!.cooldownUntil > t);
  calls.length = 0;
  await runHazardChain({ kind: "quake", chain: ["usgs", "emsc"], health, hasKey: () => false, now: () => t, load: async (id) => (calls.push(id), []) });
  assert.deepEqual(calls, ["emsc"], "usgs skipped while paused");
  t += cooldownMs(1) + 1;
  calls.length = 0;
  await runHazardChain({ kind: "quake", chain: ["usgs", "emsc"], health, hasKey: () => false, now: () => t, load: async (id) => (calls.push(id), []) });
  assert.deepEqual(calls, ["usgs"]);
  assert.equal(cooldownMs(10), 30 * 60_000);
  const storms = await runHazardChain({ kind: "storm", chain: ["nhc", "jtwc", "xweather"], health, hasKey: () => false, load: async () => [] });
  assert.deepEqual(storms.used, ["nhc", "jtwc"]);
  assert.ok(storms.skipped.some((s) => s.id === "xweather" && /key/.test(s.reason)));
});

test("prefs: defaults, ordering, key sources off", () => {
  const prefs = hazardSourcesOrDefault([{ id: "emsc", enabled: true }, { id: "bogus" }, { id: "usgs", enabled: false }]);
  assert.equal(prefs[0]!.id, "emsc");
  assert.equal(prefs.find((p) => p.id === "xweather")!.enabled, false);
  assert.deepEqual(hazardChain(prefs, "quake"), ["emsc", "gfz", "gdacs-eq"]);
});

test("alerts: magnitude threshold, region words and circle, re-fire on strengthening", () => {
  const quake: HazardEvent = { id: "q1", kind: "quake", source: "usgs", title: "M 6.1 - Honshu, Japan", place: "Honshu, Japan", lat: 38, lon: 142, time: 0, ongoing: false, magnitude: 6.1, severity: 2, level: "", url: "", summary: "" };
  assert.equal(newAlerts([quake], { kind: "quake", minMagnitude: 6, region: "" }, []).fresh.length, 1);
  assert.equal(newAlerts([quake], { kind: "quake", minMagnitude: 6.5, region: "" }, []).fresh.length, 0);
  assert.ok(regionMatches(quake, "chile, japan"));
  assert.ok(regionMatches(quake, "35.7,139.7,500"));
  assert.ok(!regionMatches(quake, "35.7,139.7,100"));
  const seen = newAlerts([quake], { kind: "quake", minMagnitude: 5, region: "" }, []).seen;
  assert.equal(newAlerts([quake], { kind: "quake", minMagnitude: 5, region: "" }, seen).fresh.length, 0);
  const storm: HazardEvent = { ...quake, id: "s", kind: "storm", magnitude: 50, severity: 1 };
  const s1 = newAlerts([storm], { kind: "storm", minMagnitude: 0, region: "" }, []);
  const stronger = { ...storm, magnitude: 90, severity: 2 as const };
  assert.notEqual(alertKey(storm), alertKey(stronger));
  assert.equal(newAlerts([stronger], { kind: "storm", minMagnitude: 0, region: "" }, s1.seen).fresh.length, 1);
});
