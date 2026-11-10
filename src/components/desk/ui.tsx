import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref, TextareaHTMLAttributes } from "react";
import { HudCheckbox, HudInput, HudRadio, HudTextArea, hudButtonClass } from "@/components/hud/controls";

/**
 * Page-level building blocks. They render the shared HUD primitives (components/hud/controls.tsx),
 * so every page panel matches the Ops overlays.
 */
export function Panel({
  title,
  kicker,
  action,
  children,
  className = "",
}: {
  title: string;
  kicker?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`hud-card ${className}`}>
      <div className="hud-card-head">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span aria-hidden className="size-1.5 shrink-0 self-center bg-accent shadow-[0_0_8px_var(--color-accent)]" />
          <h2 className="hud-label !text-fg">{title}</h2>
          {kicker ? <p className="hud-label">{kicker}</p> : null}
        </div>
        {action}
      </div>
      <div className="hud-card-body">{children}</div>
    </section>
  );
}

export function Button({
  tone = "ghost",
  className = "",
  type,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "solid" | "ghost" | "quiet" | "danger" }) {
  const variant = tone === "solid" ? "primary" : tone === "quiet" ? "quiet" : tone === "danger" ? "danger" : "default";
  return <button {...props} type={type ?? "button"} className={hudButtonClass(variant, false, className)} />;
}

export function IconButton({
  label,
  pressed = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={hudButtonClass("quiet", true)}
    >
      {children}
    </button>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <HudInput {...props} className={`w-full ${props.className ?? ""}`} />;
}

export function TextArea({ ref, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <HudTextArea ref={ref} {...props} className={`w-full ${props.className ?? ""}`} />;
}

/**
 * A choice. `kind="radio"` (default) for one-of-many groups, `kind="checkbox"` for independent toggles.
 * Rendered as the Layers-overlay box with a label; role + aria-checked keep it accessible.
 */
export function Chip({
  active,
  children,
  onClick,
  kind = "radio",
}: {
  active?: boolean;
  children: ReactNode;
  onClick?: () => void;
  kind?: "radio" | "checkbox";
}) {
  return kind === "checkbox" ? (
    <HudCheckbox checked={Boolean(active)} onChange={onClick}>
      {children}
    </HudCheckbox>
  ) : (
    <HudRadio checked={Boolean(active)} onChange={onClick}>
      {children}
    </HudRadio>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}
