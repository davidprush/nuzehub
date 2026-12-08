import { visibleTape } from "@/lib/desk/market-tape";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Area, AreaChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Brain, ChevronLeft, ChevronRight, Lightbulb, NotebookPen, RefreshCw } from "lucide-react";
import { useBrain } from "@/lib/brain/store";
import { askTask } from "@/lib/desk/ai";
import { rankStories } from "@/lib/desk/rank";
import { searchSymbols } from "@/lib/desk/server-fns";
import { useDesk } from "@/lib/desk/store";
import { MARKET_TAPE, SYMBOL_PATTERN } from "@/lib/desk/defaults";
import { compactVolume, money, pct } from "@/lib/desk/time";
import { xSearchUrl } from "@/lib/desk/x";
import type { Quote, RangeKey, Story, SymbolHit, SymbolPart, SymbolView, SymbolViewMode } from "@/lib/desk/types";
import { Markdown } from "@/components/desk/markdown";
import { Button, Chip, Empty, Panel, TextInput } from "@/components/desk/ui";
import { Section, SectionStack } from "@/components/desk/sections";
import { useTape } from "@/components/desk/data";
import { ShareButton } from "@/components/desk/share";
import { useNavLanding } from "@/components/hud/use-nav-landing";
import { sourceLabel } from "@/lib/desk/market-sources";

const RANGES: { id: RangeKey; label: string }[] = [
  { id: "5d", label: "5 days" },
  { id: "1mo", label: "1 month" },
  { id: "6mo", label: "6 months" },
];

const SERIES_COLORS = [
  "#0969da",
  "#1a7f37",
  "#9a6700",
  "#cf222e",
  "#8250df",
  "#bc4c00",
  "#1b7c83",
  "#bf3989",
  "#0550ae",
  "#116329",
  "#4d2d00",
  "#a40e26",
  "#6639ba",
  "#953800",
  "#0e4d6c",
  "#6e7781",
  "#218bff",
  "#2da44e",
  "#d4a72c",
  "#ff8182",
];

const SYMBOL_LIMIT = 20;

const SYMBOL_PARTS: { id: SymbolPart; label: string }[] = [
  { id: "name", label: "Name" },
  { id: "price", label: "Price" },
  { id: "change", label: "Change" },
  { id: "bar", label: "Move" },
  { id: "volume", label: "Volume" },
  { id: "chart", label: "Chart" },
  { id: "sector", label: "Sector" },
  { id: "scope", label: "Profile" },
  { id: "actions", label: "Actions" },
];

const SYMBOL_FULL: Record<SymbolPart, boolean> = {
  name: true,
  price: true,
  change: true,
  bar: true,
  volume: true,
  chart: true,
  sector: true,
  scope: true,
  actions: true,
};

const SYMBOL_PRESETS: Record<Exclude<SymbolViewMode, "custom">, Record<SymbolPart, boolean>> = {
  compact: {
    name: false,
    price: true,
    change: true,
    bar: false,
    volume: false,
    chart: false,
    sector: false,
    scope: false,
    actions: true,
  },
  standard: SYMBOL_FULL,
  detail: SYMBOL_FULL,
};

function symbolViewOf(saved: SymbolView | undefined): SymbolView {
  const mode: SymbolViewMode =
    saved?.mode === "compact" || saved?.mode === "standard" || saved?.mode === "detail" || saved?.mode === "custom" ? saved.mode : "standard";
  if (mode !== "custom") return { mode, parts: { ...SYMBOL_PRESETS[mode] } };
  const parts = { ...SYMBOL_FULL };
  for (const part of SYMBOL_PARTS) {
    if (typeof saved?.parts?.[part.id] === "boolean") parts[part.id] = saved.parts[part.id];
  }
  return { mode, parts };
}

function symbolModeFor(parts: Record<SymbolPart, boolean>, current: SymbolViewMode): SymbolViewMode {
  if (SYMBOL_PARTS.every((part) => SYMBOL_PRESETS.compact[part.id] === parts[part.id])) return "compact";
  if (SYMBOL_PARTS.every((part) => SYMBOL_FULL[part.id] === parts[part.id])) return current === "detail" ? "detail" : "standard";
  return "custom";
}

function symbolLayout(view: SymbolView): "compact" | "standard" | "detail" {
  if (view.mode !== "custom") return view.mode;
  if (!view.parts.chart && !view.parts.scope && !view.parts.sector && !view.parts.bar) return "compact";
  return "standard";
}

function tapeDigits(quote: Quote | undefined): number {
  const hint = quote?.priceHint;
  if (hint == null || !Number.isFinite(hint)) return 2;
  return Math.min(4, Math.max(2, Math.round(hint)));
}

function tapeFigure(n: number, digits: number, signed = false): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(n);
}

function tapePercent(n: number): string {
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: "exceptZero",
  }).format(n);
  return `(${formatted}%)`;
}

function SymbolIcon({
  label,
  pressed = false,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className="hud-btn hud-btn--quiet hud-btn--icon hud-btn--sm"
    >
      {children}
    </button>
  );
}

