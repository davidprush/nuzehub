import type { ReactNode } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Crosshair, ExternalLink, X } from "lucide-react";
import { ageLabel } from "@/components/hud/panel";
import { openTarget } from "@/components/hud/use-nav-landing";
import { COUNTRIES, countryById } from "@/lib/desk/gazetteer";
import { useGlobe } from "@/lib/desk/globe-store";
import { useMapData } from "@/lib/desk/map-data";
import { useDesk } from "@/lib/desk/store";

function coord(lat: number, lng: number): string {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lng >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(2)}°${ns} ${Math.abs(lng).toFixed(2)}°${ew}`;
}

/** Details for whatever is selected on the globe or flat map. `editable` adds country re-assignment and pin editing. */
export function Inspector({ editable = false, className = "" }: { editable?: boolean; className?: string }) {
  const map = useMapData();
  const selected = useGlobe((s) => s.selected);
  const select = useGlobe((s) => s.select);
  const pins = useDesk((s) => s.mapPins) ?? [];
  const patchMapPin = useDesk((s) => s.patchMapPin);
  const removeMapPin = useDesk((s) => s.removeMapPin);
  const setMapPlacement = useDesk((s) => s.setMapPlacement);

  if (!selected) return null;

  const close = (
    <button type="button" aria-label="Close inspector" onClick={() => select(null)} className="inline-flex size-7 items-center justify-center text-muted hover:text-fg">
      <X className="size-3.5" />
    </button>
  );

  if (selected.type === "pin") {
    const pin = pins.find((item) => item.id === selected.id);
    if (!pin) return null;
    return (
      <Frame className={className} kicker="Pin" right={close}>
        <h3 className="text-base font-semibold text-fg">{pin.title || "Pin"}</h3>
        <p className="hud-num mt-1 text-[11px] text-muted">{coord(pin.lat, pin.lon)}</p>
        {editable ? (
          <div className="mt-3 grid gap-2">
            <label className="hud-label grid gap-1">
              Title
              <input value={pin.title} onChange={(event) => patchMapPin(pin.id, { title: event.target.value })} className="h-8 rounded-[2px] border border-line bg-[color-mix(in_srgb,var(--color-bg)_60%,transparent)] px-2 font-sans text-sm tracking-normal text-fg normal-case" />
            </label>
            <label className="hud-label grid gap-1">
              Note
              <textarea rows={3} value={pin.note} onChange={(event) => patchMapPin(pin.id, { note: event.target.value })} className="rounded-[2px] border border-line bg-[color-mix(in_srgb,var(--color-bg)_60%,transparent)] px-2 py-1 font-sans text-sm tracking-normal text-fg normal-case" />
            </label>
            <button type="button" className="hud-chip w-max text-down" onClick={() => { removeMapPin(pin.id); select(null); }}>
              Remove pin
            </button>
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted">{pin.note.trim() || "No note yet. Open Map to edit."}</p>
        )}
      </Frame>
    );
  }

  if (selected.type === "article") {
    const article = map.displayed.find((item) => item.url === selected.url);
    if (!article) return null;
    const location = map.locations.find((item) => item.articles.some((entry) => entry.url === article.url));
    const siblings = location?.articles ?? [article];
    const index = Math.max(0, siblings.findIndex((item) => item.url === article.url));
    const country = countryById(article.countryId);
    const step = (delta: number) => {
      const next = siblings[(index + delta + siblings.length) % siblings.length];
      if (next) select({ type: "article", url: next.url });
    };
    return (
      <Frame className={className} kicker={country?.name ?? "Story"} right={close}>
        <a href={article.url} target="_blank" rel="noreferrer" className="block text-[15px] leading-snug font-semibold text-fg hover:text-accent">
          {article.title}
        </a>
        <p className="hud-num mt-1.5 text-[11px] text-muted">
          {article.source}
          {map.publishedAt.has(article.url) ? ` · ${ageLabel(map.publishedAt.get(article.url)!)} ago` : ""}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <a href={article.url} target="_blank" rel="noreferrer" className="hud-chip !text-accent">
            Open <ExternalLink className="size-3" />
          </a>
          <button type="button" data-deeplink="news" className="hud-chip" title="Show this story on News" onClick={() => openTarget({ view: "news", storyId: "", url: article.url, title: article.title })}>
            In News <ArrowUpRight className="size-3" />
          </button>
          {country ? (
            <button type="button" className="hud-chip" onClick={() => select({ type: "country", id: country.id }, { lat: country.lat, lng: country.lon, altitude: 1.55 })}>
              <Crosshair className="size-3" /> {country.iso2}
            </button>
          ) : null}
          {siblings.length > 1 ? (
            <span className="ml-auto flex items-center gap-1">
              <span className="hud-num text-[11px] text-muted">
                {index + 1}/{siblings.length}
              </span>
              <button type="button" aria-label="Previous story here" className="hud-chip w-7 justify-center px-0" onClick={() => step(-1)}>
                <ChevronLeft className="size-3.5" />
              </button>
              <button type="button" aria-label="Next story here" className="hud-chip w-7 justify-center px-0" onClick={() => step(1)}>
                <ChevronRight className="size-3.5" />
              </button>
            </span>
          ) : null}
        </div>
      </Frame>
    );
  }

  const country = countryById(selected.id);
  const articles = map.displayed.filter((item) => item.countryId === selected.id);
  const mentions = map.counts.get(selected.id) ?? 0;
  const rank = map.ranked.findIndex((item) => item.country.id === selected.id);
  return (
    <Frame className={className} kicker={`Country${country ? ` · ${country.iso2}` : ""}`} right={close}>
      <h3 className="text-xl leading-tight font-semibold text-fg">{country?.name ?? "Country"}</h3>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        <Mini label="Stories" value={String(mentions)} />
        <Mini label="Rank" value={rank >= 0 ? `#${rank + 1}` : "—"} />
        <Mini label="Primary" value={String(articles.length)} />
      </div>
      {country ? <p className="hud-num mt-2 text-[11px] text-muted">{coord(country.lat, country.lon)}</p> : null}
      {articles.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No story names this country as its main place. Mentions still count toward the heat.</p>
      ) : (
        <ul className="hud-scroll mt-3 grid max-h-[min(22rem,40vh)] gap-1 overflow-y-auto pr-1">
          {articles.map((article) => (
            <li key={article.url} className="border-l border-line pl-2 hover:border-accent">
              <button type="button" className="block text-left text-[13px] leading-snug text-fg hover:text-accent" onClick={() => select({ type: "article", url: article.url }, { lat: article.lat, lng: article.lon, altitude: 1.5 })}>
                {article.title}
              </button>
              <p className="hud-num text-[10.5px] text-muted">{article.source}</p>
              {editable ? (
                <select
                  aria-label={`Country for ${article.title}`}
                  className="mt-1 h-7 w-full rounded-[2px] border border-line bg-[color-mix(in_srgb,var(--color-bg)_70%,transparent)] px-1 text-xs text-fg"
                  value={map.placementFor.get(article.url) ?? article.countryId}
                  onChange={(event) => setMapPlacement(article.url, event.target.value)}
                >
                  {COUNTRIES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[2px] border border-line px-1.5 py-1">
      <p className="hud-label !text-[9px]">{label}</p>
      <p className="hud-num text-sm text-fg">{value}</p>
    </div>
  );
}

function Frame({ kicker, right, children, className }: { kicker: string; right: ReactNode; children: ReactNode; className: string }) {
  return (
    <section className={`hud-panel hud-in pointer-events-auto p-3 ${className}`} aria-label="Inspector">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="hud-label truncate text-accent">
          <span className="text-muted">Inspector ▸ </span>
          {kicker}
        </p>
        {right}
      </div>
      {children}
    </section>
  );
}
