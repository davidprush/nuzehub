/**
 * Modular Plan Stage B4: the OPTIONAL yt-dlp adapter for the caption chain (Decision 1: never required). SHADOW MODE ONLY.
 *
 * Same call as Second Brain 1.6.8 brainlib/youtube/ytdlp.py YtDlp.subs: --skip-download --write-subs --write-auto-subs,
 * --sub-langs, --sub-format json3/vtt/srv3/ttml/best, --write-info-json, --no-playlist, never media. It runs in a private
 * 0700 temporary folder (also its TMPDIR and cwd) that is removed before the call returns, so nothing outlives it and nothing
 * is written to a vault or data/. Unlike Second Brain it never passes --cookies-from-browser (no browser cookies are read).
 *
 * Detection: an explicitly configured binary, else "yt-dlp" on PATH. When neither exists the adapter says available() =
 * false and the chain skips the method cleanly ("yt-dlp not installed"); the pure TypeScript methods still run.
 * Node built-ins only (node:child_process, node:fs, node:os, node:path). Nothing in NuzeHub calls this yet.
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { spawn } from "node:child_process";
import { accessSync, chmodSync, constants, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import type { YtDlpPort, YtDlpSubs } from "./captions-chain.ts";

export const SUB_EXTS = ["json3", "vtt", "srv3", "srv2", "srv1", "ttml", "srt"] as const;
const MAX_FILE_BYTES = 20_000_000;
const MAX_STDERR = 64_000;

export type YtDlpAdapterOptions = {
  /** An explicit binary (settings tools.yt_dlp); must be an absolute path to an executable file. */
  binary?: string | null;
  /** PATH to search when no binary is configured (default: the process PATH). */
  pathEnv?: string;
  /** Default per-run timeout (ms). */
  timeoutMs?: number;
  /** Where the private temp folder is made (default os.tmpdir()). */
  tmpBase?: string;
};

function isExecutableFile(p: string): boolean {
  try {
    if (!statSync(p).isFile()) return false;
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The yt-dlp binary to use, or null when there is none (never an error). */
export function detectYtDlp(opts: Pick<YtDlpAdapterOptions, "binary" | "pathEnv"> = {}): string | null {
  const b = opts.binary ? String(opts.binary).trim() : "";
  if (b) return isAbsolute(b) && isExecutableFile(b) ? b : null;
  const path = opts.pathEnv ?? process.env.PATH ?? "";
  for (const dir of path.split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const p = join(dir, "yt-dlp");
    if (isExecutableFile(p)) return p;
  }
  return null;
}

type RunEnd = { code: number | null; timedOut: boolean; spawnError: string | null; stderr: string };

export class YtDlpAdapter implements YtDlpPort {
  readonly binary: string | null;
  readonly timeoutMs: number;
  readonly tmpBase: string;
  /** The temp folder of the most recent run (already deleted; kept so tests can prove it is gone). */
  lastTempDir: string | null = null;
  runs = 0;

  constructor(opts: YtDlpAdapterOptions = {}) {
    this.binary = detectYtDlp(opts);
    this.timeoutMs = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : 300_000;
    this.tmpBase = opts.tmpBase ?? tmpdir();
  }

  available(): boolean {
    return this.binary !== null && isExecutableFile(this.binary);
  }

  /** ytdlp.py YtDlp.subs argv for one video into dir. */
  static argv(url: string, langs: readonly string[], dir: string): string[] {
    return ["--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", langs.join(","), "--sub-format", "json3/vtt/srv3/ttml/best",
      "--write-info-json", "--no-playlist", "--no-progress", "--socket-timeout", "15", "--retries", "2", "-o", join(dir, "%(id)s.%(ext)s"), "--", url];
  }

  private run(dir: string, url: string, langs: readonly string[], timeout: number, signal?: AbortSignal): Promise<RunEnd> {
    return new Promise<RunEnd>((resolve) => {
      let stderr = "";
      let timedOut = false;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const child = spawn(this.binary as string, YtDlpAdapter.argv(url, langs, dir), { cwd: dir, env: { ...process.env, TMPDIR: dir }, stdio: ["ignore", "ignore", "pipe"] });
      const kill = () => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      };
      const onAbort = () => {
        timedOut = true;
        kill();
      };
      const finish = (v: RunEnd) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(v);
      };
      timer = setTimeout(onAbort, timeout);
      if (signal) {
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      }
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (d: string) => {
        if (stderr.length < MAX_STDERR) stderr += d.slice(0, MAX_STDERR - stderr.length);
      });
      child.on("error", (e: Error) => finish({ code: null, timedOut: false, spawnError: e.message.slice(0, 160), stderr }));
      child.on("close", (code: number | null) => finish({ code, timedOut, spawnError: null, stderr }));
    });
  }

  async subs(url: string, langs: readonly string[], opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<YtDlpSubs> {
    if (!this.binary || !this.available()) return { exitCode: null, timedOut: false, spawnError: "yt-dlp is not installed", info: null, files: {}, stderr: "" };
    if (!/^https:\/\/www\.youtube\.com\/watch\?v=[0-9A-Za-z_-]{11}$/.test(url)) return { exitCode: null, timedOut: false, spawnError: "refused: not a YouTube watch URL", info: null, files: {}, stderr: "" };
    const dir = mkdtempSync(join(this.tmpBase, "nuzehub-ytdlp-"));
    this.lastTempDir = dir;
    this.runs += 1;
    try {
      chmodSync(dir, 0o700);
      const timeout = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : this.timeoutMs;
      const end = await this.run(dir, url, langs, timeout, opts.signal);
      let info: Record<string, unknown> | null = null;
      const files: Record<string, { ext: string; body: string }> = {};
      for (const name of readdirSync(dir).sort()) {
        const p = join(dir, name);
        let size = 0;
        let isFile = false;
        try {
          const st = statSync(p);
          size = st.size;
          isFile = st.isFile();
        } catch {
          continue;
        }
        if (!isFile || size > MAX_FILE_BYTES) continue;
        if (name.endsWith(".info.json")) {
          try {
            const v: unknown = JSON.parse(readFileSync(p, "utf8"));
            info = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
          } catch {
            info = null;
          }
          continue;
        }
        const parts = name.split(".");
        const ext = parts[parts.length - 1];
        if (parts.length >= 3 && (SUB_EXTS as readonly string[]).includes(ext)) files[parts[parts.length - 2]] = { ext, body: readFileSync(p, "utf8") };
      }
      return { exitCode: end.code, timedOut: end.timedOut, spawnError: end.spawnError, info, files, stderr: end.stderr.slice(-2000) };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