export function Markets({
  quotes,
  stories,
  status,
  error,
  range,
  setRange,
  reload,
}: {
  quotes: Quote[];
  stories: Story[];
  status: "loading" | "ready" | "error";
  error: string | null;
  range: RangeKey;
  setRange: (range: RangeKey) => void;
  reload: () => void;
}) {
  const tape = useTape(range);
  const watchlist = useDesk((s) => s.watchlist);
  const marketPins = useDesk((s) => s.marketPins) ?? [];
  const addSymbol = useDesk((s) => s.addSymbol);
  const removeSymbol = useDesk((s) => s.removeSymbol);
  const pinSymbol = useDesk((s) => s.pinSymbol);
  const unpinSymbol = useDesk((s) => s.unpinSymbol);
  const alerts = useDesk((s) => s.alerts);
  const addAlert = useDesk((s) => s.addAlert);
  const removeAlert = useDesk((s) => s.removeAlert);
  const prefs = useDesk((s) => s.prefs);
  const newsVotes = useDesk((s) => s.newsVotes) ?? [];
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const quoteNotes = useDesk((s) => s.quoteNotes) ?? [];
  const addQuoteNote = useDesk((s) => s.addQuoteNote);
  const removeQuoteNote = useDesk((s) => s.removeQuoteNote);
  const ideas = useDesk((s) => s.ideas);
  const addIdea = useDesk((s) => s.addIdea);
  const removeIdea = useDesk((s) => s.removeIdea);
  const toggleSaveIdea = useDesk((s) => s.toggleSaveIdea);
  const brainNotes = useBrain((s) => s.notes);
  const xAccount = useDesk((s) => s.xAccount);
  const capture = useBrain((s) => s.capture);
  const removeNote = useBrain((s) => s.removeNote);
  const [symbol, setSymbol] = useState("");
  const [symbolError, setSymbolError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<SymbolHit[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [activeHit, setActiveHit] = useState(0);
  const [selected, setSelected] = useState(watchlist[0] ?? "");
  const [chartMode, setChartMode] = useState<"one" | "all">("one");
  const [explain, setExplain] = useState("");
  const [explainError, setExplainError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [newsText, setNewsText] = useState("");
  const [newsError, setNewsError] = useState<string | null>(null);
  const [newsPending, setNewsPending] = useState(false);
  const [alertPrice, setAlertPrice] = useState("");
  const [direction, setDirection] = useState<"above" | "below">("below");
  const tapeRef = useRef<HTMLElement>(null);

  const ordered = useMemo(() => {
    const pinned = marketPins.filter((item) => watchlist.includes(item));
    return [...pinned, ...watchlist.filter((item) => !pinned.includes(item))];
  }, [marketPins, watchlist]);

  useEffect(() => {
    if (ordered.includes(selected) || MARKET_TAPE.some((item) => item.symbol === selected)) return;
    setSelected(ordered[0] ?? "");
  }, [ordered, selected]);

  function revealTape(index: number) {
    const node = tapeRef.current;
    if (!node) return;
    const item = node.querySelectorAll("li")[index] as HTMLElement | undefined;
    if (!item) return;
    const left = item.getBoundingClientRect().left - node.getBoundingClientRect().left + node.scrollLeft;
    const max = Math.max(0, node.scrollWidth - node.clientWidth);
    node.scrollLeft = Math.max(0, Math.min(left, max));
  }

  const tapeView = visibleTape(MARKET_TAPE, tape.quotes, tape.status === "loading");
  const tapeItems = tapeView.shown.map((entry) => entry.item);
  function stepTape(dir: -1 | 1) {
    const current = tapeItems.findIndex((item) => item.symbol === selected);
    const next = current < 0 ? (dir > 0 ? 0 : tapeItems.length - 1) : current + dir;
    if (next < 0 || next >= tapeItems.length) return;
    setSelected(tapeItems[next]!.symbol);
    setChartMode("one");
    revealTape(next);
  }

  const tapeIndex = MARKET_TAPE.findIndex((item) => item.symbol === selected);
  const quote =
    quotes.find((item) => item.symbol === selected && !item.error) ??
    (tapeIndex >= 0 && tape.quotes[tapeIndex] && !tape.quotes[tapeIndex].error ? tape.quotes[tapeIndex] : undefined);
  useNavLanding("markets", (intent) => {
    if (intent.view !== "markets") return false;
    const symbol = intent.symbol.toUpperCase();
    const known = ordered.find((item) => item.toUpperCase() === symbol) ?? MARKET_TAPE.find((item) => item.symbol.toUpperCase() === symbol)?.symbol ?? intent.symbol;
    setSelected(known);
    setChartMode("one");
    const tapeAt = tapeItems.findIndex((item) => item.symbol === known);
    if (tapeAt >= 0) window.requestAnimationFrame(() => revealTape(tapeAt));
    return { key: "markets:chart", extra: [`markets:card:${known}`] };
  });

  const maxAbs = Math.max(1, ...quotes.filter((item) => !item.error).map((item) => Math.abs(item.changePct)));
  const headlines = useMemo(() => rankStories(stories, prefs, "7", Date.now(), newsVotes).slice(0, 14), [stories, prefs, newsVotes]);
  const view = symbolViewOf(prefs.symbolView);
  const layout = symbolLayout(view);
  function setSymbolView(next: SymbolView) {
    patchPrefs({ symbolView: next });
  }
  const hits = useMemo(() => {
    return alerts.flatMap((alert) => {
      const row = quotes.find((item) => item.symbol === alert.symbol && !item.error);
      if (!row) return [];
      const hit = alert.direction === "above" ? row.price >= alert.price : row.price <= alert.price;
      return hit ? [`${alert.symbol} is ${alert.direction} ${alert.price}`] : [];
    });
  }, [alerts, quotes]);

  const chartData =
    quote?.points.map((point) => ({
      label: new Date(point.t).toLocaleDateString(undefined, {
        month: "short",
        day: range === "6mo" ? undefined : "numeric",
      }),
      close: point.close,
    })) ?? [];
  const overlay = useMemo(() => indexedOverlay(quotes, ordered, range), [quotes, ordered, range]);

  useEffect(() => {
    const query = symbol.trim();
    if (query.length < 1) {
      setSuggestions([]);
      setSuggestOpen(false);
      return;
    }
    let cancel = false;
    const timer = setTimeout(() => {
      void searchSymbols({ data: { query } })
        .then((res) => {
          if (cancel) return;
          setSuggestions(res.hits);
          setActiveHit(0);
          setSuggestOpen(res.hits.length > 0);
        })
        .catch(() => {
          if (!cancel) setSuggestions([]);
        });
    }, 180);
    return () => {
      cancel = true;
      clearTimeout(timer);
    };
  }, [symbol]);

  function commitSymbol(raw: string) {
    const next = raw.trim().toUpperCase();
    if (!SYMBOL_PATTERN.test(next)) {
      setSymbolError("Use a symbol like AAPL, BTC-USD, or GC=F.");
      return;
    }
    if (watchlist.includes(next)) {
      setSymbolError(`${next} is already on the list.`);
      return;
    }
    if (watchlist.length >= SYMBOL_LIMIT) {
      setSymbolError("Twenty symbols is the limit.");
      return;
    }
    const ok = addSymbol(next);
    setSymbolError(ok ? null : "That symbol could not be added.");
    if (ok) {
      setSymbol("");
      setSuggestions([]);
      setSuggestOpen(false);
    }
  }

  function chooseSuggestion(hit: SymbolHit) {
    setSuggestOpen(false);
    commitSymbol(hit.symbol);
  }

  async function explainMove() {
    if (!quote) return;
    setPending(true);
    setExplainError(null);
    const result = await askTask(
      prefs,
      "markets",
      [
        `Symbol: ${quote.symbol}`,
        `Name: ${quote.name || "unknown"}`,
        `Sector: ${[quote.sector, quote.industry].filter(Boolean).join(" · ") || "unknown"}`,
        `Scope: ${quote.scope || "unknown"}`,
        `Last: ${quote.price} ${quote.currency}`,
        `Day change: ${quote.change.toFixed(2)} (${pct(quote.changePct)})`,
        `Volume: ${quote.volume ?? "unknown"}`,
      ].join("\n"),
    );
    setPending(false);
    if (!result.ok) {
      setExplainError(result.error);
      return;
    }
    setExplain(result.text);
  }

  async function readNews() {
    const rows = ordered
      .map((item) => quotes.find((row) => row.symbol === item && !row.error))
      .filter((row): row is Quote => Boolean(row));
    if (rows.length === 0 || headlines.length === 0) return;
    setNewsPending(true);
    setNewsError(null);
    const result = await askTask(
      prefs,
      "marketsNews",
      [
        "Symbols:",
        ...rows.map(
          (row) =>
            `- ${row.symbol} ${row.name || ""} (${[row.sector, row.industry].filter(Boolean).join(" · ") || row.kind || "unknown"}): ${row.price} ${row.currency}, ${pct(row.changePct)}. ${row.scope || ""}`.trim(),
        ),
        "Headlines already loaded on the News page:",
        ...headlines.map(
          (story) => `- ${story.title} (${story.sourceName}). ${story.summary.slice(0, 180)} ${story.url}`,
        ),
      ].join("\n"),
    );
    setNewsPending(false);
    if (!result.ok) {
      setNewsError(result.error);
      return;
    }
    setNewsText(result.text);
  }

  function sendBrief(row: Quote) {
    const url = quoteLink(row.symbol);
    if (quoteNotes.some((item) => item.url === url)) {
      removeQuoteNote(url);
      return;
    }
    addQuoteNote({
      id: row.symbol,
      title: row.name ? `${row.symbol} · ${row.name}` : row.symbol,
      url,
      source: "Markets",
      text: quoteSnapshot(row),
      at: new Date().toISOString(),
    });
  }

  function sendIdeas(row: Quote) {
    const url = quoteLink(row.symbol);
    const existing = ideas.find((item) => item.sourceUrl === url);
    if (existing) {
      removeIdea(existing.id);
      return;
    }
    const id = addIdea({
      kind: "blog",
      title: row.name ? `${row.symbol} · ${row.name}` : row.symbol,
      body: `${quoteSnapshot(row)}\n\n${url}`,
      sourceUrl: url,
    });
    toggleSaveIdea(id);
  }

  function sendBrain(row: Quote) {
    const url = quoteLink(row.symbol);
    const existing = brainNotes.find((item) => item.url === url && item.sourceTag === "quote");
    if (existing) {
      removeNote(existing.id);
      return;
    }
    void capture({
      title: row.name ? `${row.symbol} · ${row.name}` : row.symbol,
      body: `${quoteSnapshot(row)}\n\n${url}`,
      url,
      sourceKind: "url",
      sourceTag: "quote",
      para: "resources",
      tags: [row.sector, row.industry].filter((item): item is string => Boolean(item)),
    });
  }

  return (
    <div className="grid min-w-0 max-w-full gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">Public quotes</p>
          <h1 className="text-2xl font-semibold tracking-tight">Markets</h1>
        </div>
        <Button
          tone="ghost"
          onClick={() => {
            reload();
            tape.reload();
          }}
          disabled={status === "loading" || tape.status === "loading"}
        >
          <RefreshCw className="size-4" />
          {status === "loading" || tape.status === "loading" ? "Loading" : "Refresh"}
        </Button>
      </div>
      <SectionStack page="markets" reorder={false}>
      <Section id="tape" label="Ticker">
      {/* 1.2.11 fix 11: arrows sit in a header row (not a cramped side column); tiles flex so no grid cell is left empty;
          zero, failed or stale quotes are left out and named below. */}
      <div className="flex w-full min-w-0 max-w-full flex-col overflow-hidden rounded-md border border-line bg-surface" data-market-tape>
        <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1">
          <span className="font-mono text-[10px] tracking-[0.14em] text-muted uppercase">Principal markets</span>
          <div className="flex items-center gap-1" data-tape-arrows>
          <button
            type="button"
            aria-label="Previous market"
            title="Previous market"
            disabled={tapeItems.findIndex((item) => item.symbol === selected) <= 0}
            onClick={() => stepTape(-1)}
            className="hud-btn hud-btn--quiet hud-btn--icon size-7"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Next market"
            title="Next market"
            disabled={tapeItems.findIndex((item) => item.symbol === selected) === tapeItems.length - 1}
            onClick={() => stepTape(1)}
            className="hud-btn hud-btn--quiet hud-btn--icon size-7"
          >
            <ChevronRight className="size-4" />
          </button>
          </div>
        </div>
        <nav ref={tapeRef} className="min-w-0" aria-label="Principal markets">
          <ul className="-mr-px -mb-px flex w-full flex-wrap">
          {tapeView.shown.map(({ item, row }) => {
            const live = row && !row.error ? row : null;
            const digits = tapeDigits(live ?? undefined);
            const up = (live?.change ?? 0) >= 0;
            const active = selected === item.symbol;
            return (
              <li key={item.symbol} className="min-w-[9.5rem] flex-1 basis-[9.5rem] border-r border-b border-line" data-tape-tile>
                <button
                  type="button"
                  onClick={() => {
                    setSelected(item.symbol);
                    setChartMode("one");
                  }}
                  className={`hud-tile flex w-full flex-wrap items-baseline gap-x-2 border-b-2 px-3 py-2 text-left text-[12px] leading-5 ${active ? "border-accent" : "border-transparent"}`}
                  aria-pressed={active}
                >
                  <span className="font-mono text-[11px] font-medium tracking-[0.06em] text-fg uppercase">{item.label}</span>
                  {live ? (
                    <>
                      <span className="text-fg tabular-nums">{tapeFigure(live.price, digits)}</span>
                      <span className={`tabular-nums ${up ? "text-up" : "text-down"}`}>
                        {tapeFigure(live.change, digits, true)} {tapePercent(live.changePct)}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">{tape.status === "loading" ? "…" : "—"}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        </nav>
      </div>
      {tapeView.hidden.length ? (
        <p className="text-xs text-muted" data-tape-hidden>
          Not shown (no current price): {tapeView.hidden.join(", ")}.
        </p>
      ) : null}
      {tape.error ? <p className="text-sm text-down">{tape.error}</p> : null}
      {hits.length > 0 ? (
        <p className="rounded-xl border border-line bg-surface px-3 py-2 text-sm text-accent">{hits.join(" · ")}</p>
      ) : null}
      {error ? <p className="text-sm text-down">{error}</p> : null}
      </Section>
      <Section id="ranges" label="Symbol view">
      {prefs.showSymbolLayout !== true ? (
        <div className="flex justify-end">
          <Button tone="quiet" onClick={() => patchPrefs({ showSymbolLayout: true })}>
            Show symbol view
          </Button>
        </div>
      ) : (
        <Panel
          title="Symbol view"
          action={
            <Button tone="quiet" onClick={() => patchPrefs({ showSymbolLayout: false })}>
              Hide
            </Button>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ["compact", "Compact"],
                ["standard", "Standard"],
                ["detail", "Detail"],
              ] as const
            ).map(([id, label]) => (
              <Chip key={id} active={view.mode === id} onClick={() => setSymbolView({ mode: id, parts: { ...SYMBOL_PRESETS[id] } })}>
                {label}
              </Chip>
            ))}
            {view.mode === "custom" ? <Chip active>Custom</Chip> : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {SYMBOL_PARTS.map((part) => (
              <Chip
                kind="checkbox"
                key={part.id}
                active={view.parts[part.id]}
                onClick={() => {
                  const parts = { ...view.parts, [part.id]: !view.parts[part.id] };
                  setSymbolView({ mode: symbolModeFor(parts, view.mode), parts });
                }}
              >
                {part.label}
              </Chip>
            ))}
          </div>
          <p className="mt-3 text-sm text-muted">
            {layout === "compact"
              ? "Compact keeps the price and the change so more symbols fit."
              : layout === "detail"
                ? "Detail opens the profile and the chart in a single column."
                : "Choose the parts of each symbol. Fewer parts fit more symbols."}
          </p>
        </Panel>
      )}
      </Section>
      <Section id="cards" label="Symbols">
      <div className={layout === "compact" ? "grid min-w-0 gap-2 @min-[40rem]:grid-cols-2 @min-[64rem]:grid-cols-3 @min-[80rem]:grid-cols-4" : layout === "detail" ? "grid min-w-0 gap-4" : "grid min-w-0 gap-3 @min-[40rem]:grid-cols-2 @min-[64rem]:grid-cols-3"}>
        {ordered.map((item) => {
          const row = quotes.find((quoteRow) => quoteRow.symbol === item);
          const active = item === selected;
          const pinned = marketPins.includes(item);
          const categories = [row?.sector, row?.industry].filter(Boolean).join(" · ");
          return (
            <div
              key={item}
              data-nav-target={`markets:card:${item}`}
              data-selected={active ? "" : undefined}
              className={`hud-card min-w-0 overflow-hidden text-left ${layout === "compact" ? "p-2" : "p-2.5"} ${active ? "!border-accent shadow-[inset_2px_0_0_var(--color-accent)]" : ""}`}
            >
              <div className="flex min-w-0 items-start justify-between gap-2">
                <button type="button" onClick={() => setSelected(item)} className="hud-row min-h-7 min-w-0 flex-1 truncate !border-0 !px-1 !py-0 font-mono text-[12px] font-semibold tracking-[0.06em] text-fg">
                  {item}
                </button>
                <div className="flex items-center">
                  <button
                    type="button"
                    aria-label={pinned ? `Unpin ${item}` : `Pin ${item} to the top`}
                    aria-pressed={pinned}
                    className="hud-btn hud-btn--quiet hud-btn--sm"
                    onClick={() => (pinned ? unpinSymbol(item) : pinSymbol(item))}
                  >
                    {pinned ? "Unpin" : "Pin"}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${item}`}
                    className="hud-btn hud-btn--quiet hud-btn--danger hud-btn--sm"
                    onClick={() => removeSymbol(item)}
                  >
                    Remove
                  </button>
                </div>
              </div>
              <button type="button" onClick={() => setSelected(item)} className="hud-row !border-0 !px-1 !py-1">
                {view.parts.name && row?.name ? <p className="truncate text-xs text-muted">{row.name}</p> : null}
                {row?.error ? (
                  <p className="mt-2 text-sm text-down">{row.error}</p>
                ) : row ? (
                  <>
                    {view.parts.price ? <p className="hud-figure mt-1.5 text-fg">{money(row.price, row.currency)}</p> : null}
                    {view.parts.change ? <p className={`mt-0.5 font-mono text-[11.5px] tabular-nums ${row.changePct >= 0 ? "text-up" : "text-down"}`}>{pct(row.changePct)}</p> : null}
                    {view.parts.bar ? (
                      <div className="mt-2 h-1 bg-surface-2">
                        <div
                          className={`h-1 ${row.changePct >= 0 ? "bg-up" : "bg-down"}`}
                          style={{ width: `${Math.max(8, (Math.abs(row.changePct) / maxAbs) * 100)}%` }}
                        />
                      </div>
                    ) : null}
                    {view.parts.volume ? <p className="mt-2 text-xs text-muted">Vol {compactVolume(row.volume)}</p> : null}
                    {row.source ? <SourceTag quote={row} className="mt-1 block" /> : null}
                    {view.parts.chart && row.points.length > 1 ? <Sparkline points={row.points} up={row.changePct >= 0} /> : null}
                    {view.parts.sector && categories ? <p className="mt-1 text-xs text-muted">{categories}</p> : null}
                    {view.parts.scope && row.scope ? (
                      <p className={`mt-1 text-xs leading-relaxed text-muted ${layout === "detail" ? "" : "line-clamp-3"}`}>{row.scope}</p>
                    ) : null}
                  </>
                ) : (
                  <p className="mt-2 text-sm text-muted">Waiting for a price.</p>
                )}
              </button>
              {view.parts.actions && row && !row.error ? (
                <div className="mt-2 flex items-center justify-end gap-1">
                  <SymbolIcon label={quoteNotes.some((note) => note.url === quoteLink(row.symbol)) ? "In brief" : "Add to brief"} pressed={quoteNotes.some((note) => note.url === quoteLink(row.symbol))} onClick={() => sendBrief(row)}>
                    <NotebookPen className={`size-4 ${quoteNotes.some((note) => note.url === quoteLink(row.symbol)) ? "fill-current" : ""}`} />
                  </SymbolIcon>
                  <SymbolIcon label={ideas.some((idea) => idea.sourceUrl === quoteLink(row.symbol)) ? "In ideas" : "Add to ideas"} pressed={ideas.some((idea) => idea.sourceUrl === quoteLink(row.symbol))} onClick={() => sendIdeas(row)}>
                    <Lightbulb className={`size-4 ${ideas.some((idea) => idea.sourceUrl === quoteLink(row.symbol)) ? "fill-current" : ""}`} />
                  </SymbolIcon>
                  <SymbolIcon
                    label={brainNotes.some((note) => note.url === quoteLink(row.symbol) && note.sourceTag === "quote") ? "In brain" : "Add to brain"}
                    pressed={brainNotes.some((note) => note.url === quoteLink(row.symbol) && note.sourceTag === "quote")}
                    onClick={() => sendBrain(row)}
                  >
                    <Brain className={`size-4 ${brainNotes.some((note) => note.url === quoteLink(row.symbol) && note.sourceTag === "quote") ? "fill-current" : ""}`} />
                  </SymbolIcon>
                  {xAccount ? (
                    <button
                      type="button"
                      aria-label={`Search $${row.symbol} on X`}
                      title={`$${row.symbol} on X`}
                      className="hud-btn hud-btn--quiet hud-btn--icon hud-btn--sm"
                      onClick={() => window.open(xSearchUrl(`$${row.symbol}`), "_blank", "noopener,noreferrer")}
                    >
                      X
                    </button>
                  ) : null}
                  <ShareButton
                    appearance="icon"
                    label="Share"
                    getPayload={() => ({
                      title: row.name ? `${row.symbol} · ${row.name}` : row.symbol,
                      text: quoteSnapshot(row),
                      url: quoteLink(row.symbol),
                    })}
                  />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      </Section>
      <Section id="add" label="Add a symbol">
      <form
        className="flex flex-wrap items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          commitSymbol(symbol);
        }}
      >
        <div className="relative max-w-xs flex-1">
          <TextInput
            aria-label="Add symbol"
            aria-autocomplete="list"
            aria-expanded={suggestOpen}
            role="combobox"
            autoComplete="off"
            value={symbol}
            onChange={(event) => setSymbol(event.target.value)}
            onFocus={() => {
              if (suggestions.length > 0) setSuggestOpen(true);
            }}
            onBlur={() => {
              window.setTimeout(() => setSuggestOpen(false), 120);
            }}
            onKeyDown={(event) => {
              if (!suggestOpen || suggestions.length === 0) return;
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveHit((index) => (index + 1) % suggestions.length);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveHit((index) => (index - 1 + suggestions.length) % suggestions.length);
              } else if (event.key === "Escape") {
                setSuggestOpen(false);
              } else if (event.key === "Enter" && suggestions[activeHit]) {
                event.preventDefault();
                chooseSuggestion(suggestions[activeHit]);
              }
            }}
            placeholder="Add a symbol"
          />
          {suggestOpen && suggestions.length > 0 ? (
            <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-line bg-surface shadow-panel" role="listbox">
              {suggestions.map((hit, index) => (
                <li key={hit.symbol}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === activeHit}
                    className={`flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2 ${index === activeHit ? "bg-surface-2" : ""}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      chooseSuggestion(hit);
                    }}
                  >
                    <span>
                      <span className="font-medium">{hit.symbol}</span>
                      <span className="text-muted"> {hit.name}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted">{[hit.kind, hit.exchange].filter(Boolean).join(" · ")}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <Button tone="solid" type="submit">
          Add
        </Button>
        <p className="pt-2 text-xs text-muted">
          {watchlist.length} of {SYMBOL_LIMIT}
        </p>
      </form>
      {symbolError ? <p className="text-sm text-down">{symbolError}</p> : null}
      </Section>
      <Section id="chart" label="Chart">
      <div data-nav-target="markets:chart" data-chart-symbol={chartMode === "one" ? quote?.symbol ?? selected : ""} className="rounded-[2px]">
      <Panel
        title={chartMode === "all" ? "All symbols" : quote?.name ? `${quote.symbol} · ${quote.name}` : quote?.symbol || "Chart"}
        kicker={chartMode === "all" ? "Percent change from the first close in this range" : "Daily closes"}
        action={chartMode === "one" && quote ? <SourceTag quote={quote} /> : chartMode === "all" ? <SourceSummary quotes={quotes} /> : null}
      >
        {chartMode === "one" && quote ? (
          <p className="mb-3 text-xs text-muted">
            {[quote.sector, quote.industry, quote.exchange].filter(Boolean).join(" · ") || "Profile loads with the quote."}
          </p>
        ) : null}
        {chartMode === "one" && quote?.scope ? <p className="mb-3 text-sm leading-relaxed text-muted">{quote.scope}</p> : null}
        <div data-chart-controls className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line/60 pb-2.5">
          <div role="radiogroup" aria-label="Time range" className="flex flex-wrap gap-2">
            {RANGES.map((item) => (
              <Chip key={item.id} active={range === item.id} onClick={() => setRange(item.id)}>
                {item.label}
              </Chip>
            ))}
          </div>
          <span aria-hidden className="h-4 w-px bg-line" />
          <div role="radiogroup" aria-label="Chart" className="flex flex-wrap gap-2">
            <Chip active={chartMode === "one"} onClick={() => setChartMode("one")}>
              This symbol
            </Chip>
            <Chip active={chartMode === "all"} onClick={() => setChartMode("all")}>
              All symbols
            </Chip>
          </div>
        </div>
        {chartMode === "all" ? (
          overlay.rows.length < 2 ? (
            <Empty>{status === "loading" ? "Loading the series." : "Not enough prices to overlay yet."}</Empty>
          ) : (
            <>
              <div className="h-80 min-w-0 max-w-full overflow-hidden">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <LineChart data={overlay.rows}>
                    <XAxis dataKey="label" tick={{ fill: "var(--color-muted)", fontSize: 12 }} axisLine={false} tickLine={false} minTickGap={28} />
                    <YAxis
                      domain={["auto", "auto"]}
                      tick={{ fill: "var(--color-muted)", fontSize: 12 }}
                      axisLine={false}
                      tickLine={false}
                      width={56}
                      tickFormatter={(value) => `${Number(value).toFixed(0)}%`}
                    />
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload?.length) return null;
                        return (
                          <div className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg">
                            <div className="text-muted">{label}</div>
                            {payload.map((item) => (
                              <div key={String(item.name ?? item.dataKey)} style={{ color: item.color }}>
                                {String(item.name ?? item.dataKey)} {typeof item.value === "number" ? `${item.value.toFixed(1)}%` : ""}
                              </div>
                            ))}
                          </div>
                        );
                      }}
                    />
                    {overlay.symbols.map((item, index) => (
                      <Line
                        key={item}
                        type="monotone"
                        dataKey={item}
                        stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
                        dot={false}
                        strokeWidth={1.75}
                        connectNulls
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1">
                {overlay.symbols.map((item, index) => (
                  <button
                    key={item}
                    type="button"
                    className="hud-btn hud-btn--quiet hud-btn--sm gap-1"
                    onClick={() => {
                      setSelected(item);
                      setChartMode("one");
                    }}
                  >
                    <span className="inline-block size-2 rounded-full" style={{ background: SERIES_COLORS[index % SERIES_COLORS.length] }} />
                    {item}
                  </button>
                ))}
              </div>
            </>
          )
        ) : chartData.length < 2 ? (
          <Empty>{status === "loading" ? "Loading the series." : "No chart for this symbol yet."}</Empty>
        ) : (
          <div className="h-64 min-w-0 max-w-full overflow-hidden">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart data={chartData}>
                <XAxis dataKey="label" tick={{ fill: "var(--color-muted)", fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis
                  domain={["auto", "auto"]}
                  tick={{ fill: "var(--color-muted)", fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  width={72}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    const value = payload[0]?.value;
                    return (
                      <div className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg">
                        <div className="text-muted">{label}</div>
                        <div>{typeof value === "number" ? value.toFixed(2) : ""}</div>
                      </div>
                    );
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="close"
                  stroke="var(--color-accent)"
                  fill="var(--color-accent)"
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
        <div className="mt-3">
          <Button tone="ghost" onClick={() => void explainMove()} disabled={!quote || pending}>
            {pending ? "Asking your model…" : "Explain the move"}
          </Button>
        </div>
        {explainError ? <p className="mt-2 text-sm text-down">{explainError}</p> : null}
        {explain ? <div className="mt-3"><Markdown text={explain} /></div> : null}
      </Panel>
      </div>
      </Section>
      <Section id="news" label="News and these prices">
      <Panel title="News and these prices" kicker="Only articles already loaded on News">
        <p className="text-sm text-muted">
          Asks your model which of those stories could have moved a symbol, and which moves have no story here.
        </p>
        <div className="mt-3">
          <Button tone="ghost" onClick={() => void readNews()} disabled={newsPending || headlines.length === 0 || quotes.every((row) => row.error)}>
            {newsPending ? "Reading…" : "Check against the news"}
          </Button>
        </div>
        {headlines.length === 0 ? <p className="mt-2 text-sm text-muted">No recent articles are loaded yet.</p> : null}
        {newsError ? <p className="mt-2 text-sm text-down">{newsError}</p> : null}
        {newsText ? <div className="mt-3"><Markdown text={newsText} /></div> : null}
      </Panel>
      </Section>
      <Section id="notes" label="Alerts and holdings">
      <div className="grid gap-4 @min-[64rem]:grid-cols-2">
        <Panel title="Local alerts">
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const price = Number(alertPrice);
              if (!selected || !Number.isFinite(price)) return;
              addAlert({ symbol: selected, direction, price });
              setAlertPrice("");
            }}
          >
            <p className="text-sm text-muted">Checked against the last price when quotes load. Nothing leaves this device.</p>
            <div className="flex flex-wrap gap-2">
              <Chip active={direction === "below"} onClick={() => setDirection("below")}>
                Below
              </Chip>
              <Chip active={direction === "above"} onClick={() => setDirection("above")}>
                Above
              </Chip>
            </div>
            <TextInput
              aria-label="Alert price"
              inputMode="decimal"
              value={alertPrice}
              onChange={(event) => setAlertPrice(event.target.value)}
              placeholder={selected ? `Price for ${selected}` : "Price"}
            />
            <Button tone="solid" type="submit">
              Save alert
            </Button>
          </form>
          <ul className="mt-3 grid gap-2">
            {alerts.length === 0 ? <Empty>No alerts yet.</Empty> : null}
            {alerts.map((alert) => (
              <li key={alert.id} className="flex items-center justify-between gap-2 text-sm">
                <span>
                  {alert.symbol} {alert.direction} {alert.price}
                </span>
                <Button tone="quiet" onClick={() => removeAlert(alert.id)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="How this relates to you">
          <label className="text-sm text-muted" htmlFor="holdings">
            A note the model can see when you ask it to explain a move. It is stored on this device only.
          </label>
          <textarea
            id="holdings"
            value={prefs.holdingsNote}
            onChange={(event) => patchPrefs({ holdingsNote: event.target.value })}
            className="hud-input hud-input--area mt-2 min-h-28 w-full"
            placeholder="For example: long AAPL, watching rates, no crypto."
          />
        </Panel>
      </div>
      </Section>
      </SectionStack>
    </div>
  );
}

function indexedOverlay(quotes: Quote[], symbols: string[], range: RangeKey) {
  const buckets = new Map<string, { label: string; t: number } & Record<string, number | string>>();
  const used: string[] = [];
  for (const symbol of symbols) {
    const quote = quotes.find((item) => item.symbol === symbol && !item.error && item.points.length >= 2);
    if (!quote) continue;
    const base = quote.points[0]?.close;
    if (!base) continue;
    used.push(symbol);
    for (const point of quote.points) {
      const day = new Date(point.t);
      const key = day.toISOString().slice(0, 10);
      let row = buckets.get(key);
      if (!row) {
        row = {
          label: day.toLocaleDateString(undefined, {
            month: "short",
            day: range === "6mo" ? undefined : "numeric",
          }),
          t: point.t,
        };
        buckets.set(key, row);
      }
      row[symbol] = ((point.close / base) - 1) * 100;
    }
  }
  return { symbols: used, rows: [...buckets.values()].sort((a, b) => a.t - b.t) };
}

function quoteLink(symbol: string): string {
  return `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`;
}

function quoteSnapshot(row: Quote): string {
  return [
    row.name || row.symbol,
    [row.sector, row.industry, row.exchange].filter(Boolean).join(" · "),
    `Last ${money(row.price, row.currency)} (${pct(row.changePct)})`,
    `Volume ${compactVolume(row.volume)}`,
    row.scope || "",
    `Recorded ${new Date().toLocaleString()}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function Sparkline({ points, up }: { points: { t: number; close: number }[]; up: boolean }) {
  const color = up ? "var(--color-up)" : "var(--color-down)";
  return (
    <div className="mt-2 h-14 min-w-0 max-w-full overflow-hidden">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart data={points} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
          <Area type="monotone" dataKey="close" stroke={color} fill={color} fillOpacity={0.16} strokeWidth={1.5} dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Which market data source served a quote (small mono label; marks a fallback). */
function SourceTag({ quote, className = "" }: { quote: Quote; className?: string }) {
  if (!quote.source) return null;
  return (
    <span
      data-market-source={quote.source}
      title={quote.fallback ? "Served by a fallback source because an earlier source failed" : "Market data source"}
      className={`font-mono text-[10px] tracking-[0.08em] uppercase ${quote.fallback ? "text-warn" : "text-muted"} ${className}`}
    >
      via {sourceLabel(quote.source)}
      {quote.fallback ? " · fallback" : ""}
      {quote.partial ? " · partial" : ""}
    </span>
  );
}

function SourceSummary({ quotes }: { quotes: Quote[] }) {
  const counts = new Map<string, number>();
  for (const quote of quotes) if (quote.source && !quote.error) counts.set(quote.source, (counts.get(quote.source) ?? 0) + 1);
  if (!counts.size) return null;
  return (
    <span data-market-source="summary" className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
      via {[...counts].map(([id, n]) => `${sourceLabel(id)}${counts.size > 1 ? ` ×${n}` : ""}`).join(" · ")}
    </span>
  );
}
