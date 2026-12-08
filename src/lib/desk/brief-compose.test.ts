import { test } from "node:test";
import assert from "node:assert/strict";
import { briefExcerpt, cleanBrief } from "./brief-clean.ts";
import { composeBrief, shareDriver, type ComposeCluster } from "./brief-compose.ts";

// 1.2.11 fix 1 (synthetic stories and synthetic model output only).
const story = (title: string, hits: string[], summary = "") => ({ title, url: `https://example.org/synthetic/${encodeURIComponent(title)}`, sourceName: "Synthetic Wire", summary, hits });
const CLUSTERS: ComposeCluster[] = [
  { significance: 20, outlets: ["A", "B"], lead: story("Grid operator warns of winter shortfall in Germany", ["Energy"], "The grid operator said reserves fall short in January. More text.") },
  { significance: 18, outlets: ["A"], lead: story("M6.1 earthquake strikes near Tonga", ["Hazards"], "A magnitude 6.1 quake struck at sea. No tsunami warning.") },
  { significance: 15, outlets: ["A"], lead: story("Ransomware gang hits a synthetic hospital network", ["Cybersecurity"], "Systems were taken offline on Tuesday.") },
  { significance: 12, outlets: ["A"], lead: story("Gas prices climb as Germany refills storage", ["Energy"], "Storage refills pushed spot prices up.") },
];
const sections = (md: string) => md.split("\n").filter((l) => l.startsWith("## ")).map((l) => l.slice(3));

test("fix 1: tagged model lines render all three sections, one item per story", () => {
  const model = ["NOW 1: The article mentions that the grid operator warns of a January shortfall.", "WATCH 2: The article mentions a 6.1 quake at sea.", "WATCH 3: Hospital systems went offline after a ransomware attack.", "NOW 4: Gas prices rose as storage was refilled.", "LINK 1,4: Both are driven by German energy supply.", "LINK 2,3: Earthquakes are connected to cybersecurity risks."].join("\n");
  const md = composeBrief(model, CLUSTERS);
  assert.deepEqual(sections(md), ["Needs attention now", "Worth watching", "What connects them"]);
  const items = md.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(items.filter((l) => /Tonga|quake/i.test(l)).length, 1, "one item per story");
  assert.doesNotMatch(md, /The article mentions/i);
  assert.doesNotMatch(md, /Earthquakes are connected to cybersecurity/i, "invented link dropped");
  assert.match(md, /German energy supply/);
  assert.match(md, /\(https:\/\/example\.org\/synthetic\//, "links come from the story list");
});

test("fix 1: an echoed instruction and a first-section-only reply still give three sections", () => {
  const model = "## Needs attention now, then ## Worth watching, then ## What connects them.\n- The article mentions a grid warning.\n- The article mentions a quake.";
  const md = composeBrief(model, CLUSTERS);
  assert.deepEqual(sections(md), ["Needs attention now", "Worth watching", "What connects them"]);
  assert.doesNotMatch(md, /then ##|, then/);
  assert.doesNotMatch(md, /The article mentions/i);
  const ex = briefExcerpt(md, 3);
  assert.equal(ex.heading, "Needs attention now");
  assert.ok(ex.items.length >= 1 && ex.items.every((i) => !/then ##/.test(i)));
});

test("fix 1: cleanBrief strips the half-echo seen in 1.2.10 saved briefs", () => {
  const out = cleanBrief("## Needs attention now, then ## Worth watching, then ## What connects them.\n- Grid warning");
  assert.doesNotMatch(out, /then ##|Worth watching, then|, then/);
  assert.ok(out.split("\n").includes("## Needs attention now"));
});

test("fix 1: links need a shared topic or place", () => {
  assert.equal(shareDriver(CLUSTERS[1]!.lead, CLUSTERS[2]!.lead), null);
  assert.equal(shareDriver(CLUSTERS[0]!.lead, CLUSTERS[3]!.lead), "Energy");
});

test("fix 1: empty model reply is filled from the ranked stories", () => {
  const md = composeBrief("", CLUSTERS);
  assert.deepEqual(sections(md), ["Needs attention now", "Worth watching", "What connects them"]);
  assert.equal(md.split("\n").filter((l) => l.startsWith("- ") && /example\.org/.test(l) && !/Both stories/.test(l)).length, 4);
});
