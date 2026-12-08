# Builds the 1.2.14 globe textures from the three-globe example images (NASA Blue Marble, public domain).
# MIT License. Copyright (c) 2026 David P. Rush <davidprush@gmail.com>
import sys
from PIL import Image, ImageEnhance
src, dst = sys.argv[1], sys.argv[2]
day = Image.open(f"{src}/earth-blue-marble.jpg").convert("RGB")
assert day.size == (4096, 2048), day.size
# Brighter and a little richer, once, at build time: midtone lift (gamma 0.86), +6% contrast, +10% saturation.
lut = [round(255 * ((i / 255) ** 0.86)) for i in range(256)]
day = day.point(lut * 3)
day = ImageEnhance.Contrast(day).enhance(1.06)
day = ImageEnhance.Color(day).enhance(1.10)
# Cap at 248 so no texel is pure white (ice and cloud tops read as soft white, never #ffffff).
day = day.point([min(i, 248) for i in range(256)] * 3)
day.save(f"{dst}/earth-day-4k.jpg", quality=88, optimize=True, progressive=True)
night = Image.open(f"{src}/earth-night.jpg").convert("RGB")
assert night.size == (4096, 2048), night.size
night = night.point([min(i, 248) for i in range(256)] * 3)
night.save(f"{dst}/earth-night-4k.jpg", quality=86, optimize=True, progressive=True)
print("day", day.size, "max", max(hi for _lo, hi in day.getextrema()), "night max", max(hi for _lo, hi in night.getextrema()))
