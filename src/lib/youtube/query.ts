/** Phrase, boolean (AND/OR/NOT) and field (title, transcript) query parser for Transcripts advanced search. */

export type QueryNode =
  | { type: "term"; field?: "title" | "transcript" | "channel" | "tag"; value: string; phrase: boolean }
  | { type: "not"; child: QueryNode }
  | { type: "and" | "or"; children: QueryNode[] };

type Tok = { kind: "WORD" | "PHRASE" | "AND" | "OR" | "NOT" | "LP" | "RP" | "FIELD"; value: string; field?: QueryNode extends never ? never : "title" | "transcript" | "channel" | "tag" };

function fieldName(raw: string): "title" | "transcript" | "channel" | "tag" | undefined {
  const name = raw.toLowerCase();
  if (name === "title") return "title";
  if (name === "transcript" || name === "text") return "transcript";
  if (name === "channel") return "channel";
  if (name === "tag" || name === "tags") return "tag";
  return undefined;
}

export function tokenize(input: string): Tok[] {
  const tokens: Tok[] = [];
  const src = input.trim();
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(" ) {
      tokens.push({ kind: "LP", value: ch });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "RP", value: ch });
      i += 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      let buf = "";
      while (i < src.length && src[i] !== '"') {
        buf += src[i];
        i += 1;
      }
      if (src[i] === '"') i += 1;
      tokens.push({ kind: "PHRASE", value: buf });
      continue;
    }
    let buf = "";
    while (i < src.length && !/\s|\(|\)/.test(src[i])) {
      buf += src[i];
      i += 1;
    }
    const upper = buf.toUpperCase();
    if (upper === "AND") tokens.push({ kind: "AND", value: buf });
    else if (upper === "OR") tokens.push({ kind: "OR", value: buf });
    else if (upper === "NOT" || buf === "-") tokens.push({ kind: "NOT", value: buf });
    else {
      const colon = buf.indexOf(":");
      if (colon > 0) {
        const field = fieldName(buf.slice(0, colon));
        const rest = buf.slice(colon + 1);
        if (field && rest) {
          tokens.push({ kind: "FIELD", value: rest, field });
          continue;
        }
      }
      tokens.push({ kind: "WORD", value: buf });
    }
  }
  return tokens;
}

export function parseQuery(input: string): QueryNode | null {
  const tokens = tokenize(input);
  if (!tokens.length) return null;
  let i = 0;
  function peek(): Tok | undefined {
    return tokens[i];
  }
  function eat(): Tok | undefined {
    return tokens[i++];
  }
  function parseOr(): QueryNode {
    const kids = [parseAnd()];
    while (peek()?.kind === "OR") {
      eat();
      kids.push(parseAnd());
    }
    return kids.length === 1 ? kids[0] : { type: "or", children: kids };
  }
  function parseAnd(): QueryNode {
    const kids: QueryNode[] = [];
    const implicit = () => {
      const k = peek()?.kind;
      return k === "WORD" || k === "PHRASE" || k === "FIELD" || k === "NOT" || k === "LP" || k === "AND";
    };
    kids.push(parseNot());
    while (implicit()) {
      if (peek()?.kind === "AND") eat();
      if (!peek() || peek()?.kind === "OR" || peek()?.kind === "RP") break;
      kids.push(parseNot());
    }
    return kids.length === 1 ? kids[0] : { type: "and", children: kids };
  }
  function parseNot(): QueryNode {
    if (peek()?.kind === "NOT") {
      eat();
      return { type: "not", child: parseNot() };
    }
    return parseAtom();
  }
  function parseAtom(): QueryNode {
    const tok = eat();
    if (!tok) return { type: "term", value: "", phrase: false };
    if (tok.kind === "LP") {
      const inner = parseOr();
      if (peek()?.kind === "RP") eat();
      return inner;
    }
    if (tok.kind === "FIELD") return { type: "term", field: tok.field, value: tok.value, phrase: false };
    if (tok.kind === "PHRASE") return { type: "term", value: tok.value, phrase: true };
    return { type: "term", value: tok.value, phrase: false };
  }
  return parseOr();
}

export type Haystack = { title: string; transcript: string; channel: string; tags: string[] };

function hay(item: Haystack, field?: QueryNode extends never ? never : "title" | "transcript" | "channel" | "tag"): string {
  if (field === "title") return item.title;
  if (field === "channel") return item.channel;
  if (field === "tag") return item.tags.join(" ");
  if (field === "transcript") return item.transcript;
  return `${item.title} ${item.channel} ${item.tags.join(" ")} ${item.transcript}`;
}

function has(text: string, value: string, phrase: boolean): boolean {
  const haystack = text.toLowerCase();
  const needle = value.toLowerCase();
  if (!needle) return true;
  if (phrase) return haystack.includes(needle);
  return needle.split(/\s+/).every((part) => haystack.includes(part));
}

export function matchQuery(node: QueryNode | null, item: Haystack): boolean {
  if (!node) return true;
  if (node.type === "term") return has(hay(item, node.field), node.value, node.phrase);
  if (node.type === "not") return !matchQuery(node.child, item);
  if (node.type === "and") return node.children.every((child) => matchQuery(child, item));
  return node.children.some((child) => matchQuery(child, item));
}

/** First matching transcript segment index for highlight / deep link, or -1. */
export function firstMatchAnchor(
  query: string,
  segments: { anchor: string; text: string }[],
  title = "",
): { anchor: string; snippet: string } | null {
  const node = parseQuery(query);
  if (!node) return null;
  for (const seg of segments) {
    if (matchQuery(node, { title, transcript: seg.text, channel: "", tags: [] })) {
      return { anchor: seg.anchor, snippet: seg.text };
    }
  }
  const all = segments.map((seg) => seg.text).join(" ");
  if (matchQuery(node, { title, transcript: all, channel: "", tags: [] }) && segments[0]) {
    return { anchor: segments[0].anchor, snippet: segments[0].text };
  }
  return null;
}
