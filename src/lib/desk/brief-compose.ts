/**
 * 1.2.11 fix 1: the brief is assembled in code, not trusted to the model's markdown.
 *
 * Small local models echoed the section instruction (", then ## Worth watching, then ## What connects them."), wrote only
 * the first section, opened every item with "The article mentions..." and invented links between unrelated stories
 * (earthquakes "connected to" cybersecurity). The prompt now asks for one tagged line per numbered story:
 *
 *   NOW 1: one factual sentence
 *   WATCH 3: one factual sentence
 *   LINK 1,4: the driver both stories name
 *
 * composeBrief() turns those lines into the three `##` sections. Every story appears once, with its link taken from the
 * story list (the model never supplies URLs). A LINK is kept only when both stories exist and share a topic match or a
 * place; otherwise it is dropped. Missing sections are filled from the ranked clusters, so all three always render.
 * If the model wrote markdown instead (an older custom instruction), its sections are kept and the missing ones filled.
 * Pure and deterministic; brief-compose.test.ts drives it with synthetic model output.
 */
import { BRIEF_SECTIONS, cleanBrief } from "./brief-clean.ts";

export interface ComposeStory {
  title: string;
  url: string;
  sourceName: string;
  summary: string;
  /** Topic names the story matched (RankedStory.hits). */
  hits: string[];
}

export interface ComposeCluster {
  significance: number;
  outlets: string[];
  lead: ComposeStory;
}

export const BRIEF_LINE_FORMAT = [
  "Reply with tagged lines only, one line per numbered story above, and nothing else:",
  "NOW <number>: one short factual sentence on what happened, for time-sensitive stories or stories listed by several outlets.",
  "WATCH <number>: one short factual sentence, for slower stories.",
  "LINK <number>,<number>: the driver, place or actor both stories name. Write a LINK line only when both stories state it. If none, write no LINK line.",
  "Use each story number once. Do not write headings, links or URLs. Do not start a sentence with 'The article'.",
].join("\n");

const TAG_RE = /^\s*(?:[-*\u2022]\s*)?(?:\*\*|__)?\s*(NOW|WATCH|LINK)\b\s*(?:\*\*|__)?\s*#?\s*([0-9][0-9\s,&+/]*(?:and\s+[0-9]+)?)\s*(?:\*\*|__)?\s*[:.)\-\u2013\u2014]\s*(.+)$/i;

const FILLER: RegExp[] = [
  /^(?:the|this)\s+(?:full\s+)?(?:article|story|report|piece|excerpt)\s+(?:mentions|says|states|reports|notes|discusses|describes|explains|highlights|indicates|suggests)\s+(?:that\s+)?/i,
  /^according\s+to\s+(?:the|this)\s+(?:article|story|report|excerpt),?\s*/i,
  /^(?:in\s+)?(?:the|this)\s+(?:article|story)\s*,\s*/i,
  /^story\s+\d+\s*[:,-]\s*/i,
];

function tidy(sentence: string, max = 220): string {
  let out = sentence.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+/g, "").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i++) for (const re of FILLER) out = out.replace(re, "");
  out = out.trim();
  if (out.length > max) {
    const cut = out.slice(0, max);
    const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "));
    out = stop > 60 ? cut.slice(0, stop + 1) : `${cut.slice(0, cut.lastIndexOf(" ")).trim()}…`;
  }
  if (out) out = out[0]!.toUpperCase() + out.slice(1);
  if (out && !/[.!?…]$/.test(out)) out += ".";
  return out;
}

function firstSentence(text: string): string {
  const flat = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const m = /^(.{20,220}?[.!?])(\s|$)/.exec(flat);
  return m ? m[1]! : flat.slice(0, 200);
}

function numbers(raw: string, count: number): number[] {
  return [...new Set((raw.match(/\d+/g) ?? []).map(Number))].filter((n) => n >= 1 && n <= count);
}

function linkFor(story: ComposeStory): string {
  const label = (story.sourceName || "Source").replace(/[[\]]/g, "");
  return story.url ? ` [${label}](${story.url})` : "";
}

function itemLine(cluster: ComposeCluster, sentence: string): string {
  const text = tidy(sentence) || tidy(cluster.lead.title);
  return `- ${text}${linkFor(cluster.lead)}`;
}

