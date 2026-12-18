// Stage B9 test kit: a loopback stand-in for youtube.com (channel / playlist Atom feeds, the innertube player, the watch page and
// timedtext), built on the B4 caption server. Tests import startFakeYoutube(); the A2 harness runs this file directly:
//   node --experimental-strip-types fixtures/youtube-native/fake-youtube.ts run [hits.jsonl]   (prints its loopback origin)
// Nothing here touches the network beyond 127.0.0.1. MIT, David P. Rush <davidprush@gmail.com>
import { appendFileSync, readFileSync } from "node:fs";
import { startCaptionServer, type CaptionServer } from "../youtube-captions/caption-server.ts";

const RSS = new URL("../youtube-rss/", import.meta.url);
const CAP = new URL("../youtube-captions/", import.meta.url);
export const ALPHA = "UCfixtureAlpha0000000000";
export const ALPHA_VIDEOS = ["vidAlpha004", "vidAlpha003", "vidAlpha002", "vidAlpha001"];
/** A second channel (the alpha feed with its ids renamed), for scheduled-run tests that need fresh videos. */
export const BRAVO = "UCfixtureBravo0000000000";
const PLAYERS = JSON.parse(readFileSync(new URL("players.json", CAP), "utf8")) as Array<{ name: string; player: unknown; timedtext?: string }>;
const MANUAL = PLAYERS.find((p) => p.name === "manual-en")!;
const NOCAPS = PLAYERS.find((p) => p.name === "no-captions")!;

export type FakeYoutube = CaptionServer & {
  clients: string[];
  /** video ids answered with "no captions" */
  noCaptions: Set<string>;
  /** answer every request with HTTP 429 (rate limited) while true */
  limited: { on: boolean };
};

export async function startFakeYoutube(opts: { port?: number; log?: string } = {}): Promise<FakeYoutube> {
  const srv = (await startCaptionServer()) as FakeYoutube;
  srv.clients = [];
  srv.noCaptions = new Set();
  srv.limited = { on: false };
  const alpha = readFileSync(new URL("channel-alpha.xml", RSS), "utf8");
  const bravo = alpha.replaceAll(ALPHA, BRAVO).replaceAll("vidAlpha", "vidBravo").replaceAll("Fixture Alpha", "Fixture Bravo");
  const feeds: Record<string, string> = { [ALPHA]: alpha, [BRAVO]: bravo };
  const log = (what: string) => {
    if (opts.log) appendFileSync(opts.log, JSON.stringify({ at: Date.now(), what }) + "\n");
  };
  const limited = () => ({ status: 429, body: "Too Many Requests", type: "text/plain" });
  srv.routes.set("GET /feeds/videos.xml", ({ query }) => {
    log("feed " + (query.get("channel_id") || query.get("playlist_id")));
    if (srv.limited.on) return limited();
    const body = feeds[query.get("channel_id") ?? ""];
    return body ? { body, type: "application/atom+xml" } : { status: 404, body: "not found", type: "text/plain" };
  });
  srv.routes.set("POST /youtubei/v1/player", ({ body }) => {
    const j = JSON.parse(body) as { videoId: string; context: { client: { clientName: string } } };
    srv.clients.push(j.context.client.clientName);
    log("player " + j.videoId + " " + j.context.client.clientName);
    if (srv.limited.on) return limited();
    const p = srv.noCaptions.has(j.videoId) ? NOCAPS : MANUAL;
    return { body: JSON.stringify(p.player).replaceAll("VIDEOID", j.videoId) };
  });
  srv.routes.set("GET /api/timedtext", ({ query }) => {
    log("timedtext " + query.get("v"));
    if (srv.limited.on) return limited();
    return { body: readFileSync(new URL(MANUAL.timedtext as string, CAP), "utf8") };
  });
  return srv;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() as string) && process.argv[2] !== undefined) {
  const srv = await startFakeYoutube({ log: process.argv[3] });
  console.log(srv.origin);
}
