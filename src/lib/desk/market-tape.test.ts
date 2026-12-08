import assert from "node:assert/strict";
import test from "node:test";
import { quoteIsCurrent, visibleTape } from "./market-tape.ts";

const now = Date.parse("2026-12-04T17:00:00Z");
const q = (symbol: string, price: number, extra: Record<string, unknown> = {}) => ({ symbol, currency: "USD", price, change: 0, changePct: 0, points: [{ t: now - 3_600_000, close: price }], ...extra });
const items = [{ symbol: "^GSPC", label: "S&P 500" }, { symbol: "FPACEBOUS-USD-TR.FGI", label: "US Private Equity" }, { symbol: "GC=F", label: "Gold" }, { symbol: "^N225", label: "Nikkei" }];

test("1.2.11 fix 11: zero, failed, missing and stale quotes leave the tape and are named", () => {
  const quotes = [q("^GSPC", 6000), q("FPACEBOUS-USD-TR.FGI", 0), q("GC=F", 2400, { error: "timeout" }), ] as never[];
  const view = visibleTape(items, quotes, false, now);
  assert.deepEqual(view.shown.map((s) => s.item.label), ["S&P 500"]);
  assert.deepEqual(view.hidden, ["US Private Equity", "Gold", "Nikkei"]);
  assert.equal(quoteIsCurrent(q("X", 10, { points: [{ t: now - 10 * 86_400_000, close: 10 }] }) as never, now), false);
  assert.equal(quoteIsCurrent(q("X", 10) as never, now), true);
});

test("1.2.11 fix 11: while the tape first loads every slot shows a placeholder", () => {
  const view = visibleTape(items, [], true, now);
  assert.equal(view.shown.length, 4);
  assert.equal(view.hidden.length, 0);
});
