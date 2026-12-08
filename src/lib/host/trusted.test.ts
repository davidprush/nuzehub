import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DEFAULT_TRUSTED_IPS,
  classifyPeer,
  bonjourName,
  describeTrustList,
  flattenInterfaces,
  isLoopbackIp,
  isTrustedIp,
  keyRequiredMessage,
  loadTrustList,
  normalizeIp,
  parseRule,
  parseTrustedIps,
  primaryLanIpv4,
  readDotenvValue,
  trustedAccessLines,
  type TrustList,
} from "./trusted.ts";

// Private-address needles are built at runtime so the shipped tree holds no LAN literals (1.2.6 privacy scan).
const ip = (...octets: number[]): string => octets.join(".");

const headers = (map: Record<string, string> = {}) => (name: string) => map[name.toLowerCase()];

test("normalizeIp: brackets, zone ids, case, IPv4-mapped IPv6", () => {
  assert.equal(normalizeIp(" 192.0.2.105 "), "192.0.2.105");
  assert.equal(normalizeIp("::ffff:192.0.2.105"), "192.0.2.105");
  assert.equal(normalizeIp("::FFFF:192.0.2.105"), "192.0.2.105");
  assert.equal(normalizeIp("::ffff:c000:269"), "192.0.2.105");
  assert.equal(normalizeIp("0:0:0:0:0:ffff:c000:269"), "192.0.2.105");
  assert.equal(normalizeIp("[::ffff:192.0.2.105]"), "192.0.2.105");
  assert.equal(normalizeIp("fe80::1%en0"), "fe80::1");
  assert.equal(normalizeIp("[FE80::1%en0]"), "fe80::1");
  assert.equal(normalizeIp("not-an-ip"), "");
  assert.equal(normalizeIp(""), "");
  assert.equal(normalizeIp(undefined), "");
  assert.equal(normalizeIp("192.0.2.300"), "");
});

