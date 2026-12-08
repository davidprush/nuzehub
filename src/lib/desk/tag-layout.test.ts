import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutTags, overlaps, type TagBox } from "./tag-layout.ts";

const VIEW = { width: 1440, height: 900 };
const tag = (id: string, ax: number, ay: number, rank: number, w = 120, h = 18, front = true): TagBox => ({ id, ax, ay, w, h, rank, front });

// 1.2.7 item 4 (synthetic positions resembling Europe on the globe).
test("item 4: no two placed tags overlap; the top-ranked tag keeps its preferred spot", () => {
  const tags = [tag("GB", 700, 300, 0, 132), tag("DE", 730, 312, 1, 84), tag("UA", 790, 318, 2, 84), tag("FR", 705, 335, 3, 72), tag("PL", 760, 305, 4, 72)];
  const out = layoutTags(tags, VIEW, []);
  assert.equal(out.get("GB")?.place, "right");
  const rects = [...out.values()].filter((spot) => spot !== null).map((spot) => spot!.rect);
  assert.ok(rects.length >= 3, `placed ${rects.length}`);
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.equal(overlaps(rects[i]!, rects[j]!), false, `tags ${i} and ${j} overlap`);
});

test("item 4: lower-priority tags are culled, never higher ones", () => {
  // Three tags on the same point: only so many spots exist; rank 0 is always placed.
  const tags = [tag("C", 700, 400, 2), tag("A", 700, 400, 0), tag("B", 700, 400, 1), tag("D", 700, 400, 3), tag("E", 700, 400, 4)];
  const out = layoutTags(tags, VIEW, []);
  assert.ok(out.get("A"));
  assert.ok(out.get("B"));
  assert.equal(out.get("E"), null);
});

test("item 4: tags stay inside the viewport (flip left at the right edge) and off the HUD panels", () => {
  const edge = layoutTags([tag("JP", 1400, 300, 0)], VIEW, []).get("JP");
  assert.equal(edge?.place, "left");
  assert.ok(edge!.rect.right <= VIEW.width - 6 && edge!.rect.left >= 6);
  const corner = layoutTags([tag("NZ", 1435, 895, 0)], VIEW, []).get("NZ");
  assert.ok(corner == null || (corner.rect.right <= VIEW.width && corner.rect.bottom <= VIEW.height));
  const panel = { left: 1100, top: 40, right: 1440, bottom: 900 };
  const nearPanel = layoutTags([tag("IN", 1050, 400, 0)], VIEW, [panel]).get("IN");
  assert.equal(nearPanel?.place, "left");
  assert.equal(overlaps(nearPanel!.rect, panel), false);
  assert.equal(layoutTags([tag("AU", 1200, 400, 0)], VIEW, [panel]).get("AU"), null, "point under a panel");
});

test("item 4: far-side tags are hidden", () => {
  assert.equal(layoutTags([tag("BR", 500, 400, 0, 100, 18, false)], VIEW, []).get("BR"), null);
});
