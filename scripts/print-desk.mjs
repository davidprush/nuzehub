import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import path from "node:path";
import { describeTrustList, flattenInterfaces, loadTrustList, trustedAccessLines } from "../src/lib/host/trusted.ts";

const FILE = path.join(process.cwd(), "data", "instance.json");

function lanIpv4() {
  const hosts = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const net of list ?? []) {
      const family = net.family;
      if (net.internal) continue;
      if (family === "IPv4" || family === 4) hosts.push(net.address);
    }
  }
  return hosts;
}

function joinAddress(input, key, port) {
  const trimmed = String(input || "").trim();
  if (!trimmed || !key) return null;
  try {
    let url;
    if (/^https?:\/\//i.test(trimmed)) url = new URL(trimmed);
    else {
      const colon = trimmed.lastIndexOf(":");
      const hasPort = colon > 0 && /^\d{1,5}$/.test(trimmed.slice(colon + 1));
      url = new URL(`http://${hasPort ? trimmed : `${trimmed}:${port}`}`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.search = "";
    url.hash = "";
    url.searchParams.set("key", key);
    return url.toString();
  } catch {
    return null;
  }
}

function ensureKey() {
  let store = {};
  try {
    if (existsSync(FILE)) store = JSON.parse(readFileSync(FILE, "utf8"));
  } catch {
    store = {};
  }
  if (!store || typeof store !== "object") store = {};
  if (typeof store.key !== "string" || !store.key) {
    store.key = randomBytes(18).toString("base64url");
    try {
      mkdirSync(path.dirname(FILE), { recursive: true });
      const tmp = `${FILE}.${process.pid}.announce.tmp`;
      writeFileSync(tmp, JSON.stringify(store));
      renameSync(tmp, FILE);
    } catch {
      /* the server still holds the key in memory when the disk is read-only */
    }
  }
  return store;
}

/** Printed once when `npm run dev` is listening. Never call this on Vercel. */
export function announceDesk(port = 8080) {
  if (process.env.VERCEL) return;
  const store = ensureKey();
  const key = store.key;
  const hosts = lanIpv4();
  const lines = ["", "NuzeHub", `Remote API key: ${key}`, "Local network address with key:"];
  for (const host of hosts.length ? hosts : ["127.0.0.1"]) {
    lines.push(`http://${host}:${port}/?key=${encodeURIComponent(key)}`);
  }
  const custom = typeof store.lanHost === "string" ? store.lanHost.trim() : "";
  if (custom) {
    const url = joinAddress(custom, key, port);
    if (url) lines.push(`Custom: ${url}`);
  }
  lines.push("");
  console.log(lines.join("\n"));
  announceTrusted(port);
}

/** Trusted-device addresses (NUZEHUB_TRUSTED_IPS) for this run. Addresses only, never a key. */
export function announceTrusted(port = 8080) {
  if (process.env.VERCEL) return;
  try {
    const list = loadTrustList();
    let addresses = [];
    try {
      addresses = flattenInterfaces(networkInterfaces());
    } catch {
      /* restricted hosts */
    }
    const block = trustedAccessLines({ list, addresses, hostname: hostname(), port });
    console.log([...block, "", describeTrustList(list), ""].join("\n"));
    globalThis.__nuzehubTrustBanner = true;
  } catch (error) {
    console.log(`[nuzehub] could not read NUZEHUB_TRUSTED_IPS: ${error instanceof Error ? error.message : String(error)}`);
  }
}
