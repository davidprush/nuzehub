/**
 * 1.2.7 item 4: globe country tags. Before 1.2.7 every top-7 country tag was drawn centred on its point, so big
 * neighbours collided (UNITED KINGDOM over GERMANY and UKRAINE), tags near the edge were clipped and tags showed
 * through the HUD panels. layoutTags() places tags greedily in priority order (rank 0 = most stories): each tag
 * tries right, left, above, then below its point and takes the first spot that is inside the viewport, clear of
 * the HUD furniture and clear of every tag already placed. A tag with no clear spot is culled.
 */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface TagBox {
  id: string;
  /** Anchor (the country point) in viewport px. */
  ax: number;
  ay: number;
  w: number;
  h: number;
  /** 0 = highest priority. */
  rank: number;
  /** False when the point is on the far side of the globe. */
  front: boolean;
}

export type TagPlace = "right" | "left" | "above" | "below";

export interface TagSpot {
  place: TagPlace;
  /** Offset of the tag centre from the anchor. */
  dx: number;
  dy: number;
  rect: Rect;
}

export interface TagLayoutOptions {
  /** Distance kept from the viewport edge. */
  margin?: number;
  /** Gap between the anchor and the tag edge. */
  gap?: number;
  /** Minimum spacing between two tags. */
  pad?: number;
}

const ORDER: TagPlace[] = ["right", "left", "above", "below"];

export function spotFor(tag: TagBox, place: TagPlace, gap: number): TagSpot {
  const hw = tag.w / 2;
  const hh = tag.h / 2;
  const dx = place === "right" ? hw + gap : place === "left" ? -(hw + gap) : 0;
  const dy = place === "above" ? -(hh + gap) : place === "below" ? hh + gap : 0;
  const cx = tag.ax + dx;
  const cy = tag.ay + dy;
  return { place, dx, dy, rect: { left: cx - hw, top: cy - hh, right: cx + hw, bottom: cy + hh } };
}

export function overlaps(a: Rect, b: Rect, pad = 0): boolean {
  return a.left < b.right + pad && a.right + pad > b.left && a.top < b.bottom + pad && a.bottom + pad > b.top;
}

export function inside(rect: Rect, width: number, height: number, margin: number): boolean {
  return rect.left >= margin && rect.top >= margin && rect.right <= width - margin && rect.bottom <= height - margin;
}

export function layoutTags(
  tags: TagBox[],
  viewport: { width: number; height: number },
  blockers: Rect[],
  options: TagLayoutOptions = {},
): Map<string, TagSpot | null> {
  const margin = options.margin ?? 6;
  const gap = options.gap ?? 8;
  const pad = options.pad ?? 3;
  const out = new Map<string, TagSpot | null>();
  const placed: Rect[] = [];
  const ordered = [...tags].sort((a, b) => a.rank - b.rank);
  for (const tag of ordered) {
    if (!tag.front || tag.w <= 0 || tag.h <= 0 || blockers.some((block) => tag.ax >= block.left && tag.ax <= block.right && tag.ay >= block.top && tag.ay <= block.bottom)) {
      out.set(tag.id, null);
      continue;
    }
    let chosen: TagSpot | null = null;
    for (const place of ORDER) {
      const spot = spotFor(tag, place, gap);
      if (!inside(spot.rect, viewport.width, viewport.height, margin)) continue;
      if (blockers.some((block) => overlaps(spot.rect, block))) continue;
      if (placed.some((rect) => overlaps(spot.rect, rect, pad))) continue;
      chosen = spot;
      break;
    }
    if (chosen) placed.push(chosen.rect);
    out.set(tag.id, chosen);
  }
  return out;
}
