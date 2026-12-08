import { useMemo } from "react";
import { useDeskData } from "@/lib/desk/map-data";
import { rankStoriesWithStats, type RankedStory, type StoryStats } from "@/lib/desk/rank";
import { useDesk } from "@/lib/desk/store";
import type { NewsVote, Prefs, Story } from "@/lib/desk/types";

/**
 * 1.2.7: the one ranked, de-duplicated story list behind the header "Stories" chip, the Sitrep count and the
 * Intel feed ("N of M"). Before 1.2.7 the header counted every fetched story while Sitrep and Intel counted the
 * ranked week, so the two disagreed (619 vs 593). One cached computation serves every caller.
 */
let last: { stories: Story[]; prefs: Prefs; votes: NewsVote[]; minute: number; out: { ranked: RankedStory[]; stats: StoryStats } } | null = null;

export function deskStories(stories: Story[], prefs: Prefs, votes: NewsVote[], now = Date.now()) {
  const minute = Math.floor(now / 60_000);
  if (last && last.stories === stories && last.prefs === prefs && last.votes === votes && last.minute === minute) return last.out;
  const out = rankStoriesWithStats(stories, prefs, "7", now, votes);
  last = { stories, prefs, votes, minute, out };
  return out;
}

const NO_VOTES: NewsVote[] = [];

export function useDeskStories(): { ranked: RankedStory[]; stats: StoryStats } {
  const { stories } = useDeskData();
  const prefs = useDesk((s) => s.prefs);
  const votes = useDesk((s) => s.newsVotes) ?? NO_VOTES;
  return useMemo(() => deskStories(stories, prefs, votes), [stories, prefs, votes]);
}

/** Tooltip for the Stories chip: where the fetched stories that are not on the desk went. */
export function storyStatsTitle(stats: StoryStats): string {
  const parts = [`${stats.shown} on the desk this week`, `${stats.fetched} fetched`];
  if (stats.duplicates) parts.push(`${stats.duplicates} duplicate${stats.duplicates === 1 ? "" : "s"} merged`);
  if (stats.older) parts.push(`${stats.older} older than 7 days`);
  if (stats.filtered) parts.push(`${stats.filtered} hidden by your filters`);
  return parts.join(" · ");
}
