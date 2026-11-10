import { FlatMap } from "@/components/hud/flat-map";
import { Inspector } from "@/components/hud/inspector";
import { LayersPanel } from "@/components/hud/layers-panel";
import { AlertsTicker, DayDock, IntelFeed, MarketTape, SitrepPanel, WatchPanel } from "@/components/hud/ops-panels";
import { useDesktop } from "@/components/hud/use-desktop";
import { useDesk } from "@/lib/desk/store";

/** Ops home: HUD panels floating around the live globe (the globe itself lives in the shell's stage). */
export function OpsHome() {
  const desktop = useDesktop();
  // A page overlay (Brief, News, ...) is open on top of Ops: it takes the inspector's place in the centre.
  const overlay = useDesk((s) => s.view) !== "ops";
  if (!desktop) return <OpsMobile />;
  return (
    <div className="pointer-events-none fixed top-10 right-0 bottom-0 left-14 z-10">
      <div data-hud-zone="left" className="absolute top-3 bottom-11 left-3 hidden w-[19rem] flex-col gap-2 lg:flex 2xl:w-[21rem]">
        <SitrepPanel className="min-h-0 flex-1" />
        <LayersPanel className="shrink-0" />
      </div>
      <div data-hud-zone="right" className="absolute top-3 right-3 bottom-11 flex w-[21rem] flex-col gap-2 2xl:w-[23rem]">
        <IntelFeed className="min-h-0 flex-[3]" />
        <WatchPanel className="min-h-0 flex-[2]" />
      </div>
      <div className="absolute top-3 right-[22.5rem] left-3 lg:left-[20.5rem] 2xl:right-[24.5rem] 2xl:left-[22.5rem]">
        <div data-hud-zone="top" className="mx-auto w-full max-w-[44rem]">
          <AlertsTicker className="w-full" />
        </div>
        {overlay ? null : (
          <div className="mt-2 flex justify-start">
            <Inspector className="w-[20rem] max-w-full" />
          </div>
        )}
      </div>
      <div className="absolute right-[22.5rem] bottom-11 left-3 flex justify-center lg:left-[20.5rem] 2xl:right-[24.5rem] 2xl:left-[22.5rem]">
        <div data-hud-zone="bottom" className="w-full max-w-[44rem]">
          <DayDock className="w-full" />
        </div>
      </div>
      <div data-hud-zone="bottom" className="absolute inset-x-0 bottom-0">
        <MarketTape />
      </div>
    </div>
  );
}

function OpsMobile() {
  return (
    <div className="grid gap-3">
      <AlertsTicker className="w-full" />
      <div className="hud-panel overflow-hidden">
        <FlatMap />
      </div>
      <Inspector />
      <SitrepPanel />
      <DayDock />
      <IntelFeed className="max-h-[32rem]" />
      <WatchPanel className="max-h-[24rem]" />
      <LayersPanel />
    </div>
  );
}
