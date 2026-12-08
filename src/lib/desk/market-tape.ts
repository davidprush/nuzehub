/**
 * 1.2.11 fix 11: the Markets ticker shows only quotes with a current price. A missing, failed, zero or stale quote
 * (US Private Equity sat at 0.00) is left out and named in a note instead of taking a tile. Pure; market-tape.test.ts.
 */
import type { Quote } from "@/lib/desk/types";

export const STALE_MS = 7 * 86_400_000;

export function quoteIsCurrent(row: Quote | undefined | null, now = Date.now()): row is Quote {
  if (!row || row.error) return false;
  if (!Number.isFinite(row.price) || row.price <= 0) return false;
  const last = row.points?.length ? row.points[row.points.length - 1]!.t : null;
  if (last != null && Number.isFinite(last)) {
    const ms = last < 1e12 ? last * 1000 : last;
    if (now - ms > STALE_MS) return false;
  }
  return true;
}

export function visibleTape<T extends { symbol: string; label: string }>(items: T[], quotes: Quote[], loading: boolean, now = Date.now()): { shown: { item: T; row: Quote | null }[]; hidden: string[] } {
  const find = (item: T) => quotes.find((row) => row.symbol.toUpperCase() === item.symbol.toUpperCase()) ?? null;
  if (loading && !quotes.length) return { shown: items.map((item) => ({ item, row: null })), hidden: [] };
  const shown: { item: T; row: Quote | null }[] = [];
  const hidden: string[] = [];
  for (const item of items) {
    const row = find(item);
    if (quoteIsCurrent(row, now)) shown.push({ item, row });
    else hidden.push(item.label);
  }
  return { shown, hidden };
}
