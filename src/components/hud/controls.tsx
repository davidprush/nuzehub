import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

/**
 * Shared HUD controls. They reproduce the reference Ops overlays exactly:
 * buttons = the SITREP "BRIEF ↗" / Layers "PHOTO" chips, inputs = the status-bar search box,
 * checkboxes = the Layers toggles, radios = the same frame drawn as a diamond.
 * Styling lives in styles.css (`.hud-btn`, `.hud-input`, `.hud-opt`, `.hud-row`, `.hud-card`).
 */

export type HudButtonVariant = "default" | "primary" | "quiet" | "danger" | "link";

export function hudButtonClass(variant: HudButtonVariant = "default", icon = false, extra = "") {
  return ["hud-btn", variant !== "default" ? `hud-btn--${variant}` : "", icon ? "hud-btn--icon" : "", extra].filter(Boolean).join(" ");
}

export function HudButton({
  variant = "default",
  icon = false,
  className = "",
  type,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: HudButtonVariant; icon?: boolean }) {
  return <button {...props} type={type ?? "button"} className={hudButtonClass(variant, icon, className)} />;
}

export function HudInput({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`hud-input ${className}`} />;
}

export function HudTextArea({ className = "", ref, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea ref={ref} {...props} className={`hud-input hud-input--area ${className}`} />;
}

export function HudSelect({ className = "", ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`hud-input hud-input--select ${className}`} />;
}

/** The Layers-overlay box. `kind="radio"` draws the diamond variant for single-choice groups. */
export function HudOptBox({ checked, kind = "checkbox" }: { checked: boolean; kind?: "checkbox" | "radio" }) {
  return <span aria-hidden className={`hud-opt-box ${kind === "radio" ? "hud-opt-box--radio" : ""}`} data-checked={checked ? "" : undefined} />;
}

function Opt({
  kind,
  checked,
  onChange,
  children,
  disabled,
  title,
  className = "",
}: {
  kind: "checkbox" | "radio";
  checked: boolean;
  onChange?: () => void;
  children: ReactNode;
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role={kind}
      aria-checked={checked}
      disabled={disabled}
      title={title}
      onClick={onChange}
      className={`hud-opt ${className}`}
    >
      <HudOptBox checked={checked} kind={kind} />
      <span className="hud-opt-label">{children}</span>
    </button>
  );
}

export function HudCheckbox(props: { checked: boolean; onChange?: () => void; children: ReactNode; disabled?: boolean; title?: string; className?: string }) {
  return <Opt kind="checkbox" {...props} />;
}

export function HudRadio(props: { checked: boolean; onChange?: () => void; children: ReactNode; disabled?: boolean; title?: string; className?: string }) {
  return <Opt kind="radio" {...props} />;
}

/** Wrap HudRadio options so assistive tech reads them as one choice. */
export function HudRadioGroup({ label, children, className = "" }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={`flex flex-wrap items-center gap-x-1 gap-y-0.5 ${className}`}>
      {children}
    </div>
  );
}

/** Mono uppercase section label, as in the overlay headers ("WORLD DEVELOPMENTS", "RENDER · Q"). */
export function HudSectionLabel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`hud-label ${className}`}>{children}</p>;
}

/** A list row in the Intel feed / Watchlist style: hairline separator, hover tint, accent when selected. */
export function hudRowClass(selected = false, extra = "") {
  return `hud-row ${selected ? "hud-row--on" : ""} ${extra}`;
}

export { Stat as HudStat } from "@/components/hud/panel";
