import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildRequests,
  classifySymbol,
  emptyHealth,
  enabledChain,
  mapSymbol,
  marketSourcesOrDefault,
  num,
  parseAlphaVantage,
  parseCoinGecko,
  parseFinnhub,
  parseNasdaq,
  parsePolygon,
  parseSource,
  parseStooq,
  parseTwelveData,
  parseYahoo,
  runChain,
  SourceError,
  statusError,
  type MarketSourceId,
  type SourceHealth,
} from "./market-sources.ts";

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "__fixtures__", "markets");
const fx = (name: string) => readFileSync(path.join(dir, name), "utf8");
const kind = (fn: () => unknown, expected: string) =>
  assert.throws(fn, (error: unknown) => error instanceof SourceError && error.kind === expected, `expected ${expected}`);

test("prefs: missing, junk and partial lists migrate safely", () => {
  const fresh = marketSourcesOrDefault(undefined);
  assert.deepEqual(fresh.map((s) => s.id), ["yahoo", "nasdaq", "stooq", "coingecko", "alphavantage", "finnhub", "twelvedata", "polygon"]);
  assert.deepEqual(fresh.filter((s) => s.enabled).map((s) => s.id), ["yahoo", "nasdaq", "stooq", "coingecko"]);
  const old = marketSourcesOrDefault([{ id: "stooq", enabled: true }, { id: "bogus", enabled: true }, { id: "stooq" }, "x", { id: "yahoo", enabled: false }]);
  assert.deepEqual(old.slice(0, 2), [{ id: "stooq", enabled: true }, { id: "yahoo", enabled: false }]);
  assert.equal(old.length, 8);
  assert.equal(old.find((s) => s.id === "polygon")?.enabled, false);
  assert.deepEqual(enabledChain([{ id: "yahoo", enabled: false }, { id: "nasdaq", enabled: false }, { id: "stooq", enabled: false }, { id: "coingecko", enabled: false }]), ["yahoo"]);
});

test("num parses Nasdaq-style strings", () => {
  assert.equal(num("$1,234.50"), 1234.5);
  assert.equal(num("-0.94%"), -0.94);
  assert.equal(num("+72.04"), 72.04);
  assert.equal(num("N/A"), null);
  assert.equal(num("--"), null);
});

test("symbol classes and per-provider mapping", () => {
  assert.equal(classifySymbol("^GSPC").cls, "index");
  assert.equal(classifySymbol("GC=F").cls, "future");
  assert.deepEqual(classifySymbol("EURUSD=X"), { cls: "fx", symbol: "EURUSD=X", base: "EUR", quote: "USD" });
  assert.deepEqual(classifySymbol("JPY=X"), { cls: "fx", symbol: "JPY=X", base: "USD", quote: "JPY" });
  assert.deepEqual(classifySymbol("BTC-USD"), { cls: "crypto", symbol: "BTC-USD", base: "BTC", quote: "USD" });
  assert.deepEqual(classifySymbol("2222.SR"), { cls: "equity", symbol: "2222.SR", ticker: "2222", suffix: "SR" });
  assert.equal(classifySymbol("BRK-B").cls, "equity");

  assert.equal(mapSymbol("stooq", "AAPL")?.code, "aapl.us");
  assert.equal(mapSymbol("stooq", "^GSPC")?.code, "^spx");
  assert.equal(mapSymbol("stooq", "CL=F")?.code, "cl.f");
  assert.equal(mapSymbol("stooq", "EURUSD=X")?.code, "eurusd");
  assert.equal(mapSymbol("stooq", "2222.SR"), null);
  assert.equal(mapSymbol("nasdaq", "^IXIC")?.code, "COMP");
  assert.equal(mapSymbol("nasdaq", "^GSPC"), null);
  assert.equal(mapSymbol("nasdaq", "BTC-USD"), null);
  assert.equal(mapSymbol("nasdaq", "BRK-B")?.code, "BRK.B");
  assert.equal(mapSymbol("coingecko", "BTC-USD")?.code, "bitcoin");
  assert.equal(mapSymbol("coingecko", "ETH-EUR")?.extra?.vs, "eur");
  assert.equal(mapSymbol("coingecko", "AAPL"), null);
  assert.equal(mapSymbol("alphavantage", "EURUSD=X")?.extra?.from, "EUR");
  assert.equal(mapSymbol("twelvedata", "BTC-USD")?.code, "BTC/USD");
  assert.equal(mapSymbol("polygon", "BTC-USD")?.code, "X:BTCUSD");
  assert.equal(mapSymbol("polygon", "^GSPC")?.code, "I:SPX");
  assert.equal(mapSymbol("finnhub", "^GSPC"), null);
});

