// Stage B3 test kit: a loopback HTTP server with fixed YouTube-shaped responses and a request counter. MIT, David P. Rush <davidprush@gmail.com>
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Socket } from "node:net";

export const BOT_HTML =
  '<!DOCTYPE html><html><head><title>YouTube</title></head><body><div>Our systems have detected unusual traffic from your computer network. Please try your request again later.</div><div class="g-recaptcha" data-sitekey="x"></div></body></html>';
export const CONFIRM_BOT_HTML = "<!DOCTYPE html><html><body><p>Sign in to confirm you\u2019re not a bot</p></body></html>";
export const CONSENT_HTML = '<!DOCTYPE html><html><body><h1>Before you continue to YouTube</h1><form action="https://consent.youtube.com/save"></form></body></html>';
export const OK_ATOM = '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>fixture</title></feed>';

export type Loopback = {
  url(path: string): string;
  /** all requests the server has seen */
  count(): number;
  countFor(path: string): number;
  paths(): string[];
  close(): Promise<void>;
};

const RETRY_DATE = () => new Date(Date.now() + 90_000).toUTCString();

export async function startLoopback(): Promise<Loopback> {
  const seen: string[] = [];
  const sockets = new Set<Socket>();
  const send = (res: ServerResponse, status: number, body: string, type = "text/plain", extra: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": type, connection: "close", ...extra });
    res.end(body);
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0];
    seen.push(path);
    switch (path) {
      case "/ok": return send(res, 200, OK_ATOM, "application/atom+xml");
      case "/429": return send(res, 429, "Too Many Requests");
      case "/429-retry-120": return send(res, 429, "Too Many Requests", "text/plain", { "retry-after": "120" });
      case "/429-retry-date": return send(res, 429, "Too Many Requests", "text/plain", { "retry-after": RETRY_DATE() });
      case "/429-retry-huge": return send(res, 429, "Too Many Requests", "text/plain", { "retry-after": "999999999" });
      case "/429-captcha": return send(res, 429, BOT_HTML, "text/html");
      case "/bot-check": return send(res, 200, BOT_HTML, "text/html");
      case "/confirm-bot": return send(res, 200, CONFIRM_BOT_HTML, "text/html");
      case "/consent": return send(res, 200, CONSENT_HTML, "text/html");
      case "/empty": return send(res, 200, "");
      case "/html-page": return send(res, 200, "<!DOCTYPE html><html><body>hello</body></html>", "text/html");
      case "/401": return send(res, 401, "unauthorized");
      case "/403": return send(res, 403, "forbidden");
      case "/403-quota": return send(res, 403, '{"error":{"errors":[{"reason":"quotaExceeded"}],"message":"The request cannot be completed because you have exceeded your quota."}}', "application/json");
      case "/404": return send(res, 404, "not found");
      case "/410": return send(res, 410, "gone");
      case "/408": return send(res, 408, "request timeout");
      case "/418": return send(res, 418, "teapot");
      case "/500": return send(res, 500, "boom");
      case "/502": return send(res, 502, "bad gateway");
      case "/503": return send(res, 503, "unavailable", "text/plain", { "retry-after": "30" });
      case "/hang": return; // never answered: the client times out
      default: return send(res, 404, "no route");
    }
  });
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: (path) => "http://127.0.0.1:" + port + path,
    count: () => seen.length,
    countFor: (path) => seen.filter((p) => p === path).length,
    paths: () => seen.slice(),
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
