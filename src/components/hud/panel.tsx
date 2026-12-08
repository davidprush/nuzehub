import type { ComponentType, CSSProperties, ReactNode, Ref } from "react";

/** Glass HUD panel with a mono header strip. */
export function HudPanel({
  label,
  meta,
  action,
  icon: Icon,
  children,
  className = "",
  bodyClassName = "",
  bodyRef,
  overlay,
  footer,
  style,
}: {
  label: string;
  meta?: ReactNode;
  action?: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  bodyRef?: Ref<HTMLDivElement>;
  overlay?: ReactNode;
  /** A strip below the body that takes its own room (nothing is drawn over the body). 1.2.13. */
  footer?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <section className={`hud-panel hud-in pointer-events-auto flex min-h-0 flex-col ${className}`} aria-label={label} style={style}>
      <header className="hud-head shrink-0">
        <div className="flex min-w-0 items-center gap-2">
          <span aria-hidden className="size-1.5 shrink-0 bg-accent shadow-[0_0_8px_var(--color-accent)]" />
          {Icon ? <Icon aria-hidden className="size-3.5 shrink-0 text-accent" /> : null}
          <h2 className="hud-label truncate !text-fg">{label}</h2>
          {meta ? <span className="hud-label truncate">{meta}</span> : null}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-1">{action}</div> : null}
      </header>
      <div ref={bodyRef} className={`min-h-0 flex-1 ${bodyClassName}`}>
        {children}
      </div>
      {footer}
      {overlay}
    </section>
  );
}

export function Stat({ label, value, tone = "" }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0 rounded-[2px] border border-line bg-[color-mix(in_srgb,var(--color-bg)_45%,transparent)] px-2 py-1.5">
      <p className="hud-label truncate !text-[9px] !tracking-[0.06em]">{label}</p>
      <p className={`hud-num mt-0.5 text-lg leading-none font-medium ${tone || "text-fg"}`}>{value}</p>
    </div>
  );
}

export function Spark({ points, up, className = "" }: { points: { close: number }[]; up: boolean; className?: string }) {
  if (points.length < 2) return <span className={className} />;
  const values = points.map((point) => point.close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const d = values.map((value, index) => `${((index / (values.length - 1)) * 100).toFixed(2)},${(28 - ((value - min) / span) * 26 - 1).toFixed(2)}`).join(" ");
  return (
    <svg viewBox="0 0 100 28" preserveAspectRatio="none" className={className} aria-hidden>
      <polyline points={d} fill="none" stroke={up ? "var(--color-up)" : "var(--color-down)"} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function ageLabel(iso: string | null | number, now = Date.now()): string {
  if (iso === null) return "";
  const at = typeof iso === "number" ? iso : Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const minutes = Math.max(0, (now - at) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${Math.round(minutes)}m`;
  if (minutes < 60 * 48) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}
