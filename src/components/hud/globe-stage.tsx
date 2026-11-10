import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { FlatMap } from "@/components/hud/flat-map";
import { useGlobePrefs } from "@/lib/desk/globe-prefs";

// One retry: a dev-server dep re-optimise (or a flaky network) can fail the first chunk fetch.
const GlobeView = lazy(() =>
  import("@/components/hud/globe-view").catch(
    () => new Promise<typeof import("@/components/hud/globe-view")>((resolve, reject) => {
      window.setTimeout(() => import("@/components/hud/globe-view").then(resolve, reject), 1200);
    }),
  ),
);

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

class GlobeBoundary extends Component<{ onError: (error: unknown) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Fixed full-bleed layer behind every view. Mounts the 3D globe in the browser only (never during SSR),
 * as a lazy chunk, and falls back to the 2D d3 map when WebGL is missing or the globe throws.
 */
export function GlobeStage({ covered }: { covered: boolean }) {
  const prefs = useGlobePrefs();
  const [mounted, setMounted] = useState(false);
  const [webgl, setWebgl] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const [booted, setBooted] = useState(false);

  useEffect(() => {
    setMounted(true);
    setWebgl(hasWebGL());
  }, []);

  const flat = prefs.quality === "flat" || !webgl || Boolean(failure);

  return (
    <div aria-hidden={covered ? true : undefined} className="fixed inset-0 z-0 overflow-hidden">
      {!mounted ? null : flat ? (
        <div className="absolute inset-0 flex items-center justify-center pt-10 pl-14">
          <div className="w-full max-w-[calc((100vh-6rem)*1.92)] px-[22rem] max-[1279px]:px-[19rem]">
            <FlatMap showZoom={false} className="opacity-95" />
          </div>
          {failure || !webgl ? (
            <p className="hud-label absolute bottom-12 left-1/2 -translate-x-1/2 text-warn">
              {webgl ? "Globe could not start · showing the flat map" : "WebGL unavailable · showing the flat map"}
            </p>
          ) : null}
        </div>
      ) : (
        <GlobeBoundary
          onError={(error) => {
            setFailure(error instanceof Error ? error.message : "Globe error");
          }}
        >
          <Suspense fallback={null}>
            <GlobeView covered={covered} onReady={() => setBooted(true)} />
          </Suspense>
        </GlobeBoundary>
      )}
      {mounted && !flat && !booted ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="grid place-items-center gap-3">
            <div className="size-40 rounded-full border border-[color-mix(in_srgb,var(--color-accent)_35%,transparent)] shadow-[0_0_60px_rgb(94_225_255/0.15)_inset] hud-pulse" />
            <p className="hud-label text-accent">Initializing globe…</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
