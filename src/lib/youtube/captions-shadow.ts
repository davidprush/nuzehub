/**
 * Modular Plan Stage B4: the caption shadow comparator. Strictly read-only, SHADOW MODE ONLY.
 *
 * Puts the native caption chain's outcome next to Second Brain's transcript for the same video (the per-item shape of
 * "brain youtube transcript --json", transcripts.py transcript_dict: status, transcript_source, language, captions and the
 * segment rows idx / anchor / start_ms / end_ms / t / url / text) and reports what matches. It only reads the values it is
 * given: no filesystem, no network, no child processes. Nothing in NuzeHub calls it yet.
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import type { CaptionOutcome } from "./captions-chain.ts";
import type { CaptionSegment } from "./captions-parse.ts";

export const CAPTION_SHADOW_SCHEMA = "nuzehub-youtube-captions-shadow/1";

export type BrainSegmentLike = { idx?: number; anchor?: string; start_ms: number; end_ms?: number | null; t?: number; url?: string; text: string };
export type BrainTranscriptLike = {
  video_id: string;
  status?: string | null;
  transcript_source?: string | null;
  language?: string | null;
  captions?: string | null;
  segments?: BrainSegmentLike[] | null;
};

export type CaptionShadowVerdict = "match" | "text-match" | "timing-diff" | "text-diff" | "status-diff" | "native-only" | "brain-only" | "both-empty" | "native-error";
export type CaptionShadowRow = {
  videoId: string;
  verdict: CaptionShadowVerdict;
  native: { status: string; kind: string; method: string | null; source: string | null; language: string | null; captions: string; segments: number; requests: number; elapsedMs: number; error: string };
  brain: { status: string | null; source: string | null; language: string | null; captions: string | null; segments: number } | null;
  statusMatch: boolean;
  languageMatch: boolean | null;
  captionsMatch: boolean | null;
  segments: {
    exact: number;
    sameText: number;
    timingDiffs: number;
    nativeOnly: number;
    brainOnly: number;
    /** token Jaccard of the whole transcript text, 0..1 */
    textSimilarity: number;
    firstDiff: { idx: number; native: string | null; brain: string | null } | null;
  };
  /** the native rows carry the TranscriptSegment shape (sNNNN anchors in order, watch URLs at t) */
  shapeOk: boolean;
};
export type CaptionShadowReport = {
  schema: typeof CAPTION_SHADOW_SCHEMA;
  readOnly: true;
  verdict: "match" | "diff";
  totals: Record<CaptionShadowVerdict, number>;
  rows: CaptionShadowRow[];
};

const SB_STATUSES = new Set(["done", "no-captions", "restricted", "error", "retry"]);
const norm = (t: string) => t.replace(/\s+/g, " ").trim();
const tokens = (t: string) => new Set(norm(t).toLowerCase().split(" ").filter(Boolean));

