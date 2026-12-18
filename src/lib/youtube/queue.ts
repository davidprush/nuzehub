/**
 * 1.3.5 (YTT Stage 1): the Transcripts queue and RUN NOW texts. Pure: no node:* imports. Stage B14 removed the parsing of
 *   `brain youtube` JSON (videoRows, cooldownFrom); the native engine hands its Cooldown to backoffText / pausedMessage directly.
 *
 * - Cool-down (the rule the 1.3.5 brain path used, kept by the native engine): the scheduled run (agent-run) refuses to touch the network while `status.health.cooldown_until` is in the
 *   future (the whole-chain cool-down). A manual `sync` does not check it, and when every transcript fetcher is cooling
 *   down each due video is still counted as an attempt (max_retries then makes it a permanent error). So RUN NOW is held
 *   back when the chain cool-down is on (same rule as the scheduled run) or when every reported fetcher is cooling down.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type Cooldown = { cooling: boolean; until: string | null; why: "chain" | "fetchers" | null };

/** "9:52 AM ET" today, "Dec 11, 9:52 AM ET" on another day (America/New_York). */
export function etTime(iso: string, now: number = Date.now()): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  const zone = "America/New_York";
  const day = (d: Date) => d.toLocaleDateString("en-US", { timeZone: zone });
  const time = when.toLocaleString("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  if (day(when) === day(new Date(now))) return `${time} ET`;
  return `${when.toLocaleString("en-US", { timeZone: zone, month: "short", day: "numeric" })}, ${time} ET`;
}

/** The Backoff value: "until 9:52 AM ET", "cooling down" (no time sent), or null (no cool-down: the stat keeps its dash). */
export function backoffText(cool: Cooldown, now: number = Date.now()): string | null {
  if (!cool.cooling) return null;
  return cool.until ? `until ${etTime(cool.until, now)}` : "cooling down";
}

/** What RUN NOW says when it holds back. */
export function pausedMessage(cool: Cooldown, now: number = Date.now()): string {
  const head = cool.until ? `Paused by YouTube — next try ${etTime(cool.until, now)}.` : "Paused by YouTube — the transcript fetchers are cooling down.";
  return `${head} No pass was started, so no attempts were used.`;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** What RUN NOW says after a pass, from the `sync --json` report; null when the report is not readable. */
export function syncMessage(report: unknown): string | null {
  if (!isRecord(report)) return null;
  if (report.paused === true) return "Paused (retrieval paused in Second Brain): nothing was polled.";
  const t = isRecord(report.transcripts) ? report.transcripts : {};
  const errors = count(report.errors) + count(t.errors);
  const retry = count(t.retry);
  const parts = [`${count(report.found)} found`, `${count(report.queued)} queued`, `${count(t.written)} fetched`, `${errors} ${errors === 1 ? "error" : "errors"}`];
  if (retry) parts.push(`${retry} waiting to retry`);
  return `Synced: ${parts.join(", ")}`;
}
