import { preferenceGuidance } from "@/lib/desk/preferences";
import { useDesk } from "@/lib/desk/store";
import type { AiTaskId, AiTaskSetting, Prefs, StoredAi, SummaryLength, Tone } from "@/lib/desk/types";

export const AI_TASKS: AiTaskId[] = [
  "brief",
  "briefChat",
  "news",
  "newsNote",
  "dayOrder",
  "daySteps",
  "ideasDraft",
  "ideasVary",
  "ideasSupport",
  "markets",
  "marketsNews",
  "brainTags",
  "brainDistill",
  "brainCompose",
  "brainAsk",
];

export type { AiTaskId, AiTaskSetting, StoredAi };

export const AI_LABEL: Record<AiTaskId, string> = {
  brief: "Write the brief",
  briefChat: "Chat",
  news: "Why this story matters",
  newsNote: "Analyze an article",
  dayOrder: "Reorder the day",
  daySteps: "Break a goal into steps",
  ideasDraft: "Draft an idea",
  ideasVary: "Vary an idea",
  ideasSupport: "Supporting points",
  markets: "Explain a market move",
  marketsNews: "News and these prices",
  brainTags: "Suggest tags",
  brainDistill: "Distill a note",
  brainCompose: "Compose a draft",
  brainAsk: "Ask your notes",
};

export const STALE_BRIEF_CHAT = [
  "Answer only from the desk context and the written brief in the user message. If it is not there, say so.",
  "Answer from the desk context, the written brief, and any live search results in the user message. If a current fact is missing, reply with only a ```search fence containing one query per line. Otherwise answer in markdown and keep a markdown link for every story or search result you rely on. If it is not in the context or the results, say so.",
  "Answer about the whole desk: Brief, Chat, News, Map, Day, Markets, Ideas, Brain, History, and Settings. The user message includes a snapshot of those pages. Use it, plus any live search results. Prefer the page the question is about. If a current fact is missing, reply with only a ```search fence containing one query per line. Otherwise answer in markdown and keep a markdown link for every story, note, or search result you rely on. If it is not in the snapshot or the results, say so. Do not invent prices, filings, quotes, or sources.",
];

export function withoutStaleChatInstruction(prefs: Prefs): Prefs | null {
  const instruction = prefs.ai?.tasks?.briefChat?.instruction;
  if (!instruction || !STALE_BRIEF_CHAT.includes(instruction)) return null;
  const tasks = { ...(prefs.ai?.tasks ?? {}) };
  const chat = { ...(tasks.briefChat ?? {}) };
  delete chat.instruction;
  tasks.briefChat = chat;
  return { ...prefs, ai: { ...prefs.ai, tasks } };
}

