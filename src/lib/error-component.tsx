import type { ErrorComponentProps } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { resetSavedView } from "@/lib/saved-view";

const FALLBACK_MESSAGE = "An unexpected error occurred. Try reloading the page.";

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return FALLBACK_MESSAGE;
}

/** 1.2.16: HUDdy colours (never a stark white page), with Reload and Open Ops as ways out. */
export function AppErrorComponent({ error }: ErrorComponentProps) {
  const button =
    "inline-flex min-h-8 items-center border border-line px-3 font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-muted hover:border-accent hover:text-fg";
  return (
    <main role="alert" className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg px-6 text-center text-fg">
      <span className="text-down" aria-hidden="true">
        <TriangleAlert className="size-10" strokeWidth={2} />
      </span>
      <h1 className="text-lg font-semibold">Something went wrong</h1>
      <p className="max-w-md break-words text-sm text-muted">{errorMessage(error)}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className={button} onClick={() => window.location.reload()}>
          Reload
        </button>
        <button
          type="button"
          className={button}
          onClick={() => {
            resetSavedView();
            window.location.reload();
          }}
        >
          Open Ops
        </button>
      </div>
    </main>
  );
}
