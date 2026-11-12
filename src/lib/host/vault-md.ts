// Second Brain vault format: one Markdown file per note with YAML-style front matter.
// Pure functions only (no fs) so they run under `node --test` and in the browser bundle.
// The format matches second-brain/brainlib (lists as JSON arrays, strings plain or JSON-quoted).
import type { BrainNote, ParaFolder } from "@/lib/brain/types";
import type { Idea } from "@/lib/desk/types";

export const PARA_DIRS: Record<ParaFolder, string> = {
  inbox: "00 Inbox",
  projects: "10 Projects",
  areas: "20 Areas",
  resources: "30 Resources",
  archives: "40 Archives",
};
const ORDER = ["id", "title", "aliases", "created", "updated", "para", "tags", "privacy", "source", "source_kind", "source_tag", "url", "summary", "takeaway", "actions", "attachment", "attachment_id", "attachment_mime"];
const FORCED_LOCAL = ["20 Areas/Finance/", "20 Areas/Health/", "20 Areas/Family/"];
// NuzeHub's own source kinds (BrainNote["sourceKind"]) are kept as they are; brainlib's kinds map onto them.
const SOURCE_KINDS = new Set(["text", "url", "image", "voice", "markdown", "pdf", "email", "extension"]);
const BRAINLIB_KINDS: Record<string, string> = { typed: "text", pasted: "text", chat: "text", import: "text", file: "markdown" };

export type Meta = Record<string, unknown>;
/** "all" shows local and cloud-ok notes; "cloud-ok" only notes marked cloud-ok. Secret notes are never shown. */
export type VaultMode = "all" | "cloud-ok";

function parseValue(raw: string): unknown {
  const v = raw.trim();
  if (v.startsWith("[") || v.startsWith('"')) {
    try {
      return JSON.parse(v);
    } catch {
      if (v.startsWith("[") && v.endsWith("]")) return v.slice(1, -1).split(",").map((s) => s.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
    }
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length > 1) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

export function splitFront(text: string): { meta: Meta; body: string } {
  const src = text.replace(/\r\n/g, "\n");
  if (!src.startsWith("---\n")) return { meta: {}, body: src };
  const end = src.indexOf("\n---", 4);
  if (end < 0) return { meta: {}, body: src };
  const meta: Meta = {};
  let lastKey = "";
  for (const line of src.slice(4, end).split("\n")) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && lastKey) {
      const cur = meta[lastKey];
      const list = Array.isArray(cur) ? cur : [];
      list.push(String(parseValue(item[1]!)));
      meta[lastKey] = list;
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*):\s?(.*)$/.exec(line);
    if (!kv) continue;
    lastKey = kv[1]!;
    meta[lastKey] = kv[2]!.trim() === "" ? "" : parseValue(kv[2]!);
  }
  const after = src.slice(end + 4).replace(/^[^\n]*\n/, "");
  return { meta, body: after.replace(/^\n/, "") };
}

function dumpValue(v: unknown): string {
  if (Array.isArray(v)) return JSON.stringify(v.map(String));
  const s = v == null ? "" : String(v);
  return s === "" || /^[\w ./@+()&,'-]+$/u.test(s) && !/^[-\s]|\s$|^(true|false|null|yes|no)$/i.test(s) && !s.includes(": ") ? s : JSON.stringify(s);
}

export function dumpFront(meta: Meta): string {
  const keys = [...ORDER.filter((k) => k in meta), ...Object.keys(meta).filter((k) => !ORDER.includes(k)).sort()];
  return ["---", ...keys.map((k) => `${k}: ${dumpValue(meta[k])}`), "---", ""].join("\n");
}

export function privacyOf(meta: Meta, rel: string): "local" | "cloud-ok" | "secret" {
  const p = String(meta.privacy ?? "local");
  const level = p === "cloud-ok" || p === "secret" ? p : "local";
  if (level === "cloud-ok" && FORCED_LOCAL.some((dir) => rel.startsWith(dir))) return "local";
  return level;
}

export function visibleIn(mode: VaultMode, meta: Meta, rel: string): boolean {
  const p = privacyOf(meta, rel);
  return p !== "secret" && (mode === "all" || p === "cloud-ok");
}

export function paraFromRel(rel: string): ParaFolder {
  const top = rel.split("/")[0];
  const hit = (Object.keys(PARA_DIRS) as ParaFolder[]).find((k) => PARA_DIRS[k] === top);
  return hit ?? "inbox";
}

const str = (v: unknown) => (v == null ? "" : Array.isArray(v) ? v.join(", ") : String(v));
const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);

