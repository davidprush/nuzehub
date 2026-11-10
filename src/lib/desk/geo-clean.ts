/**
 * world-atlas 110m ships a few zero-area slivers (North Korea has a MultiPolygon part whose ring is
 * one point repeated four times). three-globe's hex layer hands every ring to h3-js polygonToCells,
 * which throws "The operation failed…" (H3 code 1) on those, so the Tactical globe logged uncaught
 * errors. Drop rings that do not enclose any area before the features reach the globe or flat map.
 */
type Ring = number[][];
type Geometry = { type: string; coordinates: unknown } | null | undefined;

function distinctPoints(ring: Ring): number {
  return new Set(ring.map((point) => `${point[0]},${point[1]}`)).size;
}

/** A ring needs at least three distinct points to enclose an area. */
export function isUsableRing(ring: unknown): boolean {
  return Array.isArray(ring) && ring.length >= 4 && distinctPoints(ring as Ring) >= 3;
}

/** Remove degenerate parts; returns null when nothing usable is left. */
export function cleanGeometry<G extends Geometry>(geometry: G): G | null {
  if (!geometry) return null;
  if (geometry.type === "Polygon") {
    const rings = geometry.coordinates as Ring[];
    if (!isUsableRing(rings[0])) return null;
    return { ...geometry, coordinates: rings.filter(isUsableRing) };
  }
  if (geometry.type === "MultiPolygon") {
    const parts = (geometry.coordinates as Ring[][])
      .filter((polygon) => isUsableRing(polygon[0]))
      .map((polygon) => polygon.filter(isUsableRing));
    if (parts.length === 0) return null;
    return { ...geometry, coordinates: parts };
  }
  return geometry;
}
