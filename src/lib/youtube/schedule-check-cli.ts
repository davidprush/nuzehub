/**
 * Modular Plan Stage B6: command-line form of the read-only YTT schedule check.
 *   node --experimental-strip-types src/lib/youtube/schedule-check-cli.ts [--data DIR | --db FILE] [--json] [--count N]
 * Reads only; exit 0 on a report (also when there is no database yet), 2 on a usage or open error.
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { formatScheduleCheck, inspectSchedules } from "./schedule-check.ts";

function main(argv: string[]): number {
  let dataDir: string | undefined;
  let path: string | undefined;
  let json = false;
  let count = 3;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "--data" && argv[i + 1]) dataDir = argv[++i];
    else if (a === "--db" && argv[i + 1]) path = argv[++i];
    else if (a === "--count" && argv[i + 1] && /^\d+$/.test(argv[i + 1])) count = Math.min(20, Number(argv[++i]));
    else {
      process.stderr.write("usage: schedule-check-cli.ts [--data DIR | --db FILE] [--json] [--count N]\n");
      return 2;
    }
  }
  try {
    const report = inspectSchedules({ path, dataDir, previewCount: count });
    process.stdout.write((json ? JSON.stringify(report, null, 2) : formatScheduleCheck(report)) + "\n");
    return 0;
  } catch (e) {
    process.stderr.write("schedule check failed: " + (e instanceof Error ? e.message : String(e)) + "\n");
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