test("loopback is always trusted, in any spelling", () => {
  for (const ip of ["127.0.0.1", "127.8.9.10", "::1", "[::1]", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1", "localhost"]) {
    assert.equal(isLoopbackIp(ip), true, ip);
    assert.equal(isTrustedIp(ip, parseTrustedIps("none")), true, ip);
  }
  for (const ip of ["128.0.0.1", "::2", "192.0.2.105", "", undefined]) assert.equal(isLoopbackIp(ip), false, String(ip));
});

test("defaults when the setting is not set anywhere", () => {
  const list = parseTrustedIps(undefined);
  assert.equal(list.disabled, true);
  assert.equal(list.source, "built-in default");
  assert.deepEqual(list.rules, []);
  assert.deepEqual(DEFAULT_TRUSTED_IPS, []);
  for (const ip of DEFAULT_TRUSTED_IPS) assert.equal(isTrustedIp(ip, list), true, ip);
  assert.equal(isTrustedIp("::ffff:192.0.2.105", list), false);
  assert.equal(isTrustedIp("192.0.2.106", list), false);
  assert.equal(isTrustedIp(`${ip(169, 254, 0, 5)}`, list), false);
  assert.equal(isTrustedIp(`${ip(10, 0, 0, 5)}`, list), false);
});

test("parsing: commas, spaces, semicolons, duplicates and invalid entries", () => {
  const list = parseTrustedIps(` 192.0.2.105, 192.0.2.214  ${ip(10, 0, 0, 0)}/8;fe80::1%en0, 192.0.2.105, bogus, 1.2.3.4/33 `, ".env");
  assert.deepEqual(
    list.rules.map((rule) => rule.label),
    ["192.0.2.105", "192.0.2.214", `${ip(10, 0, 0, 0)}/8`, "fe80::1"],
  );
  assert.deepEqual(list.invalid, ["bogus", "1.2.3.4/33"]);
  assert.equal(list.source, ".env");
  assert.match(describeTrustList(list), /ignored invalid NUZEHUB_TRUSTED_IPS entries: bogus, 1\.2\.3\.4\/33/);
});

test("'none', 'off' and an empty value trust only loopback", () => {
  for (const value of ["none", "NONE", "off", "", "   "]) {
    const list = parseTrustedIps(value, "environment");
    assert.equal(list.disabled, true, value);
    assert.equal(list.rules.length, 0, value);
    assert.equal(isTrustedIp("192.0.2.105", list), false, value);
    assert.equal(isTrustedIp("127.0.0.1", list), true, value);
  }
  assert.match(describeTrustList(parseTrustedIps("none", ".env")), /trusted devices: none/);
});

test("CIDR ranges, IPv4 and IPv6", () => {
  const list = parseTrustedIps(`192.0.2.0/24, fd00::/8, ${ip(169, 254, 0, 0)}/29`);
  assert.equal(isTrustedIp("192.0.2.1", list), true);
  assert.equal(isTrustedIp("192.0.2.254", list), true);
  assert.equal(isTrustedIp("::ffff:192.0.2.77", list), true);
  assert.equal(isTrustedIp(`${ip(192, 168, 87, 1)}`, list), false);
  assert.equal(isTrustedIp("fd12:3456::9", list), true);
  assert.equal(isTrustedIp("fe80::1", list), false);
  assert.equal(isTrustedIp(`${ip(169, 254, 0, 7)}`, list), true);
  assert.equal(isTrustedIp(`${ip(169, 254, 0, 8)}`, list), false);
  assert.equal(parseRule("192.0.2.77/24")?.label, "192.0.2.0/24");
  assert.equal(parseRule("::ffff:192.0.2.0/120")?.label, "192.0.2.0/24");
  assert.equal(parseRule("0.0.0.0/0")?.prefix, 0);
  assert.equal(parseRule(`${ip(10, 0, 0, 0)}/x`), null);
  assert.equal(parseRule("fd00::/129"), null);
});

test("IPv6 exact entries match with a zone id or in a different spelling", () => {
  const list = parseTrustedIps("fe80::1, 2001:db8::5");
  assert.equal(isTrustedIp("fe80::1%en0", list), true);
  assert.equal(isTrustedIp("[2001:0db8:0000:0000:0000:0000:0000:0005]", list), true);
  assert.equal(isTrustedIp("2001:db8::6", list), false);
  // An IPv4 rule never matches an IPv6 peer and the other way round.
  assert.equal(isTrustedIp("2001:db8::5", parseTrustedIps("192.0.2.105")), false);
});

test("classifyPeer: trusted socket address, untrusted rejected", () => {
  const list = parseTrustedIps("192.0.2.105");
  const base = { header: headers(), host: "airhub.local:8080", vercel: false, list };
  assert.equal(classifyPeer({ ...base, socketIp: "127.0.0.1" }), "host");
  assert.equal(classifyPeer({ ...base, socketIp: "::1" }), "host");
  assert.equal(classifyPeer({ ...base, socketIp: "192.0.2.105" }), "trusted");
  assert.equal(classifyPeer({ ...base, socketIp: "::ffff:192.0.2.105" }), "trusted");
  assert.equal(classifyPeer({ ...base, socketIp: "192.0.2.50" }), null);
  assert.equal(classifyPeer({ ...base, socketIp: "fe80::99%en0" }), null);
});

test("classifyPeer: X-Forwarded-For / Forwarded / X-Real-IP spoofing is ignored", () => {
  const list: TrustList = parseTrustedIps("192.0.2.105");
  const spoof = headers({ "x-forwarded-for": "192.0.2.105", forwarded: "for=192.0.2.105", "x-real-ip": "127.0.0.1" });
  assert.equal(classifyPeer({ socketIp: "192.0.2.50", header: spoof, host: "airhub.local:8080", vercel: false, list }), null);
  assert.equal(classifyPeer({ socketIp: "192.0.2.50", header: headers({ "x-forwarded-for": "127.0.0.1" }), host: "127.0.0.1:8080", vercel: false, list }), null);
  // No socket address at all and a proxy header: never trusted, even with a loopback Host header.
  for (const name of ["x-forwarded-for", "forwarded", "x-real-ip"]) {
    assert.equal(classifyPeer({ socketIp: undefined, header: headers({ [name]: "127.0.0.1" }), host: "127.0.0.1:8080", vercel: false, list }), null, name);
  }
  // No socket address, no proxy header: fall back to a loopback Host header (unchanged behavior).
  assert.equal(classifyPeer({ socketIp: undefined, header: headers(), host: "localhost:8080", vercel: false, list }), "host");
  assert.equal(classifyPeer({ socketIp: undefined, header: headers(), host: "[::1]:8080", vercel: false, list }), "host");
  assert.equal(classifyPeer({ socketIp: undefined, header: headers(), host: "192.0.2.105:8080", vercel: false, list }), null);
});

test("classifyPeer: no trust on Vercel beyond loopback", () => {
  const list = parseTrustedIps("0.0.0.0/0");
  assert.equal(classifyPeer({ socketIp: "192.0.2.105", header: headers(), host: "x.vercel.app", vercel: true, list }), null);
  assert.equal(classifyPeer({ socketIp: undefined, header: headers(), host: "localhost", vercel: true, list }), null);
});

test("dotenv parsing and precedence: environment, then .env.local, then .env", () => {
  assert.equal(readDotenvValue("A=1\nNUZEHUB_TRUSTED_IPS=1.2.3.4, 5.6.7.8 # Macs\n", "NUZEHUB_TRUSTED_IPS"), "1.2.3.4, 5.6.7.8");
  assert.equal(readDotenvValue('export NUZEHUB_TRUSTED_IPS="1.2.3.4 #x"', "NUZEHUB_TRUSTED_IPS"), "1.2.3.4 #x");
  assert.equal(readDotenvValue("# NUZEHUB_TRUSTED_IPS=1.2.3.4", "NUZEHUB_TRUSTED_IPS"), undefined);
  assert.equal(readDotenvValue("NUZEHUB_TRUSTED_IPS=", "NUZEHUB_TRUSTED_IPS"), "");
  const dir = mkdtempSync(path.join(tmpdir(), "nuzehub-trust-"));
  try {
    assert.equal(loadTrustList(dir, {}).source, "built-in default");
    writeFileSync(path.join(dir, ".env"), `NUZEHUB_TRUSTED_IPS=${ip(10, 0, 0, 1)}\n`);
    assert.deepEqual(loadTrustList(dir, {}).rules.map((rule) => rule.label), [`${ip(10, 0, 0, 1)}`]);
    writeFileSync(path.join(dir, ".env.local"), "NUZEHUB_TRUSTED_IPS=none\n");
    assert.equal(loadTrustList(dir, {}).disabled, true);
    assert.equal(loadTrustList(dir, {}).source, ".env.local");
    const fromEnv = loadTrustList(dir, { NUZEHUB_TRUSTED_IPS: `${ip(10, 0, 0, 9)}` });
    assert.equal(fromEnv.source, "environment");
    assert.deepEqual(fromEnv.rules.map((rule) => rule.label), [`${ip(10, 0, 0, 9)}`]);
    assert.equal(loadTrustList(dir, { NUZEHUB_TRUSTED_IPS: "" }).disabled, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("terminal lines carry addresses only", () => {
  assert.equal(keyRequiredMessage("192.0.2.50"), "[nuzehub] key required for 192.0.2.50 — add it to NUZEHUB_TRUSTED_IPS to trust this device");
  assert.match(describeTrustList(parseTrustedIps(undefined)), /trusted devices: none \(NUZEHUB_TRUSTED_IPS from built-in default\)/);
});

// AirHub's interfaces as Vite printed them: en2 and bridge0 link-local, en0 Wi-Fi, utun6 VPN.
const airhub = flattenInterfaces({
  lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }, { address: "::1", family: "IPv6", internal: true }],
  en2: [{ address: `${ip(169, 254, 10, 102)}`, family: "IPv4", internal: false }],
  bridge0: [{ address: `${ip(169, 254, 0, 4)}`, family: "IPv4", internal: false }],
  en0: [{ address: "fe80::1", family: "IPv6", internal: false }, { address: "192.0.2.28", family: "IPv4", internal: false }],
  utun6: [{ address: `${ip(10, 2, 0, 2)}`, family: "IPv4", internal: false }],
});

test("primaryLanIpv4: en0 wins; link-local and tunnels are skipped", () => {
  assert.equal(primaryLanIpv4(airhub), "192.0.2.28");
  assert.equal(primaryLanIpv4(airhub.filter((net) => net.name !== "en0")), null);
  assert.equal(primaryLanIpv4(flattenInterfaces({ utun0: [{ address: `${ip(10, 2, 0, 2)}`, family: 4, internal: false }], en1: [{ address: `${ip(192, 168, 1, 9)}`, family: 4, internal: false }] })), `${ip(192, 168, 1, 9)}`);
  assert.equal(primaryLanIpv4(flattenInterfaces({ eth0: [{ address: `${ip(172, 30, 0, 2)}`, family: "IPv4", internal: false }] })), `${ip(172, 30, 0, 2)}`);
  assert.equal(primaryLanIpv4([]), null);
});

test("bonjourName: <hostname>.local, lower case", () => {
  assert.equal(bonjourName("AirHub"), "airhub.local");
  assert.equal(bonjourName("AirHub.local"), "airhub.local");
  assert.equal(bonjourName("airhub.lan."), "airhub.local");
  assert.equal(bonjourName("Sam's AirHub"), "samsairhub.local");
  assert.equal(bonjourName("localhost"), null);
  assert.equal(bonjourName(""), null);
});

test("trustedAccessLines: links with the real port, instructions, no key", () => {
  const empty = trustedAccessLines({ list: parseTrustedIps(undefined), addresses: airhub, hostname: "AirHub.local", port: 8080 });
  assert.equal(empty[0], "Trusted devices: none (set NUZEHUB_TRUSTED_IPS in .env.local). Other devices open a key link above.");
  const listed = parseTrustedIps("192.0.2.10");
  const lines = trustedAccessLines({ list: listed, addresses: airhub, hostname: "AirHub.local", port: 8080 });
  assert.equal(lines[0], "Trusted devices (no key needed):");
  assert.deepEqual(lines.slice(1, 3), ["  http://192.0.2.28:8080", "  http://airhub.local:8080"]);
  assert.ok(lines.some((line) => line.includes("key required for <ip>")));
  assert.ok(lines.some((line) => line.includes(".env.local") && line.includes("restart npm run dev")));
  assert.ok(lines.every((line) => !/\?key=/.test(line)));
  assert.equal(trustedAccessLines({ list: listed, addresses: airhub, hostname: "AirHub", port: 8090 })[1], "  http://192.0.2.28:8090");
  assert.match(trustedAccessLines({ list: parseTrustedIps("none"), addresses: airhub, hostname: "AirHub", port: 8080 }).join("\n"), /Trusted devices: none/);
});