const DEFAULT_INSTRUCTION: Record<AiTaskId, string> = {
  brief:
    "Write an analytical desk brief in markdown. Do not recap the stories as a top-ten list, and do not give each headline its own paragraph. The user message groups developments by significance. That order already weighs the topic weights above, how many outlets listed the same story, and rank. Follow it. A story carried by several outlets is one listing. A high rank from a single outlet does not outrank a repeated listing that matches a heavier topic. When a full article is included, base what happened and why it matters on that article, and keep its link. If the item says the full article was not available, say so and do not invent the rest. Use these sections: ## Needs attention now — time-sensitive developments and listings already showing up across outlets, including what they share. ## Worth watching — slower developments that still match a heavier topic or keep appearing; name the longer driver, not a headline recap. ## What connects them — the correlations and mutual drivers, then which market quotes fit. If a quote has no loaded story behind it, say so. Keep a markdown link for every story or search result you use. Do not invent prices, filings, quotes, or sources. If a fact is not in the desk context or the search results, say it was not in front of you. If you still need one missing current fact, reply with only a ```search fence containing one query per line and nothing else. Otherwise write the brief now.",
  briefChat:
    "Answer the user's latest question in the conversation. Do not write a desk brief, do not recap every page, and do not organize the reply by topic weight unless they asked for that. Use earlier turns, and use the desk snapshot or live search only when they help answer what was just asked. Reply in plain markdown. Keep a markdown link when you rely on a story, note, or search result. If one current fact is missing, reply with only a ```search fence containing one query per line. If it is not in the conversation, the snapshot, or the results, say so. Do not invent prices, filings, quotes, or sources.",
  news: "Explain why this story might matter. When the user message includes the full article, use that article. Otherwise use only the excerpt, and if it is too thin, say so. If the message says the article could not be read, say that. Give two or three takeaways. Do not invent quotes or sources.",
  newsNote:
    "Write a short analysis to attach to this article in the user's notes. Use only the text in the user message. Lead with what happened, then why it might matter. If the text is only a headline and summary, say the article body was not included. Do not invent quotes or sources.",
  dayOrder: "Reorder these tasks for today. Return only a numbered list using the exact titles.",
  daySteps: "Break this goal into at most six concrete tasks for this week. Number them.",
  ideasDraft:
    "Propose one piece from the context. First line: Title: ... Then a short angle and a five-point outline, or a hook and talking points for a vlog. Do not invent facts beyond the headlines.",
  ideasVary: "Give a different angle on this idea. Keep the same format, with a new first line starting Title:.",
  ideasSupport:
    "List supporting points that still need to be verified. Use only the idea and the headlines in the user message. Do not pretend you looked anything up.",
  markets:
    "Explain this move in plain language. You only know the numbers in the user message, not today's headlines, so do not invent a cause.",
  marketsNews:
    "Compare the loaded headlines with the price changes. For each symbol, say which stories could have affected it and why, or say no loaded story explains the move. Use only the headlines and numbers given. Do not invent articles, filings, or causes.",
  brainTags: 'Reply with JSON only: {"tags":["..."]}. Give the requested number of short tags. No prose.',
  brainDistill:
    'Reply with JSON only: {"summary":"1 to 3 sentences","takeaway":"one line","actions":["..."]}. Use only the note.',
  brainCompose: "Write the requested draft from the notes in the user message. Do not add facts that are not in those notes.",
  brainAsk: "Answer the question using only the notes in the user message. Cite a note by its title in brackets. If the notes do not contain the answer, say so.",
};

const DEFAULT_TOKENS: Record<AiTaskId, number> = {
  brief: 16384,
  briefChat: 8192,
  news: 280,
  newsNote: 500,
  dayOrder: 280,
  daySteps: 280,
  ideasDraft: 500,
  ideasVary: 500,
  ideasSupport: 400,
  markets: 280,
  marketsNews: 700,
  brainTags: 200,
  brainDistill: 400,
  brainCompose: 700,
  brainAsk: 700,
};

function baseSetting(id: AiTaskId): AiTaskSetting {
  return {
    instruction: DEFAULT_INSTRUCTION[id],
    temperature: null,
    maxTokens: null,
    includeTopics: true,
    includeConcerns: true,
    includeFocus: true,
    includeHoldings: id === "markets" || id === "marketsNews" || id === "brief" || id === "briefChat",
  };
}

export function defaultTaskSetting(id: AiTaskId): AiTaskSetting {
  return baseSetting(id);
}

export function aiSettings(prefs: Prefs): { customSystem: string; temperature: number; maxTokens: number; tasks: Record<AiTaskId, AiTaskSetting> } {
  const saved = prefs.ai;
  const tasks = {} as Record<AiTaskId, AiTaskSetting>;
  for (const id of AI_TASKS) {
    tasks[id] = { ...baseSetting(id), ...(saved?.tasks?.[id] ?? {}) };
  }
  return {
    customSystem: saved?.customSystem ?? "",
    temperature: typeof saved?.temperature === "number" ? saved.temperature : 0.3,
    maxTokens: typeof saved?.maxTokens === "number" ? saved.maxTokens : 700,
    tasks,
  };
}

const TONE: Record<Tone, string> = {
  plain: "Use plain, concrete language. No hype and no pep talk.",
  direct: "Be direct. Lead with the point. Skip throat-clearing.",
  warm: "Be calm and human, and still concrete.",
};

