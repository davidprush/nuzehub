import type { BrainNote, ParaFolder, SourceKind } from "@/lib/brain/types";

export function downloadFile(name: string, mime: string, body: string | Uint8Array) {
  const blob = new Blob([body as BlobPart], { type: mime });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
  URL.revokeObjectURL(href);
}

export function notesToMarkdown(notes: BrainNote[]): string {
  return notes
    .map((note) => {
      const tags = note.tags.join(", ");
      return `---\ntitle: ${note.title.replace(/\n/g, " ")}\npara: ${note.para}\ntags: ${tags}\nsource: ${note.sourceTag}\ncreated: ${note.createdAt}\nurl: ${note.url}\n---\n\n${note.body.trim()}\n`;
    })
    .join("\n");
}

export function notesToText(notes: BrainNote[]): string {
  return notes
    .map((note) => {
      const when = new Date(note.createdAt);
      const stamp = Number.isNaN(when.getTime()) ? note.createdAt : when.toLocaleString();
      return [note.title.replace(/\n/g, " "), stamp, "", note.body.trim()].join("\n");
    })
    .join("\n\n");
}

export function markdownToNotes(raw: string): { title: string; body: string; para: ParaFolder; tags: string[]; sourceTag: string; url: string }[] {
  const chunks = raw.split(/\n---\n(?=title:)/);
  const notes = [];
  for (const chunk of chunks) {
    const text = chunk.trim();
    if (!text) continue;
    if (!text.startsWith("---") && !text.startsWith("title:")) {
      notes.push({ title: firstTitle(text), body: text, para: "inbox" as ParaFolder, tags: [], sourceTag: "markdown", url: "" });
      continue;
    }
    const bodyStart = text.startsWith("---") ? text.indexOf("\n---", 3) : -1;
    const head = bodyStart >= 0 ? text.slice(0, bodyStart) : text;
    const body = bodyStart >= 0 ? text.slice(bodyStart + 4).trim() : "";
    const fields = new Map<string, string>();
    for (const line of head.split("\n")) {
      const match = /^([a-z]+):\s*(.*)$/i.exec(line.trim());
      if (match) fields.set(match[1]!.toLowerCase(), match[2] ?? "");
    }
    const title = fields.get("title") || firstTitle(body);
    notes.push({
      title,
      body: body || title,
      para: asPara(fields.get("para")),
      tags: (fields.get("tags") ?? "")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
      sourceTag: fields.get("source") || "markdown",
      url: fields.get("url") || "",
    });
  }
  return notes;
}

function firstTitle(text: string): string {
  const line = text.split("\n").map((item) => item.trim()).find(Boolean) ?? "Imported note";
  return line.replace(/^#+\s*/, "").slice(0, 80);
}

function asPara(value: string | undefined): ParaFolder {
  if (value === "projects" || value === "areas" || value === "resources" || value === "archives" || value === "inbox") return value;
  return "inbox";
}

export function parseEml(raw: string): { title: string; body: string; sourceTag: string } {
  const split = raw.replace(/\r\n/g, "\n").split(/\n\n/);
  const header = split[0] ?? "";
  const body = split.slice(1).join("\n\n").trim();
  const subject = /^Subject:\s*(.*)$/im.exec(header)?.[1]?.trim() || "Email";
  const from = /^From:\s*(.*)$/im.exec(header)?.[1]?.trim() || "email";
  return { title: subject.slice(0, 80), body: body || header, sourceTag: from.slice(0, 80) };
}

export function parseMbox(raw: string): { title: string; body: string; sourceTag: string }[] {
  const parts = raw.replace(/\r\n/g, "\n").split(/\n(?=From )/);
  return parts.map((part) => parseEml(part.replace(/^From .*\n/, ""))).filter((item) => item.body.trim());
}

export function toEml(note: BrainNote): string {
  const subject = note.title.replace(/\n/g, " ");
  return `From: NuzeHub <nuzehub@localhost>\nTo: me\nSubject: ${subject}\nDate: ${note.createdAt}\nContent-Type: text/plain; charset=utf-8\nX-Nuzehub-Para: ${note.para}\n\n${note.body}\n`;
}

export function notesToMbox(notes: BrainNote[]): string {
  return notes.map((note) => `From nuzehub@localhost ${note.createdAt}\n${toEml(note)}`).join("\n");
}

export function extractPdfText(bytes: Uint8Array): string {
  const latin = new TextDecoder("latin1").decode(bytes);
  const pieces: string[] = [];
  const literal = /\((?:\\\)|\\.|[^\\)]){2,}\)/g;
  for (const match of latin.matchAll(literal)) {
    const raw = match[0].slice(1, -1);
    const text = raw
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "")
      .replace(/\\t/g, " ")
      .replace(/\\\(/g, "(")
      .replace(/\\\)/g, ")")
      .replace(/\\\\/g, "\\");
    if (/[A-Za-z]{3,}/.test(text)) pieces.push(text);
  }
  return pieces.join(" ").replace(/\s+/g, " ").trim().slice(0, 20000);
}

function pdfEscape(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapLines(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (next.length > width) {
        if (line) lines.push(line);
        line = word.slice(0, width);
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

export function makePdf(title: string, body: string): Uint8Array {
  const lines = wrapLines(`${title}\n\n${body}`, 85);
  const pageSize = 46;
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(lines.length, 1); i += pageSize) pages.push(lines.slice(i, i + pageSize));
  const objects: string[] = [];
  const fontId = 3;
  objects[fontId] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  const pageIds: number[] = [];
  let next = 4;
  for (const page of pages) {
    const contentId = next++;
    const pageId = next++;
    pageIds.push(pageId);
    const commands = ["BT", "/F1 11 Tf", "50 750 Td", "14 TL"];
    page.forEach((line, index) => {
      commands.push(`(${pdfEscape(line)}) Tj`);
      if (index < page.length - 1) commands.push("T*");
    });
    commands.push("ET");
    const stream = commands.join("\n");
    objects[contentId] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`;
  }
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`;
  let output = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id += 1) {
    if (!objects[id]) continue;
    offsets[id] = output.length;
    output += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = output.length;
  const size = objects.length;
  output += `xref\n0 ${size}\n`;
  output += "0000000000 65535 f \n";
  for (let id = 1; id < size; id += 1) {
    output += `${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  output += `trailer << /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(output);
}

export function sourceKindForName(name: string): SourceKind {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  if (lower.endsWith(".eml") || lower.endsWith(".mbox")) return "email";
  if (lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt")) return "markdown";
  if (/\.(png|jpe?g|gif|webp|heic)$/.test(lower)) return "image";
  return "text";
}