test("requests keep keys out of URLs where the API allows headers", () => {
  const now = Date.UTC(2026, 9, 28);
  const fin = buildRequests(mapSymbol("finnhub", "AAPL")!, "1mo", "SECRETKEY", now)[0]!;
  assert.ok(!fin.url.includes("SECRETKEY"));
  assert.equal(fin.headers["X-Finnhub-Token"], "SECRETKEY");
  const poly = buildRequests(mapSymbol("polygon", "AAPL")!, "5d", "SECRETKEY", now)[0]!;
  assert.ok(!poly.url.includes("SECRETKEY") && poly.headers.Authorization === "Bearer SECRETKEY");
  const td = buildRequests(mapSymbol("twelvedata", "AAPL")!, "6mo", "SECRETKEY", now)[0]!;
  assert.ok(!td.url.includes("SECRETKEY") && td.url.includes("outputsize=130"));
  kind(() => buildRequests(mapSymbol("alphavantage", "IBM")!, "1mo", null, now), "no-key");
  const nas = buildRequests(mapSymbol("nasdaq", "AAPL")!, "1mo", null, now);
  assert.equal(nas.length, 2);
  assert.match(nas[1]!.url, /fromdate=2026-09-23&todate=2026-10-28/);
  assert.match(buildRequests(mapSymbol("stooq", "AAPL")!, "5d", null, now)[0]!.url, /s=aapl\.us&d1=20261017&d2=20261028&i=d/);
});

test("Yahoo: recorded chart and not-found", () => {
  const q = parseYahoo(fx("yahoo-aapl.json"), "AAPL", "5d");
  assert.equal(q.symbol, "AAPL");
  assert.equal(q.currency, "USD");
  assert.equal(q.price, 343.83);
  assert.ok(q.points.length >= 3);
  assert.equal(q.kind, "EQUITY");
  kind(() => parseYahoo(fx("yahoo-missing.json"), "ZZZZQX", "5d"), "not-found");
  kind(() => parseYahoo("<html>Will be right back</html>", "AAPL", "5d"), "blocked");
  kind(() => parseYahoo("", "AAPL", "5d"), "empty");
  kind(() => parseYahoo("{not json", "AAPL", "5d"), "malformed");
});

test("Nasdaq: recorded info + historical, index, missing symbol", () => {
  const q = parseNasdaq(fx("nasdaq-aapl-info.json"), fx("nasdaq-aapl-historical.json"), "AAPL", "1mo");
  assert.equal(q.price, 343.83);
  assert.equal(q.change, -3.27);
  assert.equal(q.changePct, -0.94);
  assert.ok(q.volume && q.volume > 1_000_000);
  assert.ok(q.points.length >= 5);
  assert.ok(q.points.every((p, i, a) => i === 0 || p.t > a[i - 1]!.t), "sorted ascending");
  const comp = parseNasdaq(fx("nasdaq-comp-info.json"), null, "^IXIC", "1mo");
  assert.equal(comp.price, 26549.85);
  assert.equal(comp.kind, "INDEX");
  assert.equal(comp.partial, true, "no history -> partial");
  kind(() => parseNasdaq(fx("nasdaq-missing.json"), null, "ZZZZQ", "1mo"), "not-found");
  // Broken history must not sink the quote.
  assert.equal(parseNasdaq(fx("nasdaq-aapl-info.json"), "<html>", "AAPL", "1mo").price, 343.83);
});

