/**
 * 1.2.16: one bad value must not take the whole desk down. Every page (and the larger panels inside the Transcripts page)
 * sits in its own boundary: a render error shows a small HUD card with the reason, Try again and Back to Ops, and the
 * rail, the top bar and every other page keep working. The router-level boundary (lib/error-component.tsx) stays as the
 * last resort for a crash in the shell itself.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { HudButton } from "@/components/hud/controls";

function boundaryMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "An unexpected error occurred.";
}

type Props = {
  /** What the user calls it ("Transcripts", "Sync and health"). */
  name: string;
  children: ReactNode;
  /** When this value changes (new data, another page) a failed boundary tries to render again. */
  resetKey?: unknown;
  /** A small card for a panel inside a page; the default fills the page. */
  compact?: boolean;
  /** Render nothing on failure (background runners that draw nothing anyway). */
  silent?: boolean;
  /** Adds a Back to Ops button (pages only). */
  onBack?: () => void;
};

type State = { error: unknown; failed: boolean };

export class PanelBoundary extends Component<Props, State> {
  state: State = { error: null, failed: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`[nuzehub] ${this.props.name} could not be shown:`, boundaryMessage(error), info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.failed && !Object.is(prev.resetKey, this.props.resetKey)) this.setState({ error: null, failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.silent) return null;
    const { name, compact, onBack } = this.props;
    return (
      <section
        role="alert"
        data-panel-error={name}
        className={`hud-card ${compact ? "" : "mx-auto my-4 max-w-xl"}`}
      >
        <div className="hud-card-head">
          <div className="flex min-w-0 items-center gap-2">
            <TriangleAlert className="size-3.5 shrink-0 text-down" aria-hidden />
            <h2 className="hud-label !text-fg">{name} could not be shown</h2>
          </div>
        </div>
        <div className="hud-card-body flex flex-col gap-2">
          <p className="break-words text-sm text-muted" data-panel-error-message>{boundaryMessage(this.state.error)}</p>
          <p className="hud-label !normal-case tracking-normal">The rest of the desk is still working.</p>
          <div className="flex flex-wrap gap-1.5">
            <HudButton variant="primary" onClick={() => this.setState({ error: null, failed: false })}>Try again</HudButton>
            {onBack ? <HudButton variant="quiet" onClick={onBack}>Back to Ops</HudButton> : null}
          </div>
        </div>
      </section>
    );
  }
}
