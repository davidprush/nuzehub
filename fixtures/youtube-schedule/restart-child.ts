/** Stage B6 restart child: a separate Node process that opens the YTT state database, does one thing and exits (or is killed).
 *   node --experimental-strip-types restart-child.ts <db> seed|read|change|hammer
 * MIT, David P. Rush <davidprush@gmail.com> */
import { readFileSync, writeSync } from "node:fs";
import { YoutubeStateStore } from "./b5-gate.ts";
import { YttScheduleStore } from "../../src/lib/youtube/schedule-store.ts";
import type { ScheduleDraft, ScheduleScope } from "../../src/lib/youtube/schedule-config.ts";

const seed = JSON.parse(readFileSync(new URL("./seed.json", import.meta.url), "utf8")) as {
  timezone: string; now: string; channels: string[]; playlists: string[]; schedules: Array<[ScheduleScope, string, ScheduleDraft]>;
};
const [path, op] = process.argv.slice(2);
const now = Date.parse(seed.now);
const st = new YoutubeStateStore({ path, now: () => now });
const sch = new YttScheduleStore(st, { now: () => now, defaultTimezone: seed.timezone });
if (op === "seed") {
  for (const c of seed.channels) st.upsertChannel(c, { title: "Channel " + c });
  for (const p of seed.playlists) st.upsertPlaylist(p, { title: "List " + p, follow: true, origin: "manual" });
  for (const [scope, key, draft] of seed.schedules) sch.save(scope, key, draft);
} else if (op === "read") {
  writeSync(1, JSON.stringify({ version: st.version(), integrity: st.integrityCheck(), list: sch.list(), targets: sch.targets() }));
} else if (op === "change") {
  sch.setEnabled("channel", "UC_alpha_0001", false);
  sch.remove("playlist", "PL_two_0002");
  sch.save("channel", "UC_delta_0004", { kind: "clock", times: ["09:15"], enabled: true });
} else if (op === "hammer") {
  for (let i = 0; ; i++) {
    sch.save("channel", "UC_echo_0005", i % 2 === 0 ? { kind: "interval", everyMinutes: 15, enabled: true } : { kind: "window", windowStart: "01:00", windowEnd: "02:00", times: ["01:30"], enabled: false });
    if (i === 0) writeSync(1, "ready\n");
  }
} else {
  writeSync(2, "unknown op\n");
  process.exitCode = 2;
}
st.close();
