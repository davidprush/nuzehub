import type { Automation, AutomationAction, Prefs, Story } from "@/lib/desk/types";
import { uid } from "./time.ts";

const KINDS = new Set<AutomationAction["kind"]>(["breaking-news", "refresh-news", "write-brief", "save-history", "price-move", "reminder", "hazard-quake", "hazard-volcano", "hazard-storm", "auto-archive"]);

function minutesOf(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function inWindow(rule: Automation, now: Date): boolean {
  const start = minutesOf(rule.windowStart);
  const end = minutesOf(rule.windowEnd);
  if (start === null && end === null) return true;
  const current = now.getHours() * 60 + now.getMinutes();
  if (start !== null && end !== null && end < start) return current >= start || current <= end;
  if (start !== null && current < start) return false;
  if (end !== null && current > end) return false;
  return true;
}

export function automationIsDue(rule: Automation, now = new Date()): boolean {
  if (!rule.enabled || rule.actions.length === 0) return false;
  if (rule.mode === "once") {
    if (!rule.onceAt) return false;
    const at = new Date(rule.onceAt).getTime();
    if (Number.isNaN(at) || now.getTime() < at) return false;
    return !rule.lastRunAt || new Date(rule.lastRunAt).getTime() < at;
  }
  if (!inWindow(rule, now)) return false;
  if (rule.mode === "interval") {
    const every = Math.max(1, rule.everyMinutes) * 60_000;
    if (!rule.lastRunAt) return true;
    return now.getTime() - new Date(rule.lastRunAt).getTime() >= every;
  }
  const clock = minutesOf(rule.time);
  if (clock === null) return false;
  if (rule.days.length > 0 && !rule.days.includes(now.getDay())) return false;
  const stamp = new Date(now);
  stamp.setHours(Math.floor(clock / 60), clock % 60, 0, 0);
  if (now < stamp) return false;
  return !rule.lastRunAt || new Date(rule.lastRunAt).getTime() < stamp.getTime();
}

export function breakingMatches(story: Story, action: AutomationAction, prefs: Prefs, now = Date.now()): boolean {
  if (action.withinHours > 0 && story.publishedAt) {
    const published = new Date(story.publishedAt).getTime();
    if (!Number.isNaN(published) && now - published > action.withinHours * 3_600_000) return false;
  }
  if (action.sourceIds.length > 0) {
    const urls = new Set(prefs.sources.filter((source) => action.sourceIds.includes(source.id)).map((source) => source.url));
    if (!urls.has(story.feedUrl)) return false;
  }
  const keywords = action.keywords
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 1);
  const topics = prefs.topics.filter((topic) => action.topicIds.includes(topic.id)).map((topic) => topic.name.toLowerCase());
  if (keywords.length === 0 && topics.length === 0) return true;
  const blob = `${story.title} ${story.summary}`.toLowerCase();
  return keywords.some((word) => blob.includes(word)) || topics.some((topic) => blob.includes(topic));
}

function cleanAction(raw: unknown): AutomationAction | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Partial<AutomationAction>;
  if (!item.kind || !KINDS.has(item.kind)) return null;
  return {
    id: typeof item.id === "string" && item.id ? item.id : uid(),
    kind: item.kind,
    keywords: typeof item.keywords === "string" ? item.keywords.slice(0, 400) : "",
    topicIds: Array.isArray(item.topicIds) ? item.topicIds.filter((id) => typeof id === "string").slice(0, 40) : [],
    sourceIds: Array.isArray(item.sourceIds) ? item.sourceIds.filter((id) => typeof id === "string").slice(0, 40) : [],
    withinHours: typeof item.withinHours === "number" && item.withinHours >= 0 ? Math.min(168, item.withinHours) : 6,
    thresholdPct: typeof item.thresholdPct === "number" && item.thresholdPct > 0 ? Math.min(100, item.thresholdPct) : 2,
    message: typeof item.message === "string" ? item.message.slice(0, 500) : "",
    ...(item.kind.startsWith("hazard-")
      ? {
          minMagnitude: typeof item.minMagnitude === "number" && item.minMagnitude >= 0 ? Math.min(300, item.minMagnitude) : item.kind === "hazard-quake" ? 6 : item.kind === "hazard-volcano" ? 2 : 0,
          region: typeof item.region === "string" ? item.region.slice(0, 200) : "",
        }
      : {}),
    ...(item.kind === "auto-archive" ? cleanAutoArchive(item) : {}),
  };
}

const PARA = new Set(["inbox", "projects", "areas", "resources", "archives"]);
const num = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

export const AUTO_ARCHIVE_DEFAULTS = { minScore: 12, para: "resources", analyzeMissing: false, maxAnalyses: 3, maxSaves: 10 } as const;

/** Auto-save fields, bounded: at most 25 pages and 10 model calls per run. */
export function cleanAutoArchive(item: Partial<AutomationAction>): Pick<AutomationAction, "minScore" | "para" | "analyzeMissing" | "maxAnalyses" | "maxSaves"> {
  return {
    minScore: num(item.minScore, AUTO_ARCHIVE_DEFAULTS.minScore, 0, 200),
    para: typeof item.para === "string" && PARA.has(item.para) ? item.para : AUTO_ARCHIVE_DEFAULTS.para,
    analyzeMissing: item.analyzeMissing === true,
    maxAnalyses: Math.round(num(item.maxAnalyses, AUTO_ARCHIVE_DEFAULTS.maxAnalyses, 0, 10)),
    maxSaves: Math.round(num(item.maxSaves, AUTO_ARCHIVE_DEFAULTS.maxSaves, 1, 25)),
  };
}

export function readAutomations(raw: unknown): Automation[] {
  if (!Array.isArray(raw)) return [];
  const items: Automation[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const item = row as Partial<Automation>;
    const actions = Array.isArray(item.actions) ? item.actions.map(cleanAction).filter((action): action is AutomationAction => Boolean(action)) : [];
    if (!actions.length) continue;
    const mode = item.mode === "clock" || item.mode === "once" ? item.mode : "interval";
    items.push({
      id: typeof item.id === "string" && item.id ? item.id : uid(),
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 80) : "Automation",
      enabled: item.enabled !== false,
      mode,
      everyMinutes: typeof item.everyMinutes === "number" ? Math.min(10080, Math.max(1, Math.round(item.everyMinutes))) : 15,
      time: typeof item.time === "string" && minutesOf(item.time) !== null ? item.time : "07:30",
      days: Array.isArray(item.days) ? [...new Set(item.days.filter((day) => typeof day === "number" && day >= 0 && day <= 6))] : [],
      onceAt: typeof item.onceAt === "string" ? item.onceAt.slice(0, 40) : "",
      windowStart: typeof item.windowStart === "string" ? item.windowStart.slice(0, 5) : "",
      windowEnd: typeof item.windowEnd === "string" ? item.windowEnd.slice(0, 5) : "",
      notify: item.notify !== false,
      actions,
      lastRunAt: typeof item.lastRunAt === "string" ? item.lastRunAt : null,
      lastNote: typeof item.lastNote === "string" ? item.lastNote.slice(0, 500) : "",
      seenUrls: Array.isArray(item.seenUrls) ? item.seenUrls.filter((url) => typeof url === "string").slice(0, 600) : [],
    });
    if (items.length >= 40) break;
  }
  return items;
}
