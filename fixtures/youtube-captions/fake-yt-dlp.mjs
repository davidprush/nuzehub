#!/usr/bin/env node
// Stage B4 test kit: a FAKE yt-dlp. It never touches the network; it answers like yt-dlp would for fixture video ids and
// writes caption / info files only where "-o" points (the adapter's private temp folder). MIT, David P. Rush <davidprush@gmail.com>
import { appendFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const argv = process.argv.slice(2);
const at = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : "";
};
if (argv[0] === "--version") {
  process.stdout.write("2026.11.23\n");
  process.exit(0);
}
const url = argv[argv.length - 1] || "";
const vid = (/[?&]v=([0-9A-Za-z_-]{11})/.exec(url) || [])[1] || "";
const langs = at("--sub-langs").split(",").filter(Boolean);
const out = at("-o");
const dir = dirname(out);
const log = process.env.FAKE_YTDLP_LOG;
if (log) appendFileSync(log, JSON.stringify({ vid, langs, dir, tmpdir: process.env.TMPDIR || "", cwd: process.cwd(), args: argv.length }) + "\n");
// a stray file in TMPDIR, as yt-dlp's cookie copy would be: the adapter must remove it
writeFileSync(join(process.env.TMPDIR || dir, "stray-" + process.pid + ".tmp"), "x");

const VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello from <c>yt-dlp</c> &amp; friends\n\n00:00:03.000 --> 00:00:05.000\nsecond line\n";
const JSON3 = JSON.stringify({ events: [{ tStartMs: 0, dDurationMs: 1500, segs: [{ utf8: "auto line one" }] }, { tStartMs: 1500, dDurationMs: 1500, segs: [{ utf8: "auto line two" }] }] });
const FR = "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nBonjour tout le monde\n";
const info = (extra) => JSON.stringify({ id: vid, title: "Fixture " + vid, channel: "Fixture Channel", channel_id: "UCfixtureAlpha0000000000", upload_date: "20261201", duration: 321, live_status: "not_live", availability: "public", ...extra });
const writeInfo = (extra) => writeFileSync(join(dir, vid + ".info.json"), info(extra));
const sub = (lang, ext, body) => writeFileSync(join(dir, vid + "." + lang + "." + ext), body);
const fail = (msg, code = 1) => {
  process.stderr.write(msg + "\n");
  process.exit(code);
};

switch (vid) {
  case "fxManual001": {
    writeInfo({ subtitles: { en: [{ ext: "vtt" }] }, automatic_captions: { en: [{ ext: "json3" }], de: [{ ext: "json3" }] } });
    if (langs.includes("en")) sub("en", "vtt", VTT);
    break;
  }
  case "fxAutoOnly1": {
    writeInfo({ subtitles: { live_chat: [{ ext: "json" }] }, automatic_captions: { en: [{ ext: "json3" }] } });
    if (langs.includes("en")) sub("en", "json3", JSON3);
    break;
  }
  case "fxFrench001": {
    writeInfo({ subtitles: { fr: [{ ext: "vtt" }] }, automatic_captions: {} });
    if (langs.includes("fr")) sub("fr", "vtt", FR);
    break;
  }
  case "fxNoCaps001":
    writeInfo({ subtitles: {}, automatic_captions: {} });
    break;
  case "fxPoToken01":
    writeInfo({ subtitles: {}, automatic_captions: {} });
    process.stderr.write("WARNING: [youtube] fxPoToken01: Some subtitles require a PO Token which was not provided\n");
    break;
  case "fxPrivate01":
    fail("ERROR: [youtube] fxPrivate01: Private video. Sign in if you've been granted access to this video");
    break;
  case "fxMembers01":
    fail("ERROR: [youtube] fxMembers01: Join this channel to get access to members-only content like this video");
    break;
  case "fxAgeGate01":
    fail("ERROR: [youtube] fxAgeGate01: Sign in to confirm your age. This video may be inappropriate for some users.");
    break;
  case "fxDeleted01":
    fail("ERROR: [youtube] fxDeleted01: Video unavailable. This video has been removed by the uploader");
    break;
  case "fxLiveSoon1":
    writeInfo({ live_status: "is_upcoming", subtitles: {}, automatic_captions: {} });
    break;
  case "fxLiveNow01":
    writeInfo({ live_status: "is_live", subtitles: {}, automatic_captions: {} });
    break;
  case "fxRateLim01":
    fail("ERROR: [youtube] fxRateLim01: Unable to download webpage: HTTP Error 429: Too Many Requests");
    break;
  case "fxBotChk001":
    fail("ERROR: [youtube] fxBotChk001: Sign in to confirm you\u2019re not a bot. Use --cookies-from-browser or --cookies for the authentication.");
    break;
  case "fxBroken001":
    fail("ERROR: [youtube] fxBroken001: Unable to extract initial player response; please report this issue");
    break;
  case "fxSlow00001":
    setTimeout(() => process.exit(0), 30000);
    break;
  default:
    fail("ERROR: [youtube] " + vid + ": Incomplete YouTube ID " + vid);
}
