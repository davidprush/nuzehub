/** Build http(s)://host[:port]/[path]?key=… from a host, host:port, or full URL. */
export function joinAddress(input: string, key: string, port = 8080): string | null {
  const trimmed = input.trim();
  const secret = key.trim();
  if (!trimmed || !secret) return null;
  let url: URL;
  try {
    if (/^https?:\/\//i.test(trimmed)) url = new URL(trimmed);
    else if (trimmed.startsWith("[")) url = new URL(`http://${trimmed}`);
    else {
      const colon = trimmed.lastIndexOf(":");
      const hasPort = colon > 0 && /^\d{1,5}$/.test(trimmed.slice(colon + 1)) && !trimmed.includes("]");
      url = new URL(`http://${hasPort ? trimmed : `${trimmed}:${port}`}`);
    }
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname || /\s/.test(url.hostname)) return null;
  url.search = "";
  url.hash = "";
  url.searchParams.set("key", secret);
  return url.toString();
}

export function lanHostOk(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return true;
  return joinAddress(trimmed, "check", 8080) !== null;
}
