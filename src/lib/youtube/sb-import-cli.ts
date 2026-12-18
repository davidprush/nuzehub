/**
 * Modular Plan Stage B8: command line for the Second Brain YouTube importer (sb-import.ts). Dry run unless --apply is given.
 *
 *   node --experimental-strip-types src/lib/youtube/sb-import-cli.ts --sb-data <SB data folder> | --sb-state <state.sqlite>
 *        [--sb-config <youtube.toml>] [--vault <vault folder>] [--notes-root "30 Resources/YouTube"]
 *        [--data <NuzeHub data folder, default data> | --target <NuzeHub state.sqlite>] [--apply] [--json]
 *
 * --sb-config defaults to $SB_YT_CONFIG, else ~/.config/second-brain/youtube.toml when that file exists. Second Brain and the vault
 * are only read. Exit 0 done, 2 bad arguments, 3 import refused (typed error; nothing written).
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SbImportError, formatReport, runSbImport, type SbImportOptions } from "./sb-import.ts";

const USAGE = "usage: sb-import-cli.ts (--sb-data DIR | --sb-state FILE) [--sb-config FILE] [--vault DIR] [--notes-root REL] [--data DIR | --target FILE] [--apply] [--json]";

export function parseArgs(argv: readonly string[], env: Record<string, string | undefined> = {}, home = ""): { opts: SbImportOptions; json: boolean } {
  const opts: SbImportOptions = { apply: false };
  let json = false;
  const need = (i: number, flag: string): string => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new SbImportError("bad-options", flag + " needs a value");
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "--sb-data": opts.sbState = join(need(i, a), "youtube", "state.sqlite"); i++; break;
      case "--sb-state": opts.sbState = need(i, a); i++; break;
      case "--sb-config": opts.sbConfig = need(i, a); i++; break;
      case "--vault": opts.vault = need(i, a); i++; break;
      case "--notes-root": opts.notesRoot = need(i, a); i++; break;
      case "--data": opts.dataDir = need(i, a); i++; break;
      case "--target": opts.target = need(i, a); i++; break;
      case "--apply": opts.apply = true; break;
      case "--dry-run": opts.apply = false; break;
      case "--json": json = true; break;
      default: throw new SbImportError("bad-options", "unknown argument " + a);
    }
  }
  if (!opts.sbConfig) {
    const fromEnv = env.SB_YT_CONFIG;
    const dflt = home ? join(home, ".config", "second-brain", "youtube.toml") : "";
    if (fromEnv) opts.sbConfig = fromEnv;
    else if (dflt && existsSync(dflt)) opts.sbConfig = dflt;
  }
  return { opts, json };
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  let parsed: { opts: SbImportOptions; json: boolean };
  try {
    parsed = parseArgs(argv, { SB_YT_CONFIG: process.env.SB_YT_CONFIG }, homedir());
  } catch (e) {
    console.error((e as Error).message + "\n" + USAGE);
    return 2;
  }
  try {
    const r = runSbImport(parsed.opts);
    console.log(parsed.json ? JSON.stringify(r, null, 1) : formatReport(r));
    return 0;
  } catch (e) {
    if (e instanceof SbImportError) {
      console.error("import refused (" + e.code + "): " + e.message + "\nNothing was written.");
      return e.code === "bad-options" ? 2 : 3;
    }
    throw e;
  }
}

if (import.meta.url === "file://" + process.argv[1] || process.argv[1]?.endsWith("sb-import-cli.ts")) process.exitCode = main();
