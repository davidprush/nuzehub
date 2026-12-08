/**
 * 1.2.11 fix 12: name the feeds that failed instead of only counting them (Feeds chip title and News notice).
 */
import type { FeedError, Source } from "@/lib/desk/types";

export function feedErrorNames(errors: FeedError[], sources: Source[]): string[] {
  const names: string[] = [];
  for (const error of errors) {
    const source = sources.find((item) => item.url === error.url);
    let name = source?.name ?? "";
    if (!name) {
      try {
        name = new URL(error.url).hostname.replace(/^www\./, "");
      } catch {
        name = error.url || "Unknown feed";
      }
    }
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

export function feedChipTitle(errors: FeedError[], sources: Source[]): string {
  const names = feedErrorNames(errors, sources);
  if (!names.length) return "All feeds answered";
  return `Did not load: ${names.join(", ")}`;
}