const LENGTH: Record<SummaryLength, string> = {
  brief: "For short answers other than the written brief, stay under 90 words.",
  standard: "For short answers other than the written brief, stay under 160 words.",
  deep: "For short answers other than the written brief, you may use up to 280 words. Still no filler.",
};

const OPEN_TASKS = new Set<AiTaskId>(["brief", "briefChat"]);

export function voicePrompt(prefs: Prefs, task?: AiTaskId): string {
  const custom = aiSettings(prefs).customSystem.trim();
  if (custom) return custom;
  const lines = [
    "You are the desk model for the user's NuzeHub news and markets desk.",
    "Use the desk context and any live search results in the user message. Do not invent prices, dates, quotes, or sources.",
    "If the context is too thin for a claim, say so.",
    "When writing, use markdown. Do not emit raw HTML.",
    TONE[prefs.tone],
  ];
  if (!task || !OPEN_TASKS.has(task)) lines.push(LENGTH[prefs.summaryLength]);
  return lines.join("\n");
}

export function systemFor(prefs: Prefs, task: AiTaskId, extra?: string): string {
  const ai = aiSettings(prefs);
  const spec = ai.tasks[task];
  const lines = [voicePrompt(prefs, task)];
  if (spec.includeTopics && prefs.topics.length) {
    const topics = [...prefs.topics].sort((a, b) => b.weight - a.weight);
    lines.push(`Focal topics, highest weight first: ${topics.map((item) => `${item.name} (weight ${item.weight})`).join(", ")}.`);
  }
  if (spec.includeFocus && prefs.focalNote.trim()) lines.push(`Focus note: ${prefs.focalNote.trim()}`);
  if (spec.includeConcerns && prefs.concerns.length) lines.push(`Do not dwell on: ${prefs.concerns.join(", ")}.`);
  if (spec.includeHoldings && prefs.holdingsNote.trim()) lines.push(`Holdings note: ${prefs.holdingsNote.trim()}`);
  if (OPEN_TASKS.has(task)) {
    const learned = preferenceGuidance(useDesk.getState().preferences);
    if (learned) lines.push(learned);
  }
  if (spec.instruction.trim()) lines.push(spec.instruction.trim());
  if (extra?.trim()) lines.push(extra.trim());
  return lines.join("\n");
}

export function samplingFor(prefs: Prefs, task: AiTaskId): { temperature: number; maxTokens: number } {
  const ai = aiSettings(prefs);
  const spec = ai.tasks[task];
  const open = OPEN_TASKS.has(task);
  const maxTokens = spec.maxTokens ?? (open ? DEFAULT_TOKENS[task] : Math.min(ai.maxTokens, DEFAULT_TOKENS[task]));
  return {
    temperature: spec.temperature ?? ai.temperature,
    maxTokens,
  };
}

export async function askTask(
  prefs: Prefs,
  task: AiTaskId,
  user: string,
  opts?: {
    extraSystem?: string;
    model?: string;
    onDelta?: (text: string) => void;
    turns?: { role: "user" | "assistant"; content: string }[];
  },
) {
  const sampling = samplingFor(prefs, task);
  const account = useDesk.getState().xAccount;
  const identity = account?.handle
    ? `The reader's linked X account is @${account.handle}${account.name?.trim() ? ` (${account.name.trim()})` : ""}. Do not invent posts from that account.`
    : "";
  const request = {
    model: opts?.model?.trim() || prefs.llmModel,
    system: [systemFor(prefs, task, opts?.extraSystem), identity].filter(Boolean).join("\n"),
    user,
    turns: opts?.turns,
    timeoutMs: Math.max(prefs.llmTimeoutSec || 600, 180) * 1000,
    maxTokens: sampling.maxTokens,
    temperature: sampling.temperature,
  };
  const { askWithChain } = await import("@/lib/desk/ai-route");
  return askWithChain(prefs, request, { modelOverride: opts?.model, onDelta: opts?.onDelta });
}
