import { COUNTRIES, countryById, type Country } from "@/lib/desk/gazetteer";
import type { MapArticle } from "@/lib/desk/types";

export type Placeable = {
  url: string;
  title: string;
  text: string;
  source: string;
};

type Alias = { country: Country; phrase: string };

const ALIASES: Alias[] = COUNTRIES.flatMap((country) => {
  const phrases = new Set<string>([norm(country.name), ...country.aliases.map(norm)].filter(keepPhrase));
  return [...phrases].map((phrase) => ({ country, phrase }));
}).sort((a, b) => b.phrase.length - a.phrase.length);

function keepPhrase(phrase: string): boolean {
  if (!phrase) return false;
  if (phrase.length >= 4) return true;
  return phrase === "uk" || phrase === "usa" || phrase === "uae" || phrase === "drc" || phrase === "prc";
}

export function norm(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

type Hit = { country: Country; index: number; length: number; inTitle: boolean };

export function detectCountries(title: string, text: string): Country[] {
  const titleN = norm(title);
  const bodyN = norm(`${title} ${text}`);
  if (!bodyN) return [];
  const hits: Hit[] = [];
  for (const alias of ALIASES) {
    const re = new RegExp(`\\b${escapeRegExp(alias.phrase)}\\b`, "i");
    const inTitle = re.test(titleN);
    const found = re.exec(bodyN);
    if (!found) continue;
    hits.push({ country: alias.country, index: found.index, length: alias.phrase.length, inTitle });
  }
  const kept = hits.filter(
    (hit) =>
      !hits.some(
        (other) =>
          other !== hit &&
          other.length > hit.length &&
          hit.index >= other.index &&
          hit.index + hit.length <= other.index + other.length,
      ),
  );
  const scored = new Map<string, { country: Country; score: number }>();
  for (const hit of kept) {
    const score = hit.length + (hit.inTitle ? 24 : 0);
    const prev = scored.get(hit.country.id);
    if (!prev || score > prev.score) scored.set(hit.country.id, { country: hit.country, score });
  }
  let list = [...scored.values()].sort((a, b) => b.score - a.score).map((item) => item.country);
  const blob = bodyN;
  const georgiaCountry = /tbilisi|caucasus|abkhazia|ossetia|sakartvelo|republic of georgia|\bgeorgian\b/.test(blob);
  if (!georgiaCountry) list = list.filter((country) => country.iso2 !== "GE");
  const north = /north korea|dprk|pyongyang/.test(blob);
  const south = /south korea|seoul/.test(blob);
  if (north && !south) list = list.filter((country) => country.iso2 !== "KR");
  if (south && !north) list = list.filter((country) => country.iso2 !== "KP");
  if (!north && !south && list.some((country) => country.iso2 === "KR")) list = list.filter((country) => country.iso2 !== "KP");
  return list.slice(0, 3);
}

export function countriesFor(item: Placeable, placementId?: string): Country[] {
  if (placementId) {
    const forced = countryById(placementId);
    return forced ? [forced] : [];
  }
  return detectCountries(item.title, item.text);
}

export function articleFrom(item: Placeable, country: Country): MapArticle {
  return {
    url: item.url,
    title: item.title.slice(0, 240),
    countryId: country.id,
    lon: country.lon,
    lat: country.lat,
    source: item.source.slice(0, 120),
  };
}
