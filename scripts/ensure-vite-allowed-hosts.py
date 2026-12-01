#!/usr/bin/env python3
"""Ensure vite.config.ts server.allowedHosts is the official line, once.

Idempotent. Cases:
- exact line already present once → leave the file unchanged
- line absent, or old stock config (no allowedHosts) → insert once in the server block
- duplicates or a different allowedHosts value (including true) → one official line

Used after the 1.2.x update find/cp and after a fresh ditto so a future installer cannot
wipe or duplicate the line.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

LINE = 'allowedHosts: ["airhub.local", ".local"],'
AH_LINE_RE = re.compile(r"^[ \t]*allowedHosts:[ \t]*[^\n]*\n", re.M)
EXACT_RE = re.compile(r"^[ \t]*" + re.escape(LINE) + r"[ \t]*\n?$")


def find_server_block(src: str):
    m = re.search(r"^  server: \{", src, re.M)
    if not m:
        return None
    start = m.start()
    brace = src.find("{", start)
    depth = 0
    for i in range(brace, len(src)):
        if src[i] == "{":
            depth += 1
        elif src[i] == "}":
            depth -= 1
            if depth == 0:
                return start, brace + 1, i
    return None


def ensure_text(src: str) -> tuple[str, bool]:
    found = find_server_block(src)
    if not found:
        raise SystemExit("vite.config.ts: no server: { block found")
    _start, body_start, body_end = found
    body = src[body_start:body_end]
    matches = AH_LINE_RE.findall(body)
    if len(matches) == 1 and EXACT_RE.match(matches[0]):
        return src, False
    stripped = AH_LINE_RE.sub("", body)
    insert = f"    {LINE}\n"
    m = re.search(r"\n    strictPort: true,\n", stripped)
    if m:
        inserted = stripped[: m.end()] + insert + stripped[m.end() :]
    elif stripped.startswith("\n"):
        inserted = "\n" + insert + stripped[1:]
    else:
        inserted = "\n" + insert + stripped
    text = src[:body_start] + inserted + src[body_end:]
    return text, text != src


def ensure_file(path: Path) -> bool:
    src = path.read_text(encoding="utf-8")
    text, changed = ensure_text(src)
    if changed:
        path.write_text(text, encoding="utf-8")
    return changed


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: ensure-vite-allowed-hosts.py <vite.config.ts>", file=sys.stderr)
        return 2
    path = Path(argv[1])
    changed = ensure_file(path)
    print(
        "vite.config.ts: allowedHosts line present once"
        + (" (updated)" if changed else " (unchanged)")
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
