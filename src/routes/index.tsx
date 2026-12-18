import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { BrandLockup } from "@/components/desk/brand-mark";
import { Desk } from "@/components/desk/desk";
import { Gate } from "@/components/desk/gate";
import { HostSession } from "@/components/desk/host-session";
import { APP_NAME } from "@/lib/brand";
import { accessStatus, unlockHost } from "@/lib/host/api";
import { bootHost } from "@/lib/host/boot";
import { isVaultBlockedMessage } from "@/lib/host/vault-access";

export const Route = createFileRoute("/")({ component: Home });

/** Survives a second mount in development so the key in the link is still used after the address bar is cleared. */
let heldJoinKey: string | null = null;

function takeJoinKey(): string {
  if (heldJoinKey !== null) return heldJoinKey;
  const params = new URLSearchParams(window.location.search);
  const key = params.get("key")?.trim() ?? "";
  heldJoinKey = key;
  if (!params.has("key")) return key;
  params.delete("key");
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  return key;
}

function Home() {
  const [phase, setPhase] = useState<"checking" | "locked" | "ready">("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState("");
  const ticket = useRef(0);

  useEffect(() => {
    const mine = ++ticket.current;
    const joinKey = takeJoinKey();
    void (async () => {
      try {
        const status = await accessStatus();
        if (ticket.current !== mine) return;
        if (status.open) {
          await bootHost({ remote: status.remote, key: status.key, trusted: status.trusted });
          if (ticket.current === mine) setPhase("ready");
          return;
        }
        if (joinKey) {
          const result = await unlockHost({ data: { key: joinKey } });
          if (ticket.current !== mine) return;
          if (result.open) {
            await bootHost({ remote: true, key: null, trusted: result.trusted });
            if (ticket.current === mine) setPhase("ready");
            return;
          }
          setBusy(result.busy);
          setPreset(joinKey);
          setError(result.error || "This remote session needs the API key.");
          setPhase("locked");
          return;
        }
        setBusy(status.busy);
        setPhase("locked");
      } catch (reason) {
        if (ticket.current === mine) setError(reason instanceof Error ? reason.message : `${APP_NAME} could not open.`);
      }
    })();
    return () => {
      ticket.current += 1;
    };
  }, []);

  if (error && phase !== "locked") {
    if (isVaultBlockedMessage(error)) {
      return (
        <div className="min-h-screen bg-bg text-fg">
          <header className="border-b border-line px-4 py-4">
            <BrandLockup />
            <p data-vault-blocked className="mt-2 text-sm text-down">{error}</p>
          </header>
        </div>
      );
    }
    return (
      <div className="min-h-screen bg-bg px-4 py-16 text-fg">
        <p className="text-sm text-down">{error}</p>
      </div>
    );
  }

  if (phase === "locked") {
    return (
      <Gate
        busy={busy}
        error={error}
        initialKey={preset}
        onUnlock={async (key) => {
          const mine = ++ticket.current;
          const result = await unlockHost({ data: { key } });
          if (ticket.current !== mine) return null;
          if (!result.open) {
            setBusy(result.busy);
            return result.error || "This remote session needs the API key.";
          }
          try {
            await bootHost({ remote: true, key: null, trusted: result.trusted });
            if (ticket.current !== mine) return null;
            setPhase("ready");
            return null;
          } catch (reason) {
            return reason instanceof Error ? reason.message : `${APP_NAME} could not open.`;
          }
        }}
      />
    );
  }

  if (phase !== "ready") {
    return (
      <div className="min-h-screen bg-bg text-fg">
        <header className="border-b border-line px-4 py-4">
          <BrandLockup />
          <p className="mt-2 text-sm text-muted">Opening your desk…</p>
        </header>
      </div>
    );
  }

  return (
    <>
      <HostSession />
      <Desk />
    </>
  );
}