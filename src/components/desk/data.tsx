import { useEffect, useState } from "react";
import { fetchNews, getMarkets } from "@/lib/desk/server-fns";
import { MARKET_TAPE } from "@/lib/desk/defaults";
import { enabledChain, marketSourcesOrDefault } from "@/lib/desk/market-sources";
import { useDesk } from "@/lib/desk/store";
import type { FeedError, Quote, RangeKey, Story } from "@/lib/desk/types";

export function useStories() {
  const key = useDesk((s) =>
    s.prefs.sources
      .filter((source) => source.enabled)
      .map((source) => source.url)
      .join("|"),
  );
  const [stories, setStories] = useState<Story[]>([]);
  const [errors, setErrors] = useState<FeedError[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancel = false;
    setStatus("loading");
    const urls = key.split("|").filter(Boolean);
    void fetchNews({ data: { urls } })
      .then((res) => {
        if (cancel) return;
        setStories(res.stories);
        setErrors(res.errors);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (cancel) return;
        setStories([]);
        setErrors([{ url: "", message: error instanceof Error ? error.message : "Could not load feeds" }]);
        setStatus("error");
      });
    return () => {
      cancel = true;
    };
  }, [key, tick]);

  return { stories, errors, status, reload: () => setTick((n) => n + 1) };
}

/** Enabled market sources in fallback order, as a stable string key. */
function useSourceKey(): string {
  return useDesk((s) => enabledChain(marketSourcesOrDefault(s.prefs.marketSources)).join(","));
}

export function useQuotes(range: RangeKey) {
  const key = useDesk((s) => s.watchlist.join("|"));
  const sourceKey = useSourceKey();
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancel = false;
    const symbols = key.split("|").filter(Boolean);
    if (symbols.length === 0) {
      setQuotes([]);
      setStatus("ready");
      return;
    }
    setStatus("loading");
    void getMarkets({ data: { symbols, range, sources: sourceKey.split(",") } })
      .then((res) => {
        if (cancel) return;
        setQuotes(res.quotes);
        setError(null);
        setStatus("ready");
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setStatus("error");
        setError(err instanceof Error ? err.message : "Could not load markets");
      });
    return () => {
      cancel = true;
    };
  }, [key, range, tick, sourceKey]);

  return { quotes, status, error, reload: () => setTick((n) => n + 1) };
}

export function useTape(range: RangeKey) {
  const sourceKey = useSourceKey();
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancel = false;
    setStatus("loading");
    void getMarkets({ data: { symbols: MARKET_TAPE.map((item) => item.symbol), range, sources: sourceKey.split(",") } })
      .then((res) => {
        if (cancel) return;
        setQuotes(res.quotes);
        setError(null);
        setStatus("ready");
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setStatus("error");
        setError(err instanceof Error ? err.message : "Could not load the market bar");
      });
    return () => {
      cancel = true;
    };
  }, [range, tick, sourceKey]);

  return { quotes, status, error, reload: () => setTick((n) => n + 1) };
}
