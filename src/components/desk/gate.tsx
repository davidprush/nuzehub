import { useEffect, useRef, useState } from "react";
import { BrandLockup } from "@/components/desk/brand-mark";
import { APP_NAME } from "@/lib/brand";
import { Button, TextInput } from "@/components/desk/ui";

export function Gate({
  error,
  initialKey = "",
  onUnlock,
}: {
  busy?: boolean;
  error: string | null;
  initialKey?: string;
  onUnlock: (key: string) => Promise<string | null>;
}) {
  const [key, setKey] = useState(initialKey);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(error);
  const formRef = useRef<HTMLFormElement>(null);
  const keyRef = useRef(key);
  const pendingRef = useRef(pending);
  const unlockRef = useRef(onUnlock);
  keyRef.current = key;
  pendingRef.current = pending;
  unlockRef.current = onUnlock;

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const handler = (event: Event) => {
      event.preventDefault();
      if (pendingRef.current || !keyRef.current.trim()) return;
      setPending(true);
      setMessage(null);
      void unlockRef.current(keyRef.current).then((next) => {
        setMessage(next);
        setPending(false);
      });
    };
    form.addEventListener("submit", handler);
    return () => form.removeEventListener("submit", handler);
  }, []);

  return (
    <div className="min-h-screen bg-bg text-fg">
      <main className="mx-auto grid max-w-md gap-4 px-4 py-16">
        <div>
          <BrandLockup />
          <h1 className="mt-3 text-2xl font-semibold tracking-tight">This desk stays on one computer</h1>
        </div>
        <p className="text-sm leading-relaxed text-muted">
          {`You are not on the computer that hosts ${APP_NAME} or a trusted device. Enter the API key from Settings on that computer, or open the local network address that already includes the key. Every browser that connects shares this one desk: the same notes, settings, news, and chat. Nothing from the desk is stored on this device. A session stays signed in when you refresh.`}
        </p>
        <form ref={formRef} className="grid gap-3">
          <TextInput
            aria-label="API key"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            placeholder="API key"
          />
          <Button tone="solid" type="submit" disabled={pending || !key.trim()}>
            {pending ? "Checking…" : "Connect"}
          </Button>
        </form>
        {message ? <p className="text-sm text-down">{message}</p> : null}
      </main>
    </div>
  );
}
