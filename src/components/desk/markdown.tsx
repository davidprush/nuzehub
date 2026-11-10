import type { ReactNode } from "react";

function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
  } catch {
    return null;
  }
  return null;
}

function inline(text: string, keyPrefix: string): ReactNode[] {
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(~~[^~]+~~)|(__[^_\n]+__)|(\*(?!\s)(?:[^*]|\*(?!\*))+?(?<!\s)\*)|(?<![\w])_(?!\s)([^_\n]+?)(?<!\s)_(?![\w])|(!\[[^\]]*\]\([^)]+\))|(\[[^\]]+\]\([^)]+\))/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const token = match[0];
    const key = `${keyPrefix}-${index++}`;
    if (token.startsWith("`")) {
      nodes.push(
        <code key={key} className="rounded bg-surface-2 px-1 font-mono text-[0.9em]">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("~~")) {
      nodes.push(<s key={key}>{token.slice(2, -2)}</s>);
    } else if (token.startsWith("*") || token.startsWith("_")) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("![")) {
      const body = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token);
      const href = body ? safeHref(body[2]) : null;
      nodes.push(
        href ? (
          <img key={key} src={href} alt={body?.[1] ?? ""} className="my-1 max-h-64 rounded-md" />
        ) : (
          <span key={key}>{token}</span>
        ),
      );
    } else {
      const body = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const href = body ? safeHref(body[2]) : null;
      nodes.push(
        href ? (
          <a key={key} href={href} target="_blank" rel="noreferrer">
            {body?.[1]}
          </a>
        ) : (
          <span key={key}>{body?.[1] ?? token}</span>
        ),
      );
    }
    last = start + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

type ListItem = { pieces: ItemPiece[] };
type ListBlock = { type: "list"; kind: "ul" | "ol"; start: number; items: ListItem[] };
type ItemPiece = { type: "p"; text: string } | ListBlock;
type Block =
  | { type: "p"; text: string }
  | { type: "h"; level: number; text: string }
  | { type: "quote"; text: string }
  | { type: "code"; text: string }
  | { type: "hr" }
  | { type: "table"; header: string[]; rows: string[][] }
  | ListBlock;

function indentOf(raw: string): number {
  return (raw.match(/^[ \t]*/)?.[0] ?? "").replace(/\t/g, "  ").length;
}

function splitCells(line: string): string[] {
  let raw = line.trim();
  if (raw.startsWith("|")) raw = raw.slice(1);
  if (raw.endsWith("|")) raw = raw.slice(0, -1);
  return raw.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitCells(line);
  return cells.length > 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function markerOf(line: string): { kind: "ul" | "ol"; start: number; text: string } | null {
  const wrapped = /^\*\*(\d+)[.)]\s+(.+?)\*\*$/.exec(line);
  if (wrapped) return { kind: "ol", start: Number(wrapped[1]) || 1, text: wrapped[2] };
  const ordered = /^(\*\*)?(\d+)[.)](\*\*)?\s+(.+)$/.exec(line);
  if (ordered && Boolean(ordered[1]) === Boolean(ordered[3])) {
    return { kind: "ol", start: Number(ordered[2]) || 1, text: ordered[4] };
  }
  const bullet = /^[-*•]\s+(.+)$/.exec(line);
  if (bullet) return { kind: "ul", start: 1, text: bullet[1] };
  return null;
}