test("Stooq: CSV, no data, browser-check page", () => {
  const q = parseStooq(fx("stooq-aapl-synthetic.csv"), "AAPL", "USD", "5d");
  assert.equal(q.price, 343.83);
  assert.ok(Math.abs(q.change - (343.83 - 347.1)) < 1e-9);
  assert.equal(q.volume, 35714330);
  kind(() => parseStooq(fx("stooq-nodata-synthetic.csv"), "XYZ", null, "5d"), "not-found");
  kind(() => parseStooq(fx("stooq-challenge.html"), "AAPL", "USD", "5d"), "blocked");
  kind(() => parseStooq("Date,Foo\n1,2", "AAPL", "USD", "5d"), "malformed");
});

test("CoinGecko: recorded price + chart", () => {
  const mapped = mapSymbol("coingecko", "BTC-USD")!;
  const q = parseCoinGecko(fx("coingecko-btc-price.json"), fx("coingecko-btc-chart.json"), mapped, "BTC-USD", "5d");
  assert.ok(q.price > 1000);
  assert.equal(q.currency, "USD");
  assert.ok(q.points.length >= 4);
  assert.ok(Number.isFinite(q.changePct));
  assert.equal(q.kind, "CRYPTOCURRENCY");
  kind(() => parseCoinGecko("{}", null, mapped, "BTC-USD", "5d"), "not-found");
  kind(() => parseCoinGecko(JSON.stringify({ status: { error_code: 429, error_message: "Throttled" } }), null, mapped, "BTC-USD", "5d"), "rate-limit");
});

test("Alpha Vantage: recorded daily + FX, demo Information, Note rate limit", () => {
  const q = parseAlphaVantage(fx("alphavantage-ibm-daily.json"), "IBM", "USD", "1mo");
  assert.equal(q.price, 253.22);
  assert.ok(Math.abs(q.change - (253.22 - 250.25)) < 1e-9);
  assert.equal(q.volume, 3706461);
  const eur = parseAlphaVantage(fx("alphavantage-fx-eurusd.json"), "EURUSD=X", "USD", "1mo");
  assert.ok(eur.price > 0.5 && eur.price < 2);
  kind(() => parseAlphaVantage(fx("alphavantage-info.json"), "AAPL", "USD", "1mo"), "auth");
  kind(() => parseAlphaVantage(fx("alphavantage-note-synthetic.json"), "AAPL", "USD", "1mo"), "rate-limit");
  kind(() => parseAlphaVantage(JSON.stringify({ Information: "Thank you for using Alpha Vantage! Our standard API rate limit is 25 requests per day. Please subscribe to any of the premium plans." }), "AAPL", "USD", "1mo"), "rate-limit");
  kind(() => parseAlphaVantage(JSON.stringify({ "Error Message": "Invalid API call." }), "AAPL", "USD", "1mo"), "not-found");
});

test("Finnhub: quote is partial, unknown symbol, missing key", () => {
  const q = parseFinnhub(fx("finnhub-aapl-synthetic.json"), "AAPL", "1mo");
  assert.equal(q.price, 343.83);
  assert.equal(q.change, -3.27);
  assert.equal(q.partial, true);
  kind(() => parseFinnhub(fx("finnhub-unknown-synthetic.json"), "ZZZ", "1mo"), "not-found");
  kind(() => parseFinnhub(fx("finnhub-nokey.json"), "AAPL", "1mo"), "auth");
  kind(() => parseFinnhub(JSON.stringify({ error: "API limit reached. Please try again later." }), "AAPL", "1mo"), "rate-limit");
});

test("Twelve Data: recorded series, demo refusal, 429 credits", () => {
  const q = parseTwelveData(fx("twelvedata-aapl.json"), "AAPL", null, "1mo");
  assert.equal(q.currency, "USD");
  assert.ok(Math.abs(q.price - 343.82999) < 1e-6);
  assert.equal(q.exchange, "NASDAQ");
  kind(() => parseTwelveData(fx("twelvedata-error.json"), "MSFT", null, "1mo"), "auth");
  kind(() => parseTwelveData(fx("twelvedata-429-synthetic.json"), "MSFT", null, "1mo"), "rate-limit");
});

