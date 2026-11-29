#!/usr/bin/env python3
"""New Transcripts screenshots: no #ffffff, dark-on-accent selection ink present."""
from __future__ import annotations

import os
import sys
from pathlib import Path

from PIL import Image

HUD_ON = (0x02, 0x10, 0x18)
GH_ON = (0x0D, 0x11, 0x17)
HUD_ACCENT = (0x5E, 0xE1, 0xFF)
GH_ACCENT = (0x44, 0x93, 0xF8)


def near(px, target, slop=14) -> bool:
    return all(abs(a - b) <= slop for a, b in zip(px[:3], target))


def main() -> None:
    folder = os.environ.get("NUZEHUB_YTE_SHOTS")
    if not folder:
        print("SKIP color-check (set NUZEHUB_YTE_SHOTS)")
        return
    paths = sorted(Path(folder).glob("transcripts-*.png"))
    if len(paths) < 8:
        print(f"FAIL expected 8 Transcripts shots, found {len(paths)}", file=sys.stderr)
        raise SystemExit(1)
    for path in paths:
        im = Image.open(path).convert("RGBA")
        pixels = list(im.getdata())
        whites = sum(1 for r, g, b, a in pixels if a and (r, g, b) == (255, 255, 255))
        if whites:
            print(f"FAIL {path.name} contains {whites} #ffffff pixels", file=sys.stderr)
            raise SystemExit(1)
        hud = "-hud" in path.name
        accent = HUD_ACCENT if hud else GH_ACCENT
        on = HUD_ON if hud else GH_ON
        accents = sum(1 for px in pixels if near(px, accent, 18))
        if accents < 20:
            print(f"FAIL {path.name} is missing the theme accent ({accents} pixels)", file=sys.stderr)
            raise SystemExit(1)
        if any(tag in path.name for tag in ("list", "search", "reader")):
            dark = sum(1 for px in pixels if near(px, on, 10))
            if dark < 5:
                print(f"FAIL {path.name} is missing dark-on-accent ink ({dark} pixels)", file=sys.stderr)
                raise SystemExit(1)
        print(f"OK {path.name} no #ffffff, accent={accents}")
    print(f"PASS {len(paths)} Transcripts shots")


if __name__ == "__main__":
    main()