export function jaccard(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export function segmentShapeOk(videoId: string, segs: readonly CaptionSegment[]): boolean {
  return segs.every((s, i) => s.idx === i && s.anchor === "s" + String(i).padStart(4, "0") && s.t === Math.floor(s.start_ms / 1000) && s.url === "https://www.youtube.com/watch?v=" + videoId + "&t=" + s.t + "s" && s.end_ms >= s.start_ms && s.text.length > 0);
}

/** Compare one video. timingToleranceMs: a start time within this of Second Brain's still counts as the same line. */
export function compareCaptions(native: CaptionOutcome, brain: BrainTranscriptLike | null, opts: { timingToleranceMs?: number } = {}): CaptionShadowRow {
  const tol = opts.timingToleranceMs ?? 0;
  const ns = native.segments;
  const bs = brain?.segments ?? [];
  let exact = 0;
  let sameText = 0;
  let timing = 0;
  let firstDiff: CaptionShadowRow["segments"]["firstDiff"] = null;
  const n = Math.max(ns.length, bs.length);
  for (let i = 0; i < n; i++) {
    const a = ns[i];
    const b = bs[i];
    if (a && b && norm(a.text) === norm(b.text)) {
      sameText++;
      const endB = b.end_ms ?? b.start_ms;
      if (Math.abs(a.start_ms - b.start_ms) <= tol && Math.abs(a.end_ms - endB) <= tol) exact++;
      else timing++;
      continue;
    }
    if (!firstDiff) firstDiff = { idx: i, native: a ? a.text : null, brain: b ? b.text : null };
  }
  const nText = new Set(ns.map((s) => norm(s.text)));
  const bText = new Set(bs.map((s) => norm(s.text)));
  const nativeOnly = [...nText].filter((t) => !bText.has(t)).length;
  const brainOnly = [...bText].filter((t) => !nText.has(t)).length;
  const sim = jaccard(ns.map((s) => s.text).join(" "), bs.map((s) => s.text).join(" "));
  const bStatus = brain?.status ?? null;
  const statusMatch = brain ? (bStatus !== null && SB_STATUSES.has(bStatus) ? bStatus === native.status : native.status === "done" ? bs.length > 0 : bs.length === 0) : false;
  const languageMatch = brain && native.status === "done" && brain.language ? brain.language.toLowerCase() === String(native.language).toLowerCase() : null;
  const captionsMatch = brain && native.status === "done" && brain.captions ? brain.captions === native.captions : null;
  let verdict: CaptionShadowVerdict;
  if (!brain) verdict = ns.length ? "native-only" : native.status === "done" ? "native-only" : "both-empty";
  else if (!ns.length && !bs.length) verdict = statusMatch ? "both-empty" : native.status === "retry" || native.status === "error" ? "native-error" : "status-diff";
  else if (!ns.length) verdict = native.status === "retry" ? "native-error" : "brain-only";
  else if (!bs.length) verdict = "native-only";
  else if (exact === n && ns.length === bs.length) verdict = "match";
  else if (sameText === n && ns.length === bs.length) verdict = "timing-diff";
  else if (nativeOnly === 0 && brainOnly === 0) verdict = "text-match";
  else verdict = "text-diff";
  return {
    videoId: native.videoId,
    verdict,
    native: { status: native.status, kind: native.kind, method: native.method, source: native.source, language: native.language, captions: native.captions, segments: ns.length, requests: native.requests, elapsedMs: native.elapsedMs, error: native.error },
    brain: brain ? { status: bStatus, source: brain.transcript_source ?? null, language: brain.language ?? null, captions: brain.captions ?? null, segments: bs.length } : null,
    statusMatch,
    languageMatch,
    captionsMatch,
    segments: { exact, sameText, timingDiffs: timing, nativeOnly, brainOnly, textSimilarity: Math.round(sim * 10000) / 10000, firstDiff },
    shapeOk: segmentShapeOk(native.videoId, ns),
  };
}

/** Run the comparison for several videos. runNative and brain are injected readers; nothing is written anywhere. */
export async function runCaptionShadow(input: {
  videos: readonly string[];
  runNative: (videoId: string) => Promise<CaptionOutcome>;
  brain: (videoId: string) => BrainTranscriptLike | null | Promise<BrainTranscriptLike | null>;
  timingToleranceMs?: number;
}): Promise<CaptionShadowReport> {
  const totals = { match: 0, "text-match": 0, "timing-diff": 0, "text-diff": 0, "status-diff": 0, "native-only": 0, "brain-only": 0, "both-empty": 0, "native-error": 0 } as Record<CaptionShadowVerdict, number>;
  const rows: CaptionShadowRow[] = [];
  for (const id of input.videos) {
    const [nat, br] = [await input.runNative(id), await input.brain(id)];
    const row = compareCaptions(nat, br, { timingToleranceMs: input.timingToleranceMs });
    totals[row.verdict] += 1;
    rows.push(row);
  }
  const good = rows.every((r) => r.verdict === "match" || r.verdict === "both-empty");
  return { schema: CAPTION_SHADOW_SCHEMA, readOnly: true, verdict: good ? "match" : "diff", totals, rows };
}
