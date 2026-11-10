import type { HomeBlock } from "./types";

export function briefLayout(order: HomeBlock[] | undefined): HomeBlock[] {
  const known: HomeBlock[] = ["geo", "feeds", "rail"];
  const next = (order ?? []).filter((id): id is HomeBlock => known.includes(id));
  for (const id of known) if (!next.includes(id)) next.push(id);
  return next;
}

/** The fixed head of the Brief page: sources, then the written brief, then the stories queued from News. */
export const BRIEF_HEAD = ["sources", "model", "news-clips"];

/** Head first, then pinned and market clips, then geopolitics (+ natural hazards) / feeds / the rail in the chosen order. */
export function defaultBriefSections(order: HomeBlock[] | undefined): string[] {
  const tail: string[] = [];
  for (const id of briefLayout(order)) {
    if (id === "geo") tail.push("geo", "hazards");
    if (id === "feeds") tail.push("feeds");
    if (id === "rail") tail.push("day", "watchlist");
  }
  return [...BRIEF_HEAD, "pinned", "market-clips", ...tail];
}

// Natural hazards travel with Geopolitics.
const BRIEF_LAYOUT_IDS = new Set(["geo", "hazards", "feeds", "day", "watchlist"]);

/** Keep the head fixed, keep other clips where they are, and restack geopolitics, feeds, and the rail. */
export function applyBriefHomeOrder(sections: string[] | undefined, order: HomeBlock[] | undefined): string[] {
  const base = sections?.length ? sections : defaultBriefSections(order);
  const wanted = briefLayout(order).flatMap((id) => (id === "rail" ? ["day", "watchlist"] : id === "geo" ? ["geo", "hazards"] : [id]));
  let cursor = 0;
  const next = base.map((id) => {
    if (!BRIEF_LAYOUT_IDS.has(id)) return id;
    const slot = wanted[cursor];
    cursor += 1;
    return slot ?? id;
  });
  for (const id of wanted) if (!next.includes(id)) next.push(id);
  return [...BRIEF_HEAD, ...next.filter((id) => !BRIEF_HEAD.includes(id))];
}
