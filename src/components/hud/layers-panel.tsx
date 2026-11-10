import { Crosshair, MapPin, RotateCcw } from "lucide-react";
import { HudOptBox } from "@/components/hud/controls";
import { HudPanel } from "@/components/hud/panel";
import { GLOBE_LAYERS, GLOBE_QUALITIES, patchGlobePrefs, toggleGlobeLayer, useGlobePrefs } from "@/lib/desk/globe-prefs";
import { useGlobe } from "@/lib/desk/globe-store";

export function LayersPanel({ className = "" }: { className?: string }) {
  const prefs = useGlobePrefs();
  const pinMode = useGlobe((s) => s.pinMode);
  const setPinMode = useGlobe((s) => s.setPinMode);
  const resetView = useGlobe((s) => s.resetView);
  return (
    <HudPanel label="Layers" meta="1–8" className={className} bodyClassName="p-2">
      <ul className="grid gap-px">
        {GLOBE_LAYERS.map((layer, index) => {
          const on = prefs.layers[layer.id];
          const disabled = layer.id === "terminator" && prefs.quality !== "photo";
          return (
            <li key={layer.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                disabled={disabled}
                title={layer.hint}
                onClick={() => toggleGlobeLayer(layer.id)}
                className="hud-opt group flex h-7 w-full items-center gap-2 rounded-[2px] px-1.5 text-left transition-colors hover:bg-surface-2 disabled:opacity-40"
              >
                <span className="hud-num w-3 text-[10px] text-muted">{index + 1}</span>
                <HudOptBox checked={on} />
                <span className={`flex-1 truncate text-[12.5px] ${on ? "text-fg" : "text-muted"}`}>{layer.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 border-t border-line pt-2">
        <p className="hud-label mb-1.5 !text-[9.5px]">Render · Q</p>
        <div className="grid grid-cols-3 gap-1">
          {GLOBE_QUALITIES.map((quality) => (
            <button key={quality.id} type="button" aria-pressed={prefs.quality === quality.id} onClick={() => patchGlobePrefs({ quality: quality.id })} className="hud-chip justify-center">
              {quality.label}
            </button>
          ))}
        </div>
        <div className="mt-1.5 grid grid-cols-3 gap-1">
          <button type="button" aria-pressed={prefs.autoRotate} onClick={() => patchGlobePrefs({ autoRotate: !prefs.autoRotate })} className="hud-chip justify-center" title="Slow auto-rotate when idle">
            <Crosshair className="size-3" /> Spin
          </button>
          <button type="button" aria-pressed={pinMode} onClick={() => setPinMode(!pinMode)} className="hud-chip justify-center" title="Drop a pin (P)">
            <MapPin className="size-3" /> Pin
          </button>
          <button type="button" onClick={resetView} className="hud-chip justify-center" title="Reset view (R)">
            <RotateCcw className="size-3" /> Reset
          </button>
        </div>
        {pinMode ? <p className="hud-label mt-2 text-warn">Click the globe to drop a pin</p> : null}
      </div>
    </HudPanel>
  );
}
