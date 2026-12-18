// Stage B5 crash child: does real work on a scratch database / scratch notes folder and is SIGKILLed by the test mid-way.
//   mid-tx <db>     commits a baseline, then sits inside one big uncommitted transaction (prints IN-TX)
//   loop <db>       commits generation after generation (each = 500 lines + title + a run row), prints GEN n every 25
//   note <dataDir>  writes a note, then a second version that stops between temp write and rename (prints TMP-WRITTEN)
// MIT, David P. Rush <davidprush@gmail.com>
import { writeSync } from "node:fs";
import { YoutubeStateStore } from "../../src/lib/youtube/state-store.ts";
import { NoteWriter, resolveNotesLayout } from "../../src/lib/youtube/note-writer.ts";
import type { NoteVideo } from "../../src/lib/youtube/note-format.ts";

const [mode, target] = process.argv.slice(2);
const say = (s: string): void => {
  writeSync(1, s + "\n");
};
const sleepForever = (): never => {
  const cell = new Int32Array(new SharedArrayBuffer(4));
  for (;;) Atomics.wait(cell, 0, 0, 60_000);
};

if (mode === "mid-tx") {
  const st = new YoutubeStateStore({ path: target });
  st.addVideo({ video_id: "crashvid001", title: "before", channel_id: "UCcrash00000000000000001" }, { origin: "subscribed", discoveredBy: "b5-test" });
  st.saveSegments("crashvid001", [0, 1, 2].map((i) => ({ start_ms: i * 1000, end_ms: i * 1000 + 900, text: "committed " + i })));
  st.updateVideo("crashvid001", { status: "done", transcript_source: "committed" });
  st.setSetting("channel", "UCcrash00000000000000001", "fetch_per_run", 5);
  say("BASELINE");
  st.tx(() => {
    st.saveSegments("crashvid001", Array.from({ length: 20000 }, (_, i) => ({ start_ms: i * 1000, end_ms: i * 1000 + 900, text: "uncommitted " + i + " " + "x".repeat(40) })));
    st.updateVideo("crashvid001", { title: "uncommitted", status: "error" });
    st.addVideo({ video_id: "crashvid002", title: "never" }, { origin: "one-off", discoveredBy: "b5-test" });
    st.setSetting("channel", "UCcrash00000000000000001", "fetch_per_run", 99);
    st.startRun("never", false);
    say("IN-TX");
    sleepForever();
  });
} else if (mode === "loop") {
  const st = new YoutubeStateStore({ path: target });
  st.addVideo({ video_id: "loopvid0001", title: "gen 0" }, { origin: "subscribed", discoveredBy: "b5-test" });
  say("READY");
  for (let g = 1; ; g++) {
    st.tx(() => {
      st.saveSegments("loopvid0001", Array.from({ length: 500 }, (_, i) => ({ start_ms: i * 10, end_ms: i * 10 + 5, text: "gen " + g })));
      st.updateVideo("loopvid0001", { title: "gen " + g });
      st.startRun("gen " + g, false);
    });
    if (g % 25 === 0) say("GEN " + g);
  }
} else if (mode === "note") {
  const st = new YoutubeStateStore({ path: ":memory:" });
  st.addVideo({ video_id: "crashnote01", title: "Crash Note", channel_id: "UCcrash00000000000000001", channel_title: "Crash Chan" }, { origin: "subscribed", discoveredBy: "b5-test" });
  st.updateVideo("crashnote01", { transcript_source: "innertube", language: "en", captions_kind: "manual" });
  st.saveSegments("crashnote01", [{ start_ms: 0, end_ms: 1, text: "old line" }]);
  let pause = false;
  const w = new NoteWriter({
    layout: resolveNotesLayout({ env: {}, dataDir: target }),
    store: st,
    beforeRename: () => {
      if (pause) {
        say("TMP-WRITTEN");
        sleepForever();
      }
    },
  });
  const row = (): NoteVideo => st.video("crashnote01") as unknown as NoteVideo;
  const a = w.write(row());
  st.updateVideo("crashnote01", { note_rel: a.rel, ulid: a.ulid });
  say("FIRST " + a.rel);
  st.saveSegments("crashnote01", [{ start_ms: 0, end_ms: 1, text: "new line" }]);
  pause = true;
  w.write(row());
} else {
  say("unknown mode");
  process.exit(2);
}
