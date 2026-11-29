#!/usr/bin/env python3
"""Decide whether a 1440x900 Transcripts screenshot shows the OPEN reader.

The 1.2.0 official reader shots accidentally show the list: they have no Watch
control and none of the open-note transcript lines. An open reader must show
either a "Watch on" control (when OCR can read it) or the fixture's timestamped
body lines ("This second demo", "source filters", "still synthetic").
Those lines are the visible form of the `&t=` links the harness waits for.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

TESS = "/opt/homebrew/bin/tesseract"
WATCH = re.compile(r"Watch on", re.I)
# Phrases that appear only on the open Demo two note, not on the channel list.
LINES = [
    re.compile(r"This second demo", re.I),
    re.compile(r"source filters", re.I),
    re.compile(r"still synthetic", re.I),
    re.compile(r"Auto captions only", re.I),
]
STAMP = re.compile(r"\b\d{1,2}:\d{2}(?::\d{2})?\b")
TPARAM = re.compile(r"&t=")


def ocr(path: Path) -> str:
    chunks: list[str] = []
    for psm in (6, 11, 4):
        result = subprocess.run(
            [TESS, str(path), "stdout", "--psm", str(psm)],
            capture_output=True,
            text=True,
        )
        if result.stdout:
            chunks.append(result.stdout)
    return "\n".join(chunks)


def inspect(path: Path) -> dict:
    text = ocr(path)
    watch = bool(WATCH.search(text))
    line_hits = [rx.pattern for rx in LINES if rx.search(text)]
    stamps = STAMP.findall(text)
    tparam = bool(TPARAM.search(text))
    open_reader = watch or bool(line_hits)
    return {
        "path": str(path),
        "open": open_reader,
        "watch_on": watch,
        "line_hits": line_hits,
        "timestamps": len(stamps),
        "t_param": tparam,
    }


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: reader-open.py <png> [png...]", file=sys.stderr)
        return 2
    rc = 0
    for arg in sys.argv[1:]:
        path = Path(arg)
        info = inspect(path)
        state = "OPEN" if info["open"] else "NOT-OPEN"
        hits = ",".join(info["line_hits"]) or "-"
        print(
            f"{state} {path} watch_on={int(info['watch_on'])} "
            f"lines={hits} timestamps={info['timestamps']} t_param={int(info['t_param'])}"
        )
        if not info["open"]:
            rc = 1
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
