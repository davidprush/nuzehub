import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import type { YoutubeAction } from "./actions.ts";
import type { SavedSearch } from "./types.ts";

const host = createServerOnlyFn(async () => import("@/lib/host/youtube.server"));

export const loadYoutube = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).loadYoutubeSnapshot();
});

export const loadYoutubeTranscript = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => ({ id: String(input?.id ?? "").slice(0, 200) }))
  .handler(async ({ data }) => (await host()).loadYoutubeTranscript(data.id));

export const runYoutube = createServerFn({ method: "POST" })
  .validator((input: YoutubeAction & { fileName?: string; fileBase64?: string }) => input)
  .handler(async ({ data }) => (await host()).runYoutubeAction(data));

export const loadYoutubeSearches = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).loadSavedSearches();
});

export const saveYoutubeSearches = createServerFn({ method: "POST" })
  .validator((input: { searches: SavedSearch[] }) => ({
    searches: Array.isArray(input?.searches) ? input.searches.slice(0, 50) : [],
  }))
  .handler(async ({ data }) => (await host()).saveSavedSearches(data.searches));
