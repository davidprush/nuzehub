# Globe textures

Bundled locally so the globe needs no CDN or API key at runtime.

- `earth-day.jpg`, `earth-night.jpg`, `earth-bump.jpg`, `night-sky.jpg` are resized copies of the example
  images shipped in the `three-globe` npm package (MIT, https://github.com/vasturiano/three-globe).
  The Earth imagery is derived from NASA Visible Earth / Blue Marble (public domain, NASA).
- 1.2.14: `earth-day-4k.jpg` (4096x2048) is the package's `earth-blue-marble.jpg` with a one-time midtone lift
  (gamma 0.86), +6% contrast and +10% saturation; `earth-night-4k.jpg` (4096x2048) is the package's
  `earth-night.jpg` re-encoded. Made by `scripts/make-globe-textures.py`. The globe uses these two; the 2048 copies
  stay for older builds and the flat map.
