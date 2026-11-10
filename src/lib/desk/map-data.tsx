import { createContext, useContext, useMemo, type ReactNode } from "react";
import { countryById } from "@/lib/desk/gazetteer";
import { useGlobe } from "@/lib/desk/globe-store";
import { linkKindLabel } from "@/lib/desk/links";
import { articleFrom, countriesFor, type Placeable } from "@/lib/desk/places";
import { useDesk } from "@/lib/desk/store";
import type { Country } from "@/lib/desk/gazetteer";
import type { FeedError, MapArticle, Quote, Story } from "@/lib/desk/types";

export type MapLocation = {
  key: string;
  lat: number;
  lng: number;
  countryId: string;
  articles: MapArticle[];
  /** Minutes since the newest story here was published, when known. */
  freshest: number | null;
};

export type MapArc = { key: string; from: Country; to: Country; count: number };

export type MapData = {
  /** Articles on the map: live stories and saved links, plus the saved picture (or only the picture). */
  displayed: MapArticle[];
  /** Extra countries named by a live story beyond its primary one. */
  extras: { url: string; countryId: string }[];
  counts: Map<string, number>;
  ranked: { country: Country; count: number }[];
  maxCount: number;
  locations: MapLocation[];
  arcs: MapArc[];
  placementFor: Map<string, string>;
  /** Primary country for a story or link url, when one was found. */
  countryForUrl: Map<string, string>;
  publishedAt: Map<string, number>;
};

export type DeskData = {
  stories: Story[];
  feedErrors: FeedError[];
  feedStatus: "loading" | "ready" | "error";
  quotes: Quote[];
  tape: Quote[];
};

const MapContext = createContext<MapData | null>(null);
const DataContext = createContext<DeskData>({ stories: [], feedErrors: [], feedStatus: "loading", quotes: [], tape: [] });

function sourceOf(story: Story): string {
  try {
    return new URL(story.url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function computeMapData(
  stories: Story[],
  links: { url: string; title: string; note: string; author: string; kind: Parameters<typeof linkKindLabel>[0]; at: string }[],
  placements: { url: string; countryId: string }[],
  archive: MapArticle[],
  picture: boolean,
  now = Date.now(),
): MapData {
  const placementFor = new Map(placements.map((item) => [item.url, item.countryId]));
  const publishedAt = new Map<string, number>();
  for (const story of stories) {
    const at = story.publishedAt ? Date.parse(story.publishedAt) : NaN;
    if (Number.isFinite(at)) publishedAt.set(story.url, at);
  }
  const items: Placeable[] = [
    ...stories.map((story) => ({ url: story.url, title: story.title, text: story.summary, source: sourceOf(story) })),
    ...links.map((link) => ({ url: link.url, title: link.title, text: `${link.note} ${link.author}`, source: linkKindLabel(link.kind) })),
  ];
  const articles: MapArticle[] = [];
  const extras: { url: string; countryId: string }[] = [];
  const seen = new Set<string>();
  const countryForUrl = new Map<string, string>();
  for (const item of items) {
    if (!item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    const countries = countriesFor(item, placementFor.get(item.url));
    const primary = countries[0];
    if (!primary) continue;
    countryForUrl.set(item.url, primary.id);
    articles.push(articleFrom(item, primary));
    for (const country of countries.slice(1)) extras.push({ url: item.url, countryId: country.id });
  }

  let displayed: MapArticle[];
  if (picture) displayed = archive;
  else {
    const live = new Set(articles.map((item) => item.url));
    displayed = [...articles, ...archive.filter((item) => !live.has(item.url))];
  }
  for (const item of displayed) if (!countryForUrl.has(item.url)) countryForUrl.set(item.url, item.countryId);

  const counts = new Map<string, number>();
  const bump = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const article of displayed) bump(article.countryId);
  if (!picture) {
    const claimed = new Set(displayed.map((item) => `${item.url}:${item.countryId}`));
    for (const extra of extras) if (!claimed.has(`${extra.url}:${extra.countryId}`)) bump(extra.countryId);
  }
  const ranked = [...counts.entries()]
    .map(([id, count]) => ({ country: countryById(id), count }))
    .filter((item): item is { country: Country; count: number } => Boolean(item.country))
    .sort((a, b) => b.count - a.count || a.country.name.localeCompare(b.country.name));

  const byKey = new Map<string, MapLocation>();
  for (const article of displayed) {
    const key = `${article.lat.toFixed(2)},${article.lon.toFixed(2)}`;
    let location = byKey.get(key);
    if (!location) {
      location = { key, lat: article.lat, lng: article.lon, countryId: article.countryId, articles: [], freshest: null };
      byKey.set(key, location);
    }
    location.articles.push(article);
    const at = publishedAt.get(article.url);
    if (at !== undefined) {
      const minutes = Math.max(0, (now - at) / 60000);
      location.freshest = location.freshest === null ? minutes : Math.min(location.freshest, minutes);
    }
  }
  const locations = [...byKey.values()].sort((a, b) => b.articles.length - a.articles.length);

  const pairs = new Map<string, MapArc>();
  if (!picture) {
    for (const extra of extras) {
      const fromId = countryForUrl.get(extra.url);
      const from = countryById(fromId);
      const to = countryById(extra.countryId);
      if (!from || !to || from.id === to.id) continue;
      const [a, b] = from.id < to.id ? [from, to] : [to, from];
      const key = `${a.id}-${b.id}`;
      const arc = pairs.get(key);
      if (arc) arc.count += 1;
      else pairs.set(key, { key, from: a, to: b, count: 1 });
    }
  }
  const arcs = [...pairs.values()].sort((a, b) => b.count - a.count).slice(0, 60);

  return {
    displayed,
    extras,
    counts,
    ranked,
    maxCount: ranked[0]?.count ?? 0,
    locations,
    arcs,
    placementFor,
    countryForUrl,
    publishedAt,
  };
}

/** Computes the map picture once for the whole desk (globe, flat map, HUD panels share it). */
export function MapDataProvider({ data, children }: { data: DeskData; children: ReactNode }) {
  const links = useDesk((s) => s.savedLinks);
  const placements = useDesk((s) => s.mapPlacements);
  const archive = useDesk((s) => s.mapArchive);
  const picture = useGlobe((s) => s.picture);
  const map = useMemo(
    () => computeMapData(data.stories, links ?? [], placements ?? [], archive ?? [], picture),
    [data.stories, links, placements, archive, picture],
  );
  return (
    <DataContext.Provider value={data}>
      <MapContext.Provider value={map}>{children}</MapContext.Provider>
    </DataContext.Provider>
  );
}

export function useMapData(): MapData {
  const value = useContext(MapContext);
  if (!value) throw new Error("useMapData needs MapDataProvider");
  return value;
}

export function useDeskData(): DeskData {
  return useContext(DataContext);
}

/** 0..5 heat level, matching the old choropleth thresholds. */
export function heatLevel(count: number): number {
  if (count >= 8) return 5;
  if (count >= 5) return 4;
  if (count >= 3) return 3;
  if (count >= 2) return 2;
  if (count >= 1) return 1;
  return 0;
}
