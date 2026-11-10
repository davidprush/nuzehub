import { feature } from "topojson-client";
import worldAtlas from "world-atlas/countries-110m.json";
import { cleanGeometry } from "@/lib/desk/geo-clean";

const collection = feature(
  worldAtlas,
  (worldAtlas as { objects: { countries: unknown } }).objects.countries,
);

export const worldFeatures = collection.features
  .filter((item) => item.id !== undefined && item.id !== null)
  .map((item) => {
    const original = (item as { geometry?: { type: string; coordinates: unknown } | null }).geometry;
    const geometry = cleanGeometry(original);
    return geometry === original || !geometry ? item : { ...item, geometry };
  });

export const worldCollection = {
  type: "FeatureCollection" as const,
  features: worldFeatures,
};
