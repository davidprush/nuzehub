/** Spawn `brain youtube …`. Output is scrubbed of secrets. Injectable runner for tests. */
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";

export type BrainRun = {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
  json?: unknown;
};

export type Runner = (argv: string[], opts?: { env?: NodeJS.ProcessEnv; timeoutMs?: number; input?: Buffer }) => Promise<BrainRun>;

const SECRET = /\b(api[_-]?key|refresh_token|access_token|authorization|password|cookie|secret|token|bearer)\b\s*[=:]\s*\S+/gi;
const KEY_URL = /[?&]key=[^&\s]+/gi;
const BEARER = /\bBearer\s+\S+/gi;

export function scrub(text: string): string {
  return String(text || "")
    .replace(KEY_URL, (m) => `${m[0]}key=***`)
    .replace(BEARER, "Bearer ***")
    .replace(SECRET, (m) => m.replace(/\S+$/, "***"));
}

export function parseJson(text: string): unknown | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

export function brainBin(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.NUZEHUB_BRAIN || env.SB_BRAIN;
  if (override && isAbsolute(override)) return override;
  if (override) return override;
  return "brain";
}

export const defaultRunner: Runner = (argv, opts = {}) => {
  const bin = brainBin(opts.env || process.env);
  const timeoutMs = opts.timeoutMs ?? 120_000;
  return new Promise((resolve) => {
    const child = spawn(bin, argv, {
      env: { ...process.env, ...opts.env, // never inherit a printed key
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk) => out.push(chunk as Buffer));
    child.stderr.on("data", (chunk) => err.push(chunk as Buffer));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, timeoutMs);
    if (opts.input) child.stdin.end(opts.input);
    else child.stdin.end();
    child.on("close", (code) => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      const json = parseJson(stdout);
      resolve({ ok: (code ?? 1) === 0, code: code ?? 1, stdout: scrub(stdout), stderr: scrub(stderr), json });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, code: 127, stdout: "", stderr: scrub(error.message) });
    });
  });
};

let runner: Runner = defaultRunner;

export function setRunner(next: Runner | null): void {
  runner = next ?? defaultRunner;
}

export async function brainYoutube(args: string[], opts?: { env?: NodeJS.ProcessEnv; timeoutMs?: number; input?: Buffer }): Promise<BrainRun> {
  return runner(["youtube", ...args], opts);
}
