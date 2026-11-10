declare module "d3-geo" {
  export type GeoPermissibleObjects = object;
  export type GeoProjection = {
    (point: [number, number]): [number, number] | null;
    invert?: (point: [number, number]) => [number, number] | null;
    fitExtent(extent: [[number, number], [number, number]], object: GeoPermissibleObjects): GeoProjection;
  };
  export function geoNaturalEarth1(): GeoProjection;
  export function geoPath(projection: GeoProjection): (object: object) => string | null;
}

declare module "topojson-client" {
  export function feature(topology: unknown, object: unknown): { features: { id?: string | number }[] };
}
