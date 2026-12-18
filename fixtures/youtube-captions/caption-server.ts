// Stage B4 test kit: a loopback HTTP server with a per-test route table and a request log. MIT, David P. Rush <davidprush@gmail.com>
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";

export type Reply = { status?: number; body?: string; type?: string; headers?: Record<string, string>; hang?: boolean; redirect?: string };
export type Route = Reply | ((req: { method: string; path: string; query: URLSearchParams; body: string }) => Reply);
export type CaptionServer = {
  origin: string;
  /** "METHOD /path" -> reply; the path is matched without the query string */
  routes: Map<string, Route>;
  hits: Array<{ method: string; path: string; query: string }>;
  count(path?: string): number;
  close(): Promise<void>;
};

export async function startCaptionServer(): Promise<CaptionServer> {
  const routes = new Map<string, Route>();
  const hits: Array<{ method: string; path: string; query: string }> = [];
  const sockets = new Set<Socket>();
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (d: string) => (body += d));
    req.on("end", () => {
      hits.push({ method, path: u.pathname, query: u.search });
      const route = routes.get(method + " " + u.pathname);
      const r: Reply = !route ? { status: 404, body: "no route" } : typeof route === "function" ? route({ method, path: u.pathname, query: u.searchParams, body }) : route;
      if (r.hang) return;
      if (r.redirect) {
        res.writeHead(302, { location: r.redirect, connection: "close" });
        res.end();
        return;
      }
      res.writeHead(r.status ?? 200, { "content-type": r.type ?? "application/json", connection: "close", ...(r.headers ?? {}) });
      res.end(r.body ?? "");
    });
  });
  server.on("connection", (s: Socket) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: "http://127.0.0.1:" + port,
    routes,
    hits,
    count: (path?: string) => (path === undefined ? hits.length : hits.filter((h) => h.path === path).length),
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
