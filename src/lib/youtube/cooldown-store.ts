/**
 * Modular Plan Stage B3: persistent CooldownStore on one JSON file (zero dependencies, node:fs / node:crypto / node:path only).
 *
 * Why it survives a crash or a restart:
 *   - the file is replaced atomically: written in full to a private temp file in the same folder, fsynced, then renamed over
 *     <path> (a rename is atomic on APFS / ext4); a copy of the new file is then put in <path>.bak the same way. A reader sees
 *     the old file or the new file, never half of one.
 *   - the saved text carries a SHA-256 of the state, so a truncated, hand-damaged or bit-flipped file is detected, not trusted.
 *   - load() tries <path>, then <path>.bak; if both are unusable the damaged file is set aside as <path>.corrupt-<time> and the
 *     controller starts clean with loadIssue = "corrupt" (it never throws and never crashes the host).
 * The folder is created 0700 and the file 0600. The state holds method names, counters and timestamps only: no URLs, no
 * video ids, no secrets, no paths.
 *
 * Not wired into anything yet. MIT, David P. Rush <davidprush@gmail.com>
 */
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { COOLDOWN_SCHEMA, type CooldownState, type CooldownStore } from "./cooldown.ts";

export { MemoryCooldownStore } from "./cooldown.ts";

export const FILE_FORMAT = "nuzehub-youtube-cooldown-file/1";

function digest(stateJson: string): string {
  return createHash("sha256").update(stateJson).digest("hex");
}

/** The exact bytes that are saved for a state. */
export function encodeStateFile(state: CooldownState): string {
  const stateJson = JSON.stringify(state);
  return JSON.stringify({ format: FILE_FORMAT, sha256: digest(stateJson), state }) + "\n";
}

/** The state inside saved text, or null when the text is not a valid, intact state file. */
export function decodeStateFile(text: string): CooldownState | null {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof doc !== "object" || doc === null) return null;
  const d = doc as { format?: unknown; sha256?: unknown; state?: unknown };
  if (d.format !== FILE_FORMAT || typeof d.sha256 !== "string" || typeof d.state !== "object" || d.state === null) return null;
  if (digest(JSON.stringify(d.state)) !== d.sha256) return null;
  if ((d.state as { schema?: unknown }).schema !== COOLDOWN_SCHEMA) return null;
  return d.state as CooldownState;
}

export type JsonFileStoreOptions = {
  /** fsync the temp file before the rename (default true; turn off only in throwaway tests). */
  fsync?: boolean;
  /** Keep <path>.bak, the previous good file (default true). */
  backup?: boolean;
};

export class JsonFileCooldownStore implements CooldownStore {
  readonly kind = "json-file";
  readonly path: string;
  private readonly fsync: boolean;
  private readonly backup: boolean;

  constructor(path: string, opts: JsonFileStoreOptions = {}) {
    if (typeof path !== "string" || !path) throw new TypeError("JsonFileCooldownStore needs a file path");
    this.path = path;
    this.fsync = opts.fsync !== false;
    this.backup = opts.backup !== false;
  }

  private read(p: string): { state: CooldownState | null; exists: boolean } {
    if (!existsSync(p)) return { state: null, exists: false };
    try {
      return { state: decodeStateFile(readFileSync(p, "utf8")), exists: true };
    } catch {
      return { state: null, exists: true };
    }
  }

  load(): { state: CooldownState | null; issue: string | null } {
    try {
      const main = this.read(this.path);
      if (main.state) return { state: main.state, issue: null };
      const bak = this.read(this.path + ".bak");
      if (bak.state) {
        if (main.exists) this.setAside(this.path);
        return { state: bak.state, issue: "recovered-from-backup" };
      }
      if (main.exists) {
        this.setAside(this.path);
        return { state: null, issue: "corrupt" };
      }
      return { state: null, issue: bak.exists ? "corrupt" : null };
    } catch {
      return { state: null, issue: "load-failed" };
    }
  }

  private setAside(p: string): void {
    try {
      renameSync(p, p + ".corrupt-" + Date.now());
    } catch {
      /* best effort: a damaged file that cannot be moved is simply overwritten by the next save */
    }
  }

  save(state: CooldownState): void {
    const dir = dirname(this.path);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, "." + basename(this.path) + "." + process.pid + "." + Math.random().toString(36).slice(2, 10) + ".tmp");
    const data = encodeStateFile(state);
    let fd = -1;
    try {
      fd = openSync(tmp, "w", 0o600);
      writeSync(fd, data);
      if (this.fsync) fsyncSync(fd);
      closeSync(fd);
      fd = -1;
      renameSync(tmp, this.path);
      if (this.backup) {
        // a second copy of the state just saved (itself written to a temp file and renamed), so damage to the main file
        // after the fact still leaves the latest state in <path>.bak
        const bakTmp = tmp + ".bak";
        try {
          copyFileSync(this.path, bakTmp);
          renameSync(bakTmp, this.path + ".bak");
        } catch {
          rmSync(bakTmp, { force: true });
        }
      }
      if (this.fsync) {
        try {
          const dfd = openSync(dir, "r");
          try {
            fsyncSync(dfd);
          } finally {
            closeSync(dfd);
          }
        } catch {
          /* directory fsync is not supported everywhere */
        }
      }
    } catch (e) {
      if (fd >= 0) {
        try {
          closeSync(fd);
        } catch {
          /* ignore */
        }
      }
      rmSync(tmp, { force: true });
      throw e;
    }
  }
}