export function noteFromMarkdown(text: string, rel: string, fallbackId: string, mtimeIso = ""): BrainNote {
  const { meta, body } = splitFront(text);
  const stem = rel.split("/").pop()!.replace(/\.md$/i, "");
  const kind = str(meta.source_kind);
  return {
    id: str(meta.id) || fallbackId,
    title: str(meta.title) || stem,
    body: body.replace(/\s+$/, ""),
    para: paraFromRel(rel),
    tags: list(meta.tags),
    sourceKind: (SOURCE_KINDS.has(kind) ? kind : (BRAINLIB_KINDS[kind] ?? "text")) as BrainNote["sourceKind"],
    sourceTag: str(meta.source_tag),
    url: str(meta.url),
    attachmentId: str(meta.attachment_id) || null,
    attachmentMime: str(meta.attachment_mime),
    createdAt: str(meta.created) || mtimeIso,
    updatedAt: str(meta.updated) || str(meta.created) || mtimeIso,
    summary: str(meta.summary),
    takeaway: str(meta.takeaway),
    actions: list(meta.actions),
    embeddedHash: "",
  };
}

/** Render a note, keeping every front matter key NuzeHub does not own (privacy, aliases, custom keys). */
export function markdownFromNote(note: BrainNote, existing?: string): string {
  const prev = existing ? splitFront(existing).meta : {};
  const meta: Meta = { ...prev };
  const set = (k: string, v: unknown) => {
    const empty = v == null || v === "" || (Array.isArray(v) && v.length === 0);
    if (empty && !(k in prev)) return;
    meta[k] = empty ? (Array.isArray(v) ? [] : "") : v;
  };
  meta.id = note.id;
  meta.title = note.title;
  set("created", note.createdAt);
  set("updated", note.updatedAt);
  meta.para = note.para;
  set("tags", note.tags);
  if (!("privacy" in prev)) meta.privacy = "local";
  if (!("source" in prev)) meta.source = "nuzehub";
  set("source_kind", note.sourceKind);
  set("source_tag", note.sourceTag);
  set("url", note.url);
  set("summary", note.summary);
  set("takeaway", note.takeaway);
  set("actions", note.actions);
  set("attachment_id", note.attachmentId ?? "");
  set("attachment_mime", note.attachmentMime);
  return `${dumpFront(meta)}\n${note.body.replace(/\s+$/, "")}\n`;
}

// eslint-disable-next-line no-control-regex -- file names must not contain control characters
const BAD = /[\\/:*?"<>|#^[\]\u0000-\u001f]/g;
export function fileNameFor(title: string, taken: Set<string>, dir: string): string {
  const base = (title.replace(BAD, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "") || "Untitled").slice(0, 120);
  let name = `${base}.md`;
  for (let i = 2; taken.has(`${dir}/${name}`.toLowerCase()); i += 1) name = `${base} (${i}).md`;
  taken.add(`${dir}/${name}`.toLowerCase());
  return name;
}

// NuzeHub Ideas (IDX: blog / vlog drafts) live in the vault too, as notes with `type: idea`.
// They have no PARA home of their own, so new ones go to the Inbox subfolder below; moving the file
// anywhere else in the vault (Obsidian) is fine, the `type: idea` key is what keeps it on the Ideas page.
export const IDEAS_DIR = `${PARA_DIRS.inbox}/NuzeHub Ideas`;

export function isIdeaMeta(meta: Meta): boolean {
  return String(meta.type ?? "") === "idea";
}

export function ideaFromMarkdown(text: string, rel: string, fallbackId: string, mtimeIso = ""): Idea {
  const { meta, body } = splitFront(text);
  const stem = rel.split("/").pop()!.replace(/\.md$/i, "");
  const rating = Number(str(meta.rating));
  const url = str(meta.url);
  const idea: Idea = {
    id: str(meta.id) || fallbackId,
    kind: str(meta.idea_kind) === "vlog" ? "vlog" : "blog",
    title: str(meta.title) || stem,
    body: body.replace(/\s+$/, ""),
    rating: rating === 1 || rating === -1 ? rating : 0,
    saved: str(meta.saved) === "true",
    createdAt: str(meta.created) || mtimeIso,
  };
  if (url) idea.sourceUrl = url;
  return idea;
}

/** Render an idea, keeping every front matter key NuzeHub does not own. */
export function markdownFromIdea(idea: Idea, existing?: string): string {
  const prev = existing ? splitFront(existing).meta : {};
  const meta: Meta = { ...prev };
  meta.id = idea.id;
  meta.title = idea.title;
  if (idea.createdAt || "created" in prev) meta.created = idea.createdAt || "";
  if (!("para" in prev)) meta.para = "inbox";
  if (!("tags" in prev)) meta.tags = ["idea", idea.kind];
  if (!("privacy" in prev)) meta.privacy = "local";
  if (!("source" in prev)) meta.source = "nuzehub";
  meta.type = "idea";
  meta.idea_kind = idea.kind;
  meta.rating = String(idea.rating);
  meta.saved = idea.saved ? "true" : "false";
  if (idea.sourceUrl || "url" in prev) meta.url = idea.sourceUrl ?? "";
  return `${dumpFront(meta)}\n${idea.body.replace(/\s+$/, "")}\n`;
}