const PLACE_WORDS = /\b([A-Z][a-z]{3,}(?:\s[A-Z][a-z]+)?)\b/g;
function places(story: ComposeStory): Set<string> {
  const out = new Set<string>();
  const stop = new Set(["This", "That", "With", "From", "After", "Before", "Over", "Into", "About", "Synthetic", "Story", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
  for (const m of story.title.matchAll(PLACE_WORDS)) if (!stop.has(m[1]!)) out.add(m[1]!.toLowerCase());
  return out;
}

/** Two stories may be linked only when they share a topic match or a named place/actor in their titles. */
export function shareDriver(a: ComposeStory, b: ComposeStory): string | null {
  const topic = a.hits.find((hit) => b.hits.some((other) => other.toLowerCase() === hit.toLowerCase()));
  if (topic) return topic;
  const pa = places(a);
  for (const p of places(b)) if (pa.has(p)) return p.replace(/\b\w/g, (c) => c.toUpperCase());
  return null;
}

function hasAllSections(md: string): boolean {
  return BRIEF_SECTIONS.every((name) => new RegExp(`^##\\s+${name}\\s*$`, "im").test(md));
}

/** Compose the three-section markdown brief from tagged model lines (or repair a markdown reply). */
export function composeBrief(modelText: string, clusters: ComposeCluster[]): string {
  const count = clusters.length;
  const now: string[] = [];
  const watch: string[] = [];
  const links: string[] = [];
  const used = new Set<number>();
  const linked = new Set<string>();
  let tagged = 0;
  for (const raw of (modelText || "").replace(/\r\n?/g, "\n").split("\n")) {
    const m = TAG_RE.exec(raw);
    if (!m) continue;
    tagged += 1;
    const kind = m[1]!.toUpperCase();
    const nums = numbers(m[2]!, count);
    const body = m[3]!.trim();
    if (kind === "LINK") {
      if (nums.length < 2) continue;
      const [a, b] = [clusters[nums[0]! - 1]!, clusters[nums[1]! - 1]!];
      const key = [nums[0], nums[1]].sort().join(",");
      const driver = shareDriver(a.lead, b.lead);
      if (!driver || linked.has(key)) continue;
      linked.add(key);
      links.push(`- ${tidy(body) || `Both stories involve ${driver}.`}${linkFor(a.lead)}${linkFor(b.lead)}`);
      continue;
    }
    const n = nums[0];
    if (!n || used.has(n)) continue;
    used.add(n);
    (kind === "NOW" ? now : watch).push(itemLine(clusters[n - 1]!, body));
  }

  if (tagged === 0 && modelText.trim()) {
    // A markdown reply (custom instruction): keep it when it has all three sections, else fall through to fill.
    const md = cleanBrief(modelText);
    if (hasAllSections(md)) return md;
    if (md.trim() && count === 0) return md;
  }

  // Every story appears once: unassigned stories go to Needs attention (multi-outlet, top three) or Worth watching.
  clusters.forEach((cluster, index) => {
    if (used.has(index + 1)) return;
    const line = itemLine(cluster, firstSentence(cluster.lead.summary) || cluster.lead.title);
    if (tagged === 0 && (index < 3 || cluster.outlets.length > 1)) now.push(line);
    else watch.push(line);
  });
  if (!now.length && watch.length) now.push(watch.shift()!);

  if (!links.length) {
    for (let i = 0; i < count && links.length < 3; i++) {
      for (let j = i + 1; j < count && links.length < 3; j++) {
        const driver = shareDriver(clusters[i]!.lead, clusters[j]!.lead);
        if (driver) links.push(`- Both stories involve ${driver}.${linkFor(clusters[i]!.lead)}${linkFor(clusters[j]!.lead)}`);
      }
    }
  }
  const sections = [
    "## Needs attention now",
    "",
    ...(now.length ? now : ["- No stories are loaded."]),
    "",
    "## Worth watching",
    "",
    ...(watch.length ? watch : ["- Nothing slower stands out today."]),
    "",
    "## What connects them",
    "",
    ...(links.length ? links : ["- No shared driver between today's stories."]),
  ];
  return sections.join("\n");
}
