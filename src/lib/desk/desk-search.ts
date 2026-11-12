/**
 * The top-bar search ("Search or jump to…"). Pure so it can be unit tested.
 * Every hit opens something inside NuzeHub: a page (`view`) or a deep link (`target`, see nav-intent.ts).
 * Hits never carry an external URL; articles and saved links open their item in NuzeHub (News, History),
 * where the item itself still offers the outside link.
 */
import type { NavTarget } from "./nav-intent.ts";
import type { Story, ViewId } from "./types.ts";

export type Hit = {
  id: string;
  kind: string;
  title: string;
  view?: ViewId;
  /** Deep link inside NuzeHub: open the page and land on (scroll to + flash) this item. */
  target?: NavTarget;
  action?: "theme" | "density" | "capture" | "add-task" | "focus";
};

export function searchDesk(
  query: string,
  stories: Pick<Story, "id" | "title" | "summary" | "url">[],
  tasks: { id: string; title: string; notes: string }[],
  events: { id: string; title: string }[],
  ideas: { id: string; title: string; body: string }[],
  watchlist: string[],
  notes: { id: string; title: string; body: string }[],
  links: { id: string; title: string; url: string; note: string; author: string }[],
  xHandle: string,
): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const symbolPrefix = watchlist.some((symbol) => symbol.toLowerCase().startsWith(q));
  if (q.length < 2 && !symbolPrefix) return [];
  const hits: (Hit & { score: number })[] = [];
  const consider = (hit: Hit, title: string, extra: string) => {
    const score = rankField(title, extra, q);
    if (score < 9) hits.push({ ...hit, score });
  };
  for (const story of stories)
    consider({ id: `story-${story.id}`, kind: "News", title: story.title, view: "news", target: { view: "news", storyId: story.id, url: story.url, title: story.title } }, story.title, story.summary);
  for (const task of tasks) consider({ id: `task-${task.id}`, kind: "Task", title: task.title, view: "day" }, task.title, task.notes);
  for (const event of events) consider({ id: `event-${event.id}`, kind: "Day", title: event.title, view: "day" }, event.title, "");
  for (const idea of ideas) consider({ id: `idea-${idea.id}`, kind: "Idea", title: idea.title, view: "ideas", target: { view: "ideas", ideaId: idea.id } }, idea.title, idea.body);
  for (const symbol of watchlist) consider({ id: `symbol-${symbol}`, kind: "Market", title: symbol, view: "markets", target: { view: "markets", symbol } }, symbol, "");
  for (const note of notes) consider({ id: `note-${note.id}`, kind: "Note", title: note.title, view: "brain" }, note.title, note.body);
  for (const link of links)
    consider({ id: `link-${link.id}`, kind: "Link", title: link.title, view: "history", target: { view: "history", linkId: link.id } }, link.title, `${link.note} ${link.author} ${link.url}`);
  if (xHandle) consider({ id: "x-account", kind: "X", title: `@${xHandle}`, view: "settings" }, `@${xHandle}`, "x account");
  hits.sort((a, b) => a.score - b.score);
  return hits.slice(0, 8).map(({ score: _score, ...hit }) => hit);
}

function rankField(title: string, extra: string, query: string): number {
  const name = title.toLowerCase();
  const body = extra.toLowerCase();
  if (name.startsWith(query)) return 0;
  if (name.includes(query)) return 1;
  if (body.includes(query)) return 2;
  return 9;
}
