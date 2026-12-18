// Stage B5 test kit: run fixtures/youtube-store/crash-child.ts and SIGKILL it once it prints a marker (optionally after a delay).
// MIT, David P. Rush <davidprush@gmail.com>
import { spawn } from "node:child_process";

const CHILD = new URL("./crash-child.ts", import.meta.url).pathname;

export function runChild(args: string[], marker: string, killAfterMs = 0): Promise<{ out: string; signal: string | null }> {
  return new Promise((resolve, reject) => {
    const ch = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", CHILD, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let killed = false;
    const timer = setTimeout(() => {
      ch.kill("SIGKILL");
      reject(new Error("child timed out: " + out + err));
    }, 90_000);
    ch.stdout.on("data", (b: Buffer) => {
      out += b.toString();
      if (!killed && out.includes(marker)) {
        killed = true;
        setTimeout(() => ch.kill("SIGKILL"), killAfterMs);
      }
    });
    ch.stderr.on("data", (b: Buffer) => (err += b.toString()));
    ch.on("exit", (_code, signal) => {
      clearTimeout(timer);
      if (!killed) reject(new Error("child exited before " + marker + ": " + out + err));
      else resolve({ out, signal });
    });
  });
}
