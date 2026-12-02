/**
 * Trusted devices: socket addresses that open NuzeHub without the remote API key and get the same
 * host powers as the computer running it (edit API keys, show or rotate the key).
 *
 * The list comes from ONE setting, `NUZEHUB_TRUSTED_IPS`, read from the process environment first,
 * then `.env.local`, then `.env` in the project root. Exact IPv4 / IPv6 addresses and CIDR ranges
 * (192.0.2.0/24, fd00::/8) are accepted, separated by commas or spaces. `none` (or an empty value)
 * trusts nothing beyond loopback. Loopback (127.0.0.0/8, ::1) is always trusted.
 *
 * Only ever pass the real socket remote address in here. Never X-Forwarded-For, Forwarded or
 * X-Real-IP: a client can write any address it likes into those headers.
 *
 * Pure module (node:net / node:fs only) so unit tests and the startup banner can import it.
 */
import { existsSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import path from "node:path";

export const TRUSTED_ENV = "NUZEHUB_TRUSTED_IPS";

/** Empty on purpose: a public tree must not ship house-network addresses. Unset means loopback only. */
export const DEFAULT_TRUSTED_IPS: string[] = [];

export type TrustRule = { label: string; family: 4 | 6; bits: bigint; prefix: number };
export type TrustList = { rules: TrustRule[]; invalid: string[]; source: string; disabled: boolean };

/**
 * Canonical form of an address: trimmed, lower case, no [brackets], no %zone id, and an IPv4-mapped
 * IPv6 address (::ffff:192.0.2.105 or ::ffff:c000:269) turned back into plain IPv4.
 * Returns "" when the input is not an IP address.
 */
export function normalizeIp(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  let ip = raw.trim().toLowerCase();
  if (ip.startsWith("[")) {
    const end = ip.indexOf("]");
    ip = end > 0 ? ip.slice(1, end) : ip.slice(1);
  }
  const zone = ip.indexOf("%");
  if (zone >= 0) ip = ip.slice(0, zone);
  if (!ip || !isIP(ip)) return "";
  if (isIP(ip) === 6) {
    const bits = toBits(ip, 6);
    // ::ffff:0:0/96 is the IPv4-mapped block, in any spelling.
    if (bits !== null && bits >> 32n === 0xffffn) return fromBits4(bits & 0xffffffffn);
  }
  return ip;
}

function fromBits4(bits: bigint): string {
  return [24n, 16n, 8n, 0n].map((shift) => String((bits >> shift) & 0xffn)).join(".");
}

function toBits(ip: string, family: 4 | 6): bigint | null {
  if (family === 4) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
    return parts.reduce((acc, part) => (acc << 8n) | BigInt(part), 0n);
  }
  let text = ip;
  // Embedded dotted IPv4 tail (::ffff:1.2.3.4, 64:ff9b::1.2.3.4).
  const dotted = text.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const v4 = toBits(dotted[2]!, 4);
    if (v4 === null) return null;
    text = `${dotted[1]}${((v4 >> 16n) & 0xffffn).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  let bits = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    bits = (bits << 16n) | BigInt(parseInt(group, 16));
  }
  return bits;
}

/** One rule from `1.2.3.4`, `1.2.3.0/24`, `fe80::1%en0`, `[::1]` or `fd00::/8`. Null when it is not valid. */
export function parseRule(token: string): TrustRule | null {
  const raw = token.trim();
  if (!raw) return null;
  const slash = raw.indexOf("/");
  const addressPart = slash >= 0 ? raw.slice(0, slash) : raw;
  const prefixPart = slash >= 0 ? raw.slice(slash + 1) : "";
  const mappedInput = /^\[?::ffff:/i.test(addressPart.trim());
  const ip = normalizeIp(addressPart);
  if (!ip) return null;
  const family = isIP(ip) as 4 | 6;
  const max = family === 4 ? 32 : 128;
  let prefix = max;
  if (slash >= 0) {
    if (!/^\d{1,3}$/.test(prefixPart)) return null;
    prefix = Number(prefixPart);
    // ::ffff:192.0.2.0/120 means 192.0.2.0/24.
    if (mappedInput && family === 4) prefix -= 96;
    if (prefix < 0 || prefix > max) return null;
  }
  const bits = toBits(ip, family);
  if (bits === null) return null;
  const mask = prefix === 0 ? 0n : ((1n << BigInt(prefix)) - 1n) << BigInt(max - prefix);
  const label = prefix === max ? ip : `${family === 4 ? fromBits4(bits & mask) : ip}/${prefix}`;
  return { label, family, bits: bits & mask, prefix };
}

/**
 * Parse the setting. `undefined` (not set anywhere) uses `DEFAULT_TRUSTED_IPS` (empty:
 * loopback only). `none`, `off`, `false` or an empty value also means no trusted devices
 * beyond loopback.
 */
export function parseTrustedIps(value: string | undefined, source = "default"): TrustList {
  if (value === undefined) {
    const rules = DEFAULT_TRUSTED_IPS.map((ip) => parseRule(ip)!).filter(Boolean);
    return { rules, invalid: [], source: "built-in default", disabled: rules.length === 0 };
  }
  const text = value.trim();
  if (!text || /^(none|off|false|0)$/i.test(text)) return { rules: [], invalid: [], source, disabled: true };
  const rules: TrustRule[] = [];
  const invalid: string[] = [];
  for (const token of text.split(/[\s,;]+/)) {
    if (!token) continue;
    const rule = parseRule(token);
    if (rule) {
      if (!rules.some((item) => item.label === rule.label)) rules.push(rule);
    } else invalid.push(token);
  }
  return { rules, invalid, source, disabled: false };
}

/** 127.0.0.0/8 and ::1, in any spelling (including ::ffff:127.0.0.1). `localhost` counts too. */
export function isLoopbackIp(raw: string | null | undefined): boolean {
  if (typeof raw === "string" && raw.trim().toLowerCase() === "localhost") return true;
  const ip = normalizeIp(raw);
  if (!ip) return false;
  if (isIP(ip) === 4) return ip.startsWith("127.");
  return toBits(ip, 6) === 1n;
}

/** Whether a socket address is loopback or matches the list. Pass the socket address only. */
export function isTrustedIp(raw: string | null | undefined, list: TrustList): boolean {
  if (isLoopbackIp(raw)) return true;
  const ip = normalizeIp(raw);
  if (!ip) return false;
  const family = isIP(ip) as 4 | 6;
  const bits = toBits(ip, family);
  if (bits === null) return false;
  const max = family === 4 ? 32 : 128;
  return list.rules.some((rule) => {
    if (rule.family !== family) return false;
    const mask = rule.prefix === 0 ? 0n : ((1n << BigInt(rule.prefix)) - 1n) << BigInt(max - rule.prefix);
    return (bits & mask) === rule.bits;
  });
}

/** The value of `NAME=...` in a dotenv-style file, or undefined when the file does not set it. */
export function readDotenvValue(text: string, name: string): string | undefined {
  let found: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || match[1] !== name) continue;
    let value = match[2]!.trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.indexOf(quote, 1) > 0) value = value.slice(1, value.indexOf(quote, 1));
    else value = value.replace(/\s+#.*$/, "").trim();
    found = value;
  }
  return found;
}

/**
 * Where the setting comes from: the environment wins, then `.env.local`, then `.env` (project root).
 * Some dev tooling copies `.env` files into process.env; then the file is still named as the source.
 */
export function readTrustedSetting(root: string = process.cwd(), env: Record<string, string | undefined> = process.env): { value: string | undefined; source: string } {
  let fromFile: { value: string; source: string } | null = null;
  for (const name of [".env.local", ".env"]) {
    const file = path.join(root, name);
    try {
      if (!existsSync(file)) continue;
      const value = readDotenvValue(readFileSync(file, "utf8"), TRUSTED_ENV);
      if (value !== undefined) {
        fromFile = { value, source: name };
        break;
      }
    } catch {
      /* unreadable file: fall through to the next one */
    }
  }
  const live = env[TRUSTED_ENV];
  if (live !== undefined) return { value: live, source: fromFile && fromFile.value.trim() === live.trim() ? fromFile.source : "environment" };
  return fromFile ?? { value: undefined, source: "built-in default" };
}

/** Load the list for this server run. */
export function loadTrustList(root?: string, env?: Record<string, string | undefined>): TrustList {
  const setting = readTrustedSetting(root, env);
  return parseTrustedIps(setting.value, setting.source);
}

/** One-line description for the terminal. Addresses only; never a key. */
export function describeTrustList(list: TrustList): string {
  const base = list.disabled
    ? `[nuzehub] trusted devices: none (${TRUSTED_ENV} from ${list.source}); only this computer opens without the key`
    : `[nuzehub] trusted devices (${list.rules.length}, from ${list.source}): ${list.rules.map((rule) => rule.label).join(", ") || "none"} + loopback`;
  return list.invalid.length ? `${base}\n[nuzehub] ignored invalid ${TRUSTED_ENV} entries: ${list.invalid.join(", ")}` : base;
}

export function keyRequiredMessage(ip: string): string {
  return `[nuzehub] key required for ${ip} — add it to ${TRUSTED_ENV} to trust this device`;
}

export type PeerKind = "host" | "trusted" | null;

export type PeerFacts = {
  /** The real socket remote address (h3 getRequestIP WITHOUT xForwardedFor). */
  socketIp: string | undefined;
  /** Request header lookup. Only used to REFUSE trust when a proxy is involved and no socket address is known. */
  header: (name: string) => string | undefined | null;
  /** Host header, used only when there is no socket address and no proxy header. */
  host: string;
  vercel: boolean;
  list: TrustList;
};

/**
 * "host": loopback (the computer running NuzeHub). "trusted": a NUZEHUB_TRUSTED_IPS device. null: needs the key.
 * Proxy headers (X-Forwarded-For, Forwarded, X-Real-IP) never grant anything.
 */
export function classifyPeer(facts: PeerFacts): PeerKind {
  if (isLoopbackIp(facts.socketIp)) return "host";
  if (facts.vercel) return null;
  if (facts.socketIp) return isTrustedIp(facts.socketIp, facts.list) ? "trusted" : null;
  if (facts.header("x-forwarded-for") || facts.header("forwarded") || facts.header("x-real-ip")) return null;
  const host = facts.host.startsWith("[") ? facts.host.slice(0, facts.host.indexOf("]") + 1) : facts.host.split(":")[0] ?? "";
  return isLoopbackIp(host) ? "host" : null;
}

/** One address from os.networkInterfaces(), flattened with its interface name. */
export type NetAddress = { name: string; address: string; family: string | number; internal: boolean };

/** Flatten os.networkInterfaces() output. */
export function flattenInterfaces(map: Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>): NetAddress[] {
  const out: NetAddress[] = [];
  for (const [name, list] of Object.entries(map)) for (const net of list ?? []) out.push({ name, address: net.address, family: net.family, internal: net.internal });
  return out;
}

/**
 * The host's main LAN IPv4: en0 first (the Mac's primary Wi-Fi / Ethernet), then eth0, then other
 * en* / eth* / wlan* interfaces. Link-local 169.254.x (Thunderbolt Bridge, unconfigured ports) and
 * tunnels (utun, tun, tap, VPNs) are skipped. Null when there is none.
 */
export function primaryLanIpv4(addresses: NetAddress[]): string | null {
  const v4 = addresses.filter((net) => !net.internal && (net.family === "IPv4" || net.family === 4) && !net.address.startsWith("169.254.") && !net.address.startsWith("127."));
  const rank = (name: string) => (name === "en0" ? 0 : name === "eth0" ? 1 : /^(en|eth|wlan|wlp|enp|eno)/.test(name) ? 2 : /^(utun|tun|tap|ppp|ipsec|wg|docker|br-|veth|vmnet|bridge)/.test(name) ? 9 : 5);
  const best = [...v4].sort((a, b) => rank(a.name) - rank(b.name))[0];
  return best && rank(best.name) < 9 ? best.address : null;
}

/** `AirHub`, `AirHub.local` or `airhub.lan` -> `airhub.local` (Bonjour name). Null when unusable. */
export function bonjourName(hostname: string): string | null {
  const label = hostname.trim().toLowerCase().split(".")[0] ?? "";
  const clean = label.replace(/[^a-z0-9-]/g, "");
  return clean && clean !== "localhost" ? `${clean}.local` : null;
}

/**
 * The "Trusted devices (no key needed)" block for the host terminal: the host's own links (primary
 * LAN IPv4 and <hostname>.local) plus short instructions. Addresses only, never a key.
 */
export function trustedAccessLines(input: { list: TrustList; addresses: NetAddress[]; hostname: string; port: number }): string[] {
  if (input.list.disabled) {
    const why = input.list.source === "built-in default"
      ? "set NUZEHUB_TRUSTED_IPS in .env.local"
      : "NUZEHUB_TRUSTED_IPS=none";
    return [`Trusted devices: none (${why}). Other devices open a key link above.`];
  }
  const links = [primaryLanIpv4(input.addresses), bonjourName(input.hostname)]
    .filter((host): host is string => Boolean(host))
    .map((host) => `  http://${host}:${input.port}`);
  return [
    "Trusted devices (no key needed):",
    ...(links.length ? links : [`  http://<this computer's address>:${input.port}`]),
    "  - Trusted Macs (NUZEHUB_TRUSTED_IPS) open these links without a key.",
    "  - Other devices: open a key link above, or enter the key.",
    "  - A trusted Mac asked for a key? Find its \"[nuzehub] key required for <ip>\" line below,",
    "    add that IP to NUZEHUB_TRUSTED_IPS in .env.local, then restart npm run dev.",
  ];
}
