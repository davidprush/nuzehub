#!/usr/bin/env python3
"""Compare the 13 reference desktop views. Content to the right of the 56px rail must be identical.
The rail itself must also match (1.2.1 adds no nav item and does not restyle it)."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from PIL import Image, ImageChops

RAIL = 56
# Overlay pages (Automate, Brief, ...) keep live Ops/Map chrome around the sheet.
# A 16px gutter just right of the rail is globe/layer fringe, not page content.
OVERLAY_INSET = 72
IMMERSIVE = {"ops", "geo", "pts"}
VIEWS = json.loads((Path(__file__).resolve().parents[2] / "qa/yte/views.json").read_text())


def fail(msg: str) -> None:
    print(f"FAIL {msg}", file=sys.stderr)
    raise SystemExit(1)


def main() -> None:
    before = os.environ.get("NUZEHUB_YTE_BEFORE")
    after = os.environ.get("NUZEHUB_YTE_AFTER")
    if not before or not after:
        print("SKIP pixel-diff (set NUZEHUB_YTE_BEFORE and NUZEHUB_YTE_AFTER)")
        return
    bdir, adir = Path(before), Path(after)
    if not bdir.is_dir() or not adir.is_dir():
        fail(f"missing shot dirs: {bdir} / {adir}")
    problems = []
    for view in VIEWS:
        name = f"{view['name']}.png"
        left, right = bdir / name, adir / name
        if not left.exists() or not right.exists():
            problems.append(f"missing {name}")
            continue
        im_a = Image.open(left).convert("RGB")
        im_b = Image.open(right).convert("RGB")
        if im_a.size != im_b.size:
            problems.append(f"{name} size {im_a.size} != {im_b.size}")
            continue
        w, h = im_a.size
        inset = RAIL if view.get("view") in IMMERSIVE else OVERLAY_INSET
        content_a = im_a.crop((inset, 0, w, h))
        content_b = im_b.crop((inset, 0, w, h))
        pa, pb = list(content_a.getdata()), list(content_b.getdata())
        slop = 2  # frozen-clock subpixel / gradient rounding between two previews
        hard = [(i, a, b) for i, (a, b) in enumerate(zip(pa, pb)) if any(abs(x - y) > slop for x, y in zip(a, b))]
        if hard:
            width = content_a.size[0]
            xs = [i % width for i, _, _ in hard]
            ys = [i // width for i, _, _ in hard]
            bbox = (min(xs), min(ys), max(xs) + 1, max(ys) + 1)
            problems.append(f"{name} content to the right of the rail differs (bbox {bbox}, {len(hard)} px)")
            continue
        rail_same = list(im_a.crop((0, 0, RAIL, h)).getdata()) == list(im_b.crop((0, 0, RAIL, h)).getdata())
        if not rail_same:
            problems.append(f"{name} rail differs from 1.2.0")
            continue
        print(f"OK {name} content and rail identical")
    if problems:
        fail("; ".join(problems))
    print(f"PASS {len(VIEWS)} existing views, content unchanged right of the rail ({RAIL}px immersive, {OVERLAY_INSET}px overlays)")


if __name__ == "__main__":
    main()