function parseBlocks(text: string): Block[] {
  const raws = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  const stack: { indent: number; block: ListBlock }[] = [];
  let paragraph: string[] = [];

  function openList(indent: number, block: ListBlock) {
    const parent = stack[stack.length - 1];
    if (parent) parent.block.items.at(-1)?.pieces.push(block);
    stack.push({ indent, block });
  }

  function closeDeeperThan(indent: number) {
    while (stack.length && stack[stack.length - 1].indent > indent) {
      const closed = stack.pop()!;
      if (!stack.length) blocks.push(closed.block);
    }
  }

  function flushLists() {
    closeDeeperThan(-1);
  }

  function flushParagraph() {
    if (!paragraph.length) return;
    blocks.push({ type: "p", text: paragraph.join(" ") });
    paragraph = [];
  }

  function appendProse(item: ListItem, value: string, fresh: boolean) {
    const last = item.pieces[item.pieces.length - 1];
    if (!fresh && last?.type === "p") last.text = `${last.text} ${value}`;
    else item.pieces.push({ type: "p", text: value });
  }

  function listContinues(from: number, indent: number, kind: "ul" | "ol"): boolean {
    for (let index = from; index < raws.length; index++) {
      const trimmed = raws[index].trim();
      if (!trimmed) continue;
      if (/^#{1,3}\s+/.test(trimmed) || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed) || trimmed.startsWith("```")) return false;
      const indentNext = indentOf(raws[index]);
      const mark = markerOf(trimmed);
      if (mark && indentNext < indent) return false;
      if (mark && indentNext === indent && mark.kind === kind) return true;
      if (mark && indentNext === indent && kind === "ol" && mark.kind === "ul") continue;
      if (mark && indentNext === indent) return false;
      if (/^>\s?/.test(trimmed) && indentNext <= indent) return false;
    }
    return false;
  }

  function continuedList(lineIndent: number, from: number): number | null {
    for (let index = stack.length - 1; index >= 0; index--) {
      if (lineIndent > stack[index].indent) return index;
      if (listContinues(from, stack[index].indent, stack[index].block.kind)) return index;
    }
    return null;
  }

  for (let index = 0; index < raws.length; index++) {
    const raw = raws[index];
    const line = raw.trim();
    const indent = indentOf(raw);
    if (!line) {
      flushParagraph();
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushLists();
      blocks.push({ type: "h", level: heading[1].length, text: heading[2] });
      continue;
    }
    if (line.startsWith("```")) {
      flushParagraph();
      flushLists();
      const lines: string[] = [];
      while (index + 1 < raws.length && !raws[index + 1]!.trim().startsWith("```")) {
        index += 1;
        lines.push(raws[index] ?? "");
      }
      if (index + 1 < raws.length) index += 1;
      blocks.push({ type: "code", text: lines.join("\n") });
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flushParagraph();
      flushLists();
      blocks.push({ type: "hr" });
      continue;
    }
    if (line.includes("|") && index + 1 < raws.length && isTableSeparator(raws[index + 1]!.trim())) {
      flushParagraph();
      flushLists();
      const header = splitCells(line);
      index += 1;
      const rows: string[][] = [];
      while (index + 1 < raws.length) {
        const next = raws[index + 1]!.trim();
        if (!next.includes("|") || isTableSeparator(next)) break;
        index += 1;
        const cells = splitCells(raws[index] ?? "");
        if (cells.some((cell) => cell.length > 0)) rows.push(cells);
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }
    const mark = markerOf(line);
    if (mark) {
      flushParagraph();
      if (mark.kind === "ul") {
        const ordered = [...stack].reverse().find((frame) => frame.block.kind === "ol" && indent <= frame.indent);
        if (ordered) {
          const nestedIndent = ordered.indent + 2;
          closeDeeperThan(nestedIndent);
          const current = stack[stack.length - 1];
          if (current && current.indent === nestedIndent && current.block.kind === "ul") {
            current.block.items.push({ pieces: [{ type: "p", text: mark.text }] });
          } else {
            openList(nestedIndent, { type: "list", kind: "ul", start: 1, items: [{ pieces: [{ type: "p", text: mark.text }] }] });
          }
          continue;
        }
      }
      closeDeeperThan(indent);
      const current = stack[stack.length - 1];
      if (current && current.indent === indent && current.block.kind !== mark.kind) closeDeeperThan(indent - 1);
      const open = stack[stack.length - 1];
      if (open && open.indent === indent && open.block.kind === mark.kind) {
        open.block.items.push({ pieces: [{ type: "p", text: mark.text }] });
      } else {
        openList(indent, { type: "list", kind: mark.kind, start: mark.start, items: [{ pieces: [{ type: "p", text: mark.text }] }] });
      }
      continue;
    }
    const ownerIndex = stack.length ? continuedList(indent, index + 1) : null;
    if (ownerIndex !== null) {
      flushParagraph();
      const owner = stack[ownerIndex];
      closeDeeperThan(owner.indent);
      const item = owner.block.items.at(-1);
      const quoted = /^>\s?(.+)$/.exec(line);
      if (item) appendProse(item, quoted?.[1] ?? line, raws[index - 1]?.trim() === "");
      continue;
    }
    const quote = /^>\s?(.+)$/.exec(line);
    if (quote) {
      flushParagraph();
      flushLists();
      blocks.push({ type: "quote", text: quote[1] });
      continue;
    }
    flushLists();
    paragraph.push(line);
  }
  flushParagraph();
  flushLists();
  return blocks;
}

function renderPieces(item: ListItem, key: string): ReactNode {
  return item.pieces.map((piece, index) => {
    if (piece.type === "list") return renderList(piece, `${key}-${index}`);
    return (
      <span key={`${key}-p-${index}`} className={index === 0 ? "block leading-relaxed" : "mt-1 block leading-relaxed"}>
        {inline(piece.text, `${key}-p-${index}`)}
      </span>
    );
  });
}

function renderList(block: ListBlock, key: string): ReactNode {
  const Tag = block.kind === "ol" ? "ol" : "ul";
  return (
    <Tag key={key} start={block.kind === "ol" && block.start > 1 ? block.start : undefined}>
      {block.items.map((item, index) => (
        <li key={index} value={block.kind === "ol" ? block.start + index : undefined}>
          {renderPieces(item, `${key}-${index}`)}
        </li>
      ))}
    </Tag>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="nh-md flex min-w-0 max-w-full flex-col gap-2 break-words">
      {parseBlocks(text).map((block, index) => {
        if (block.type === "list") return renderList(block, `l-${index}`);
        if (block.type === "h") {
          const size = block.level === 1 ? "text-lg font-semibold" : block.level === 2 ? "text-base font-semibold" : "text-sm font-semibold";
          return (
            <p key={`h-${index}`} className={size}>
              {inline(block.text, `h${index}`)}
            </p>
          );
        }
        if (block.type === "quote") {
          return (
            <blockquote key={`q-${index}`} className="border-l-2 border-accent pl-3 text-sm text-muted">
              {inline(block.text, `q${index}`)}
            </blockquote>
          );
        }
        if (block.type === "code") {
          return (
            <pre key={`c-${index}`} className="overflow-x-auto rounded-md bg-surface-2 p-3 font-mono text-xs">
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.type === "hr") return <hr key={`r-${index}`} className="border-line" />;
        if (block.type === "table") {
          return (
            <div key={`t-${index}`} className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    {block.header.map((cell, cellIndex) => (
                      <th key={cellIndex}>{inline(cell, `th${index}-${cellIndex}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {block.header.map((_, cellIndex) => (
                        <td key={cellIndex}>{inline(row[cellIndex] ?? "", `td${index}-${rowIndex}-${cellIndex}`)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return (
          <p key={`p-${index}`} className="text-sm leading-relaxed">
            {inline(block.text, `p${index}`)}
          </p>
        );
      })}
    </div>
  );
}

/** Split a saved story into the model's markdown and the plain article pulled from the link. */
export function splitKeptText(text: string): { lead: string; plain: string } {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  const match = /(?:^|\n\n)(?:Article|Excerpt):\n/.exec(normalized);
  if (!match || match.index === undefined) return { lead: normalized, plain: "" };
  return {
    lead: normalized.slice(0, match.index).trim(),
    plain: normalized.slice(match.index + match[0].length).trim(),
  };
}

/** Article text, shown as written. Not parsed as markdown, so dashes, stars, and numbered lines stay literal. */
export function PlainArticle({ text }: { text: string }) {
  const blocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  return (
    <div className="grid min-w-0 gap-2 text-sm leading-relaxed">
      {blocks.map((block, index) =>
        /^https?:\/\/\S+$/.test(block) ? (
          <a key={index} href={block} target="_blank" rel="noreferrer" className="break-all text-xs">
            {block}
          </a>
        ) : (
          <p key={index} className="whitespace-pre-wrap">
            {block}
          </p>
        ),
      )}
    </div>
  );
}

/** Model markdown, then the plain article, without letting the article's characters become formatting. */
export function KeptText({ text }: { text: string }) {
  const { lead, plain } = splitKeptText(text);
  if (!plain) return <Markdown text={lead} />;
  return (
    <div className="grid min-w-0 gap-3">
      {lead ? <Markdown text={lead} /> : null}
      <PlainArticle text={plain} />
    </div>
  );
}

export function markdownToPlain(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-z]*\n?/gi, "").replace(/```/g, ""))
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, "$1$2")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "\u0026amp;").replace(/</g, "\u0026lt;").replace(/>/g, "\u0026gt;");
}

function inlineHtml(value: string): string {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/\*(?!\s)([^*]+?)(?<!\s)\*/g, "<em>$1</em>")
    .replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<img alt="$1" src="$2">')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
}

function listHtml(block: ListBlock): string {
  const tag = block.kind === "ol" ? "ol" : "ul";
  const start = block.kind === "ol" && block.start > 1 ? ` start="${block.start}"` : "";
  const items = block.items
    .map((item, index) => {
      const value = block.kind === "ol" ? ` value="${block.start + index}"` : "";
      const body = item.pieces
        .map((piece) => (piece.type === "p" ? `<p>${inlineHtml(piece.text)}</p>` : listHtml(piece)))
        .join("");
      return `<li${value}>${body}</li>`;
    })
    .join("");
  return `<${tag}${start}>${items}</${tag}>`;
}

export function markdownToHtml(text: string): string {
  const parts = parseBlocks(text).map((block) => {
    if (block.type === "list") return listHtml(block);
    if (block.type === "h") return `<h${block.level}>${inlineHtml(block.text)}</h${block.level}>`;
    if (block.type === "quote") return `<blockquote>${inlineHtml(block.text)}</blockquote>`;
    if (block.type === "code") return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
    if (block.type === "hr") return "<hr>";
    if (block.type === "table") {
      const head = block.header.map((cell) => `<th>${inlineHtml(cell)}</th>`).join("");
      const body = block.rows
        .map((row) => `<tr>${block.header.map((_, index) => `<td>${inlineHtml(row[index] ?? "")}</td>`).join("")}</tr>`)
        .join("");
      return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
    }
    return `<p>${inlineHtml(block.text)}</p>`;
  });
  return `<!doctype html><html><head><meta charset="utf-8"><title>NuzeHub brief</title></head><body>${parts.join("\n")}</body></html>`;
}