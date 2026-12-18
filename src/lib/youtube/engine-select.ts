/**
 * Modular Plan Stage B9, native-only since Stage B14: which YouTube engine YTT uses. Stage B14 removed the brain engine
 * (Second Brain's brain youtube CLI, cli.ts and the brain adapter), so YTT always uses NuzeHub's own engine (native-adapter.ts /
 * native-engine.ts) and never starts brain. The setting NUZEHUB_YT_ENGINE no longer switches engines:
 *   unset / "" / "native"  native, no notice
 *   "brain"                native, plus one notice line (that engine is gone; nothing crashes)
 *   anything else          native, plus one notice line (a value this release does not know)
 * NUZEHUB_YT_ENGINE=native still matters to the host scheduler (nativeSetExplicitly). The setting is read from the environment,
 * then .env.local, then .env; NuzeHub never writes it. Pure: no node:* imports.
 * MIT, David P. Rush <davidprush@gmail.com>
 */
export const YT_ENGINE_SETTING = "NUZEHUB_YT_ENGINE";
export type YtEngine = "native";

export const BRAIN_REMOVED_NOTICE = "[nuzehub] NUZEHUB_YT_ENGINE=brain is no longer supported: the Second Brain engine was removed in B14, so Transcripts (YTT) uses NuzeHub's own engine. Set it to native or remove the line to stop this notice.";
export const UNKNOWN_ENGINE_NOTICE = "[nuzehub] NUZEHUB_YT_ENGINE has a value this release does not know (only native), so Transcripts (YTT) uses NuzeHub's own engine.";

export function resolveEngine(raw: string | null | undefined): { engine: YtEngine; reason: string; known: boolean; notice: string | null } {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "") return { engine: "native", reason: "default", known: true, notice: null };
  if (v === "native") return { engine: "native", reason: "NUZEHUB_YT_ENGINE=native", known: true, notice: null };
  if (v === "brain") return { engine: "native", reason: "NUZEHUB_YT_ENGINE=brain (the brain engine was removed in B14)", known: false, notice: BRAIN_REMOVED_NOTICE };
  return { engine: "native", reason: "NUZEHUB_YT_ENGINE has a value this release does not know (only native)", known: false, notice: UNKNOWN_ENGINE_NOTICE };
}

/** True only for exactly NUZEHUB_YT_ENGINE=native (any case, trimmed). The host scheduler keys its native mode on this, so with
 * the setting not set the scheduler stays in its Stage B7 shadow mode, exactly as before Stage B14. */
export function nativeSetExplicitly(raw: string | null | undefined): boolean {
  return String(raw ?? "").trim().toLowerCase() === "native";
}

/** The host's port: always the native factory. A notice (brain, or a value this release does not know) is said once per call,
 * one line; the host calls this once per server run (port.ts makes the default port once). */
export function pickPort<T>(raw: string | null | undefined, makeNative: () => T, say: (line: string) => void = (line) => console.warn(line)): T {
  const r = resolveEngine(raw);
  if (r.notice) say(r.notice);
  return makeNative();
}
