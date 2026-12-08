import { test } from "node:test";
import assert from "node:assert/strict";
import { briefExcerpt, cleanBrief } from "./brief-clean.ts";

// 1.2.7 item 5 (synthetic brief text only).
const ECHOED = [
  "Write ## Needs attention now, then ## Worth watching, then ## What connects them. Order by the significance numbers. Use the full article when it is included. Do not recap each headline.",
  "",
  "**Needs attention now:** - Chip export rules tighten for a synthetic vendor - Grid operator warns of winter shortfall - Port strike enters day three",
  "Worth watching",
  "Central bank minutes due Thursday - Copper hits a six-month high - Ceasefire talks resume",
  "What connects them: Supply chains are the common thread.",
].join("\n");

test("item 5: prompt echo is stripped", () => {
  const out = cleanBrief(ECHOED);
  assert.doesNotMatch(out, /Write ##|significance numbers|full article when|recap each headline/i);
  assert.doesNotMatch(cleanBrief("Write the full brief now. Keep Needs attention now, Worth watching, and What connects them. Do not emit a search fence.\n## Worth watching\n- One thing"), /Write the full brief|search fence|Keep Needs/);
});

test("item 5: sections become headings and inline dashes become lists", () => {
  const out = cleanBrief(ECHOED);
  const lines = out.split("\n");
  assert.ok(lines.includes("## Needs attention now"));
  assert.ok(lines.includes("## Worth watching"));
  assert.ok(lines.includes("## What connects them"));
  assert.ok(lines.includes("- Chip export rules tighten for a synthetic vendor"));
  assert.ok(lines.includes("- Port strike enters day three"));
  assert.ok(lines.includes("Central bank minutes due Thursday"));
  assert.ok(lines.includes("- Copper hits a six-month high"));
  assert.ok(lines.includes("Supply chains are the common thread."));
  assert.equal(lines.filter((line) => line.startsWith("- ")).length, 5);
});

test("item 5: clean is idempotent and leaves ordinary prose and ranges alone", () => {
  const once = cleanBrief(ECHOED);
  assert.equal(cleanBrief(once), once);
  const prose = "## Worth watching\n\nRates held in 2025 - 2026 guidance.\n\n- A normal bullet\n- Another one";
  assert.equal(cleanBrief(prose), prose);
  assert.equal(cleanBrief("```\nWrite the full brief now.\n```"), "```\nWrite the full brief now.\n```");
  const sources = "## Sources\n\n- [Chip rules tighten - Synthetic Wire](https://example.test/a) - Synthetic Wire - Example Post";
  assert.equal(cleanBrief(sources), sources);
});

test("item 5: Sitrep excerpt keeps the section and its list", () => {
  const ex = briefExcerpt(ECHOED, 2);
  assert.equal(ex.heading, "Needs attention now");
  assert.deepEqual(ex.items, ["Chip export rules tighten for a synthetic vendor", "Grid operator warns of winter shortfall"]);
  const plain = briefExcerpt("Just one paragraph of **brief**.");
  assert.equal(plain.heading, null);
  assert.equal(plain.lead, "Just one paragraph of brief.");
});
