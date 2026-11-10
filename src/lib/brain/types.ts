export type ParaFolder = "inbox" | "projects" | "areas" | "resources" | "archives";

export type SourceKind = "text" | "url" | "image" | "voice" | "markdown" | "pdf" | "email" | "extension";

export type ComposeKind = "blog" | "email" | "meeting" | "spec";

export type RamGb = 8 | 16 | 24 | 32 | 48 | 64 | 128;

export type BrainNote = {
  id: string;
  title: string;
  body: string;
  para: ParaFolder;
  tags: string[];
  sourceKind: SourceKind;
  sourceTag: string;
  url: string;
  attachmentId: string | null;
  attachmentMime: string;
  createdAt: string;
  updatedAt: string;
  summary: string;
  takeaway: string;
  actions: string[];
  embeddedHash: string;
};

export type BrainPrefs = {
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  tagCount: number;
  includeLinks: boolean;
  includeArchives: boolean;
  autoTag: boolean;
  autoEmbed: boolean;
  embedModel: string;
  modelOverride: string;
  ramGb: RamGb;
  maxContextNotes: number;
};

export type BrainTurn = {
  role: "user" | "assistant";
  content: string;
  sources: string[];
};

export const FOLDERS: { id: ParaFolder; label: string; hint: string }[] = [
  { id: "inbox", label: "Inbox", hint: "Unsorted captures" },
  { id: "projects", label: "Projects", hint: "Efforts with an end" },
  { id: "areas", label: "Areas", hint: "Ongoing responsibilities" },
  { id: "resources", label: "Resources", hint: "Reference material" },
  { id: "archives", label: "Archives", hint: "Inactive notes" },
];

export const DEFAULT_BRAIN_PREFS: BrainPrefs = {
  systemPrompt:
    "You are the private second-brain model running on the user's computer. Use only the notes in the user message. Do not invent notes, dates, or sources. Cite a note by its title in brackets, like [Market notes]. If the notes do not contain the answer, say so.",
  temperature: 0.3,
  maxTokens: 700,
  tagCount: 4,
  includeLinks: true,
  includeArchives: false,
  autoTag: false,
  autoEmbed: true,
  embedModel: "nomic-embed-text",
  modelOverride: "",
  ramGb: 16,
  maxContextNotes: 5,
};
