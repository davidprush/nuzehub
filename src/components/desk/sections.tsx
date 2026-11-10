import { Children, createContext, isValidElement, useContext, useState, type DragEvent, type ReactElement, type ReactNode } from "react";
import { GripVertical } from "lucide-react";
import { useDesk } from "@/lib/desk/store";

type OrderApi = {
  ids: string[];
  move: (id: string, before: string) => void;
  nudge: (id: string, dir: -1 | 1) => void;
};

const OrderContext = createContext<OrderApi | null>(null);

export function orderSectionIds(ids: string[], saved: string[] | undefined): string[] {
  if (!saved?.length) return ids;
  const rank = new Map(saved.map((id, index) => [id, index]));
  return [...ids].sort((a, b) => {
    const ra = rank.has(a) ? rank.get(a)! : saved.length + ids.indexOf(a);
    const rb = rank.has(b) ? rank.get(b)! : saved.length + ids.indexOf(b);
    return ra - rb;
  });
}

export function SectionStack({
  page,
  fallback,
  className = "",
  reorder = true,
  children,
}: {
  page: string;
  fallback?: string[];
  className?: string;
  /** Drag handles and saved order. Off keeps the authored sequence. */
  reorder?: boolean;
  children: ReactNode;
}) {
  const saved = useDesk((s) => s.prefs.sectionOrder?.[page]);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const prefs = useDesk((s) => s.prefs);
  const items = Children.toArray(children).filter(isValidElement) as ReactElement<SectionProps>[];

  if (!reorder) {
    const ids = items.map((item) => item.props.id);
    const ordered = fallback?.length ? orderSectionIds(ids, fallback) : null;
    if (!ordered) return <div className={`grid min-w-0 gap-4 ${className}`}>{children}</div>;
    const byId = new Map(items.map((item) => [item.props.id, item]));
    return <div className={`grid min-w-0 gap-4 ${className}`}>{ordered.map((id) => byId.get(id))}</div>;
  }

  const ids = items.map((item) => item.props.id);
  const ordered = orderSectionIds(ids, saved ?? fallback);
  const byId = new Map(items.map((item) => [item.props.id, item]));

  function commit(next: string[]) {
    patchPrefs({ sectionOrder: { ...(prefs.sectionOrder ?? {}), [page]: next } });
  }

  function move(id: string, before: string) {
    if (id === before) return;
    const from = ordered.indexOf(id);
    const to = ordered.indexOf(before);
    if (from < 0 || to < 0) return;
    const next = [...ordered];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    commit(next);
  }

  function nudge(id: string, dir: -1 | 1) {
    const index = ordered.indexOf(id);
    const target = index + dir;
    if (index < 0 || target < 0 || target >= ordered.length) return;
    const next = [...ordered];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item!);
    commit(next);
  }

  return (
    <OrderContext.Provider value={{ ids: ordered, move, nudge }}>
      <div className={`grid min-w-0 gap-4 ${className}`}>
        {ordered.map((id) => byId.get(id))}
      </div>
    </OrderContext.Provider>
  );
}

type SectionProps = {
  id: string;
  label: string;
  className?: string;
  /** data-nav-target key so a deep link can land on (and flash) this section. */
  navTarget?: string;
  children: ReactNode;
};

export function Section({ id, label, className = "", navTarget, children }: SectionProps) {
  const order = useContext(OrderContext);
  const [over, setOver] = useState(false);
  if (!order)
    return (
      <div data-section={id} data-nav-target={navTarget} className={`min-w-0 ${className}`}>
        {children}
      </div>
    );
  const index = order.ids.indexOf(id);

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    const from = event.dataTransfer.getData("text/plain");
    if (from) order?.move(from, id);
  }

  return (
    <div
      data-section={id}
      data-nav-target={navTarget}
      className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-1 ${over ? "rounded-md ring-1 ring-accent" : ""} ${className}`}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <button
        type="button"
        draggable
        aria-label={`Reorder ${label}`}
        title={`Drag ${label}. Arrow keys move it.`}
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", id);
          event.dataTransfer.effectAllowed = "move";
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            order.nudge(id, -1);
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            order.nudge(id, 1);
          }
        }}
        className="mt-4 inline-flex size-5 cursor-grab items-center justify-center rounded-sm text-muted hover:text-fg active:cursor-grabbing"
      >
        <GripVertical className="size-4" />
        <span className="sr-only">{index + 1}</span>
      </button>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
