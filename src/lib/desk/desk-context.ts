import type { BrainNote } from "@/lib/brain/types";
import type {
  CalEvent,
  Idea,
  MapArticle,
  MapPin,
  NewsClipping,
  NewsVote,
  Prefs,
  PriceAlert,
  Quote,
  SavedLink,
  Story,
  Task,
  TimelineEntry,
} from "@/lib/desk/types";
import { isTaskDone } from "@/lib/desk/time";

export function deskSnapshot(input: {
  prefs: Prefs;
  brief: string;
  tasks: Task[];
  events: CalEvent[];
  ideas: Idea[];
  alerts: PriceAlert[];
  watchlist: string[];
  stories: (Story & { sourceName?: string; hits?: string[] })[];
  quotes: Quote[];
  mapPins: MapPin[];
  mapArticles: MapArticle[];
  timeline: TimelineEntry[];
  savedLinks: SavedLink[];
  clippings: NewsClipping[];
  quoteNotes: NewsClipping[];
  votes: NewsVote[];
  notes: BrainNote[];
  xHandle: string;
}): string {
  const topics = [...input.prefs.topics].sort((a, b) => b.weight - a.weight);
  const open = input.tasks.filter((task) => !isTaskDone(task));
  const sources = input.prefs.sources.filter((source) => source.enabled);
  const notes = [...input.notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 12);
  const sections = [
    "This is the current NuzeHub. Pages: Brief, Chat, News, Map, Day, Markets, Ideas, Brain, History, Settings. Use only what is written here and any live search results. Do not invent the rest.",
    block(
      "Settings",
      [
        `Tone: ${input.prefs.tone}. Other answers use the ${input.prefs.summaryLength} length. The written brief is not held to a word count.`,
        input.xHandle ? `Linked X account: @${input.xHandle}` : "",
        topics.length ? `Topics by weight: ${topics.map((topic) => `${topic.name} (${topic.weight})`).join(", ")}` : "Topics: none",
        input.prefs.concerns.length ? `Do not dwell on: ${input.prefs.concerns.join(", ")}` : "",
        input.prefs.focalNote.trim() ? `Focus note: ${clip(input.prefs.focalNote, 500)}` : "",
        input.prefs.holdingsNote.trim() ? `Holdings note: ${clip(input.prefs.holdingsNote, 500)}` : "",
        sources.length ? `Enabled feeds: ${sources.map((source) => source.name).join(", ")}` : "Enabled feeds: none",
      ].filter(Boolean),
    ),
    block("Brief", [input.brief.trim() ? clip(input.brief, 6000) : "No brief has been written yet."]),
    block(
      "News",
      input.stories.slice(0, 12).map((story) => {
        const topicsHit = story.hits?.length ? ` Topics: ${story.hits.join(", ")}.` : "";
        return `- ${story.title} (${story.sourceName || "source"}).${topicsHit} ${clip(story.summary, 220)} ${story.url}`;
      }),
    ),
    block(
      "Markets",
      [
        input.watchlist.length ? `Watchlist: ${input.watchlist.join(", ")}` : "",
        ...input.quotes
          .filter((quote) => !quote.error)
          .slice(0, 12)
          .map((quote) => `- ${quote.symbol}${quote.name ? ` ${quote.name}` : ""} ${quote.price} ${quote.changePct >= 0 ? "+" : ""}${quote.changePct.toFixed(2)}%`),
        ...input.alerts.slice(0, 12).map((alert) => `- Alert ${alert.symbol} ${alert.direction} ${alert.price}`),
      ].filter(Boolean),
    ),
    block(
      "Day",
      [
        ...input.events.slice(0, 12).map((event) => `- ${event.start}${event.allDay ? " all day" : ""} ${event.title}`),
        ...open.slice(0, 24).map((task) => `- ${task.title}${task.due ? ` due ${task.due}` : ""}${task.priority && task.priority !== "none" ? ` ${task.priority}` : ""}`),
      ],
    ),
    block(
      "Ideas",
      input.ideas.slice(0, 8).map((idea) => `- ${idea.kind}: ${idea.title}. ${clip(idea.body, 240)}`),
    ),
    block(
      "Map",
      [
        ...input.mapPins.slice(0, 16).map((pin) => `- Pin ${pin.title} (${pin.lat.toFixed(2)}, ${pin.lon.toFixed(2)}). ${clip(pin.note, 200)}`),
        ...input.mapArticles.slice(0, 12).map((article) => `- ${article.title} (${article.source}, country ${article.countryId}) ${article.url}`),
      ],
    ),
    block(
      "Brain",
      notes.map((note) => `- [${note.title}] ${note.para}. ${clip(note.summary || note.body, 360)}${note.url ? ` ${note.url}` : ""}`),
    ),
    block(
      "History",
      [
        ...input.timeline.slice(0, 5).map((entry) => `- ${entry.at.slice(0, 10)} ${clip(entry.brief, 400)}`),
        ...input.votes.slice(0, 8).map((vote) => `- ${vote.vote === 1 ? "Kept" : "Skipped"} ${vote.title}. ${clip(vote.why, 160)} ${vote.url}`),
        ...input.savedLinks.slice(0, 12).map((link) => `- ${link.title}${link.author ? ` @${link.author}` : ""} ${link.url}`),
        ...input.clippings.slice(0, 6).map((item) => `- Clipping ${item.title}. ${clip(item.text, 200)} ${item.url}`),
        ...input.quoteNotes.slice(0, 6).map((item) => `- Quote note ${item.title}. ${clip(item.text, 200)}`),
      ],
    ),
  ];
  return sections.filter(Boolean).join("\n\n");
}

function block(title: string, rows: string[]): string {
  const body = rows.map((row) => row.trim()).filter(Boolean);
  return [`## ${title}`, ...(body.length ? body : ["- none"])].join("\n");
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max).trim()}…`;
}
