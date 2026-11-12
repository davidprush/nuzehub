import { useEffect, useState } from "react";
import { accessStatus, loadInstance, saveInstance, unlockHost } from "@/lib/host/api";
import { applyInstance, bootHost, currentInstance, getBaseline, getSeenRev, setBaseline, setSeenRev } from "@/lib/host/boot";
import { mergeInstance } from "@/lib/host/revision";
import { isRemote, syncEnabled } from "@/lib/host/mode";
import { useBrain } from "@/lib/brain/store";
import { useDesk } from "@/lib/desk/store";
import { Gate } from "@/components/desk/gate";

let pushArmed = false;
let saveDepth = 0;

export function HostSession() {
  const [displaced, setDisplaced] = useState<string | null>(null);

  useEffect(() => {
    let timer = 0;
    const flush = async () => {
      if (!syncEnabled()) return;
      if (saveDepth > 0) {
        pushArmed = true;
        return;
      }
      saveDepth += 1;
      try {
        const local = currentInstance();
        const remote = await loadInstance();
        const base = getBaseline();
        let payload = local;
        if (base && remote.rev !== getSeenRev()) {
          payload = mergeInstance(base, local, remote);
          applyInstance(payload);
        }
        const result = await saveInstance({ data: { ...payload, baseRev: remote.rev } });
        if (result.ok) {
          setSeenRev(result.rev);
          setBaseline(payload);
        } else {
          const merged = mergeInstance(getBaseline(), currentInstance(), result);
          applyInstance(merged);
          const retry = await saveInstance({ data: { ...currentInstance(), baseRev: result.rev } });
          if (retry.ok) {
            setSeenRev(retry.rev);
            setBaseline(currentInstance());
          }
        }
      } catch {
        /* the desk stays usable if the host is briefly unreachable */
      } finally {
        saveDepth -= 1;
        if (pushArmed && syncEnabled()) {
          pushArmed = false;
          void flush();
        }
      }
    };
    const push = () => {
      if (!syncEnabled()) return;
      pushArmed = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        pushArmed = false;
        void flush();
      }, 400);
    };
    const stopDesk = useDesk.subscribe(push);
    const stopBrain = useBrain.subscribe(push);
    return () => {
      stopDesk();
      stopBrain();
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const beat = window.setInterval(() => {
      if (pushArmed || saveDepth > 0 || !syncEnabled()) return;
      void (async () => {
        if (isRemote()) {
          const status = await accessStatus();
          if (!status.open) {
            setDisplaced("This remote session needs the API key.");
            return;
          }
        }
        if (pushArmed || saveDepth > 0) return;
        const remote = await loadInstance();
        if (pushArmed || saveDepth > 0) return;
        if (remote.rev > getSeenRev()) {
          applyInstance(remote);
          setSeenRev(remote.rev);
          setBaseline(currentInstance());
        }
      })().catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(beat);
  }, []);

  if (!displaced) return null;
  return (
    <div className="fixed inset-0 z-50 bg-bg">
      <Gate
        busy={false}
        error={displaced}
        onUnlock={async (key) => {
          const result = await unlockHost({ data: { key } });
          if (!result.open) return result.error || "This remote session needs the API key.";
          await bootHost({ remote: true, key: null, trusted: result.trusted });
          setDisplaced(null);
          return null;
        }}
      />
    </div>
  );
}