test("Polygon: aggregates, bad key, rate limit", () => {
  const q = parsePolygon(fx("polygon-aapl-synthetic.json"), "AAPL", "USD", "5d");
  assert.equal(q.price, 343.83);
  assert.equal(q.points.length, 3);
  kind(() => parsePolygon(fx("polygon-badkey.json"), "AAPL", "USD", "5d"), "auth");
  kind(() => parsePolygon(fx("polygon-429-synthetic.json"), "AAPL", "USD", "5d"), "rate-limit");
  kind(() => parsePolygon(JSON.stringify({ status: "OK", resultsCount: 0, results: [] }), "AAPL", "USD", "5d"), "empty");
});

test("statusError maps HTTP codes", () => {
  assert.equal(statusError("X", 429)?.kind, "rate-limit");
  assert.equal(statusError("X", 403)?.kind, "auth");
  assert.equal(statusError("X", 503)?.kind, "http");
  assert.equal(statusError("X", 200), null);
});

test("parseSource dispatches by provider", () => {
  assert.equal(parseSource(mapSymbol("yahoo", "AAPL")!, [fx("yahoo-aapl.json")], "AAPL", "5d").price, 343.83);
});

test("fallback: Yahoo fails -> Nasdaq serves; cooldown after rate limit; skips", async () => {
  const health = new Map<MarketSourceId, SourceHealth>();
  let clock = 1_000_000;
  const calls: string[] = [];
  const load = async (m: { id: MarketSourceId }) => {
    calls.push(m.id);
    if (m.id === "yahoo") throw new SourceError("rate-limit", "Yahoo rate limit (429)");
    if (m.id === "nasdaq") return parseNasdaq(fx("nasdaq-aapl-info.json"), fx("nasdaq-aapl-historical.json"), "AAPL", "1mo");
    throw new Error("should not reach");
  };
  const chain: MarketSourceId[] = ["yahoo", "alphavantage", "nasdaq", "stooq"];
  const first = await runChain({ symbol: "AAPL", range: "1mo", chain, load, health, hasKey: () => false, now: () => clock });
  assert.equal(first.source, "nasdaq");
  assert.equal(first.quote?.price, 343.83);
  assert.deepEqual(first.attempts.map((a) => [a.source, a.ok, a.skipped ?? a.kind]), [["yahoo", false, "rate-limit"], ["alphavantage", false, "no key saved"], ["nasdaq", true, undefined]]);
  assert.equal(health.get("yahoo")?.lastErrorKind, "rate-limit");
  assert.ok((health.get("nasdaq")?.lastOkAt ?? 0) > 0);
  // Within the cooldown Yahoo is skipped without a call.
  calls.length = 0;
  clock += 10_000;
  const second = await runChain({ symbol: "AAPL", range: "1mo", chain, load, health, hasKey: () => false, now: () => clock });
  assert.equal(second.source, "nasdaq");
  assert.deepEqual(calls, ["nasdaq"]);
  assert.match(second.attempts[0]!.skipped ?? "", /cooling down/);
  // Unmapped symbols skip sources; nothing covers -> clear error.
  const none = await runChain({ symbol: "2222.SR", range: "1mo", chain: ["nasdaq", "stooq", "coingecko"], load, health: new Map(), hasKey: () => false });
  assert.equal(none.quote, null);
  assert.match(none.quote === null ? none.error : "", /No enabled source covers 2222\.SR/);
  assert.deepEqual(emptyHealth().ok, 0);
});

test("fallback: malformed / empty data moves on", async () => {
  const load = async (m: { id: MarketSourceId }) => {
    if (m.id === "yahoo") return parseYahoo('{"chart":{"result":[{"meta":{},"timestamp":[],"indicators":{"quote":[{}]}}]}}', "AAPL", "5d");
    return parseStooq(fx("stooq-aapl-synthetic.csv"), "AAPL", "USD", "5d");
  };
  const result = await runChain({ symbol: "AAPL", range: "5d", chain: ["yahoo", "stooq"], load, health: new Map(), hasKey: () => false });
  assert.equal(result.source, "stooq");
  assert.equal(result.attempts[0]!.kind, "empty");
});
