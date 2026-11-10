import type { AutomationNotice } from "./types";

/** Notices shown and kept: anything fired after the last "Clear all" watermark. */
export function liveNotices(list: AutomationNotice[] | undefined | null, clearedAt: string | null | undefined): AutomationNotice[] {
  const items = Array.isArray(list) ? list : [];
  if (!clearedAt) return items;
  const cut = Date.parse(clearedAt);
  if (!Number.isFinite(cut)) return items;
  return items.filter((item) => {
    const at = Date.parse(item.at);
    return !Number.isFinite(at) || at > cut;
  });
}

export function readClearedAt(raw: unknown): string | null {
  return typeof raw === "string" && Number.isFinite(Date.parse(raw)) ? raw : null;
}

/**
 * Applies the watermark to a synced desk record, so a stale tab or device that still holds
 * cleared notices cannot write them back to the host.
 */
export function pruneDeskNotices<T extends Record<string, unknown>>(desk: T): T {
  const clearedAt = readClearedAt(desk.automationNoticesClearedAt);
  if (!clearedAt || !Array.isArray(desk.automationNotices)) return desk;
  const kept = liveNotices(desk.automationNotices as AutomationNotice[], clearedAt);
  return kept.length === (desk.automationNotices as unknown[]).length ? desk : { ...desk, automationNotices: kept };
}
