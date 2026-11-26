// Minimal Ollama/OpenAI-compatible mock for QA only. Canned replies, no real model.
import http from "node:http";
const port = Number(process.argv[2] || 11434);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" };
const log = [];
http.createServer((req, res) => {
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    log.push(`${req.method} ${req.url}`); console.log(new Date().toISOString(), req.method, req.url, body.length);
    if (req.url.startsWith("/api/tags")) { res.writeHead(200, { ...cors, "Content-Type": "application/json" }); return res.end(JSON.stringify({ models: [{ name: "qwen2.5:14b", size: 9e9 }, { name: "nomic-embed-text:latest", size: 3e8 }] })); }
    if (req.url.startsWith("/v1/models")) { res.writeHead(200, { ...cors, "Content-Type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "qwen2.5:14b" }] })); }
    if (req.url.startsWith("/api/embed")) { const v = Array.from({ length: 64 }, (_, i) => Math.sin(i + body.length)); res.writeHead(200, { ...cors, "Content-Type": "application/json" }); return res.end(JSON.stringify(req.url.includes("embeddings") ? { embedding: v } : { embeddings: [v] })); }
    if (req.url.includes("/chat/completions")) {
      let stream = true; try { stream = JSON.parse(body).stream !== false; } catch { /* not JSON: keep streaming */ }
      const text = "## QA mock reply\n\nThis is a **canned answer** from the local QA mock model. It is not real analysis.\n\n- Point one\n- Point two\n";
      if (!stream) { res.writeHead(200, { ...cors, "Content-Type": "application/json" }); return res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: text }, finish_reason: "stop" }] })); }
      res.writeHead(200, { ...cors, "Content-Type": "text/event-stream" });
      for (const chunk of text.match(/.{1,24}/gs)) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`); res.write("data: [DONE]\n\n"); return res.end();
    }
    res.writeHead(404, cors); res.end("not found");
  });
}).listen(port, "127.0.0.1", () => console.log("mock ollama on", port));
