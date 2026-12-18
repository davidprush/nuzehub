// Stage B15 item 1: expand a leading "~" or "~/" in a path setting to the running user's home directory.
// Only a leading "~" alone or followed by "/" is expanded. "~otheruser/..." and every other value
// (absolute paths included) are returned byte-identical. No node:* imports besides node:os.
import { homedir } from "node:os";

export function expandHomePath(value: string, home: string = homedir()): string {
  if (value === "~") return home;
  if (value.startsWith("~/")) return home.replace(/\/+$/, "") + value.slice(1);
  return value;
}
