"use client";
import { useEffect, useId, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { relativeDays } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Suggestion } from "@/lib/grocery";

/** A jar whose contents fall through the item's buying cycle: full just after a purchase, empty when due. */
function Jar({ level, state }: { level: number; state: Suggestion["state"] }) {
  const clip = `jar-${useId().replace(/:/g, "")}`;
  const top = 12;
  const height = 38;
  const fill = height * Math.min(1, Math.max(0, level));
  return (
    <svg aria-hidden viewBox="0 0 40 52" className="h-14 w-11">
      <defs>
        <clipPath id={clip}>
          <rect x="4" y={top} width="32" height={height} rx="7" />
        </clipPath>
      </defs>
      <rect x="9" y="3" width="22" height="7" rx="2" fill="var(--surface-3)" stroke="var(--border)" />
      <rect x="4" y={top} width="32" height={height} rx="7" fill="var(--surface-2)" />
      <rect
        x="4"
        y={top + height - fill}
        width="32"
        height={fill}
        clipPath={`url(#${clip})`}
        fill={state === "soon" ? "var(--accent)" : "var(--warn)"}
        fillOpacity={0.35}
      />
      <rect x="4" y={top} width="32" height={height} rx="7" fill="none" stroke={state === "overdue" ? "var(--warn)" : "var(--border)"} />
    </svg>
  );
}

type Props = {
  suggestions: Suggestion[];
  today: string;
  currency: string;
  onAdd: (s: Suggestion[]) => void;
  onStaple: (s: Suggestion, change: { mode?: "pinned" | "muted" | null; snoozeDays?: number }) => void;
};

/** Pantry shelf: due and upcoming staples as jars. Tap a jar to put it on the list; nothing is added on its own. */
export function GroceryShelf({ suggestions, today, currency, onAdd, onStaple }: Props) {
  const due = suggestions.filter((s) => s.state !== "soon");
  return (
    <section aria-label="Running low" className="rounded-card border border-border bg-surface p-card">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="card-title">Running low</h2>
          <p className="mt-1 text-sm text-muted">Things you buy most months, due about now going by how often you buy them</p>
        </div>
        {due.length > 1 ? (
          <Button size="sm" variant="outline" onClick={() => onAdd(due)}>
            Add all due ({due.length})
          </Button>
        ) : null}
      </div>
      {suggestions.length ? (
        // wraps rather than scrolls, so a jar's menu is never clipped; the thick rule is the shelf
        <ul className="flex flex-wrap gap-2 border-b-2 border-border">
          {suggestions.map((s) => (
            <JarItem key={s.key} s={s} today={today} currency={currency} onAdd={() => onAdd([s])} onStaple={(c) => onStaple(s, c)} />
          ))}
        </ul>
      ) : (
        <p className="py-4 text-sm text-muted">Nothing due. Items you buy in 3 of the last 4 months show up here when they run low</p>
      )}
    </section>
  );
}

function JarItem({ s, today, currency, onAdd, onStaple }: { s: Suggestion; today: string; currency: string; onAdd: () => void; onStaple: (c: { mode?: "pinned" | "muted" | null; snoozeDays?: number }) => void }) {
  const [menu, setMenu] = useState(false);
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menu]);

  const when = s.daysUntil === 0 ? "Due today" : `Due ${relativeDays(s.due, today)}`;
  const pick = (c: { mode?: "pinned" | "muted" | null; snoozeDays?: number }) => {
    setMenu(false);
    onStaple(c);
  };
  return (
    <li ref={root} className="relative w-24 shrink-0">
      <button
        type="button"
        onClick={onAdd}
        aria-label={`Add ${s.name} to the list. ${when}`}
        className="flex w-full flex-col items-center gap-1 rounded-control px-1 pb-2 pt-1 text-center transition-colors duration-(--dur-fast) hover:bg-surface-2"
      >
        <Jar level={s.level} state={s.state} />
        <span className="block w-full truncate text-sm font-medium">{s.name}</span>
        <span className={cn("block text-xs", s.state === "overdue" ? "text-warn" : "text-muted")}>{when}</span>
        <span className="money block text-xs text-faint">{s.estPrice != null ? formatMoney(s.estPrice, currency) : "–"}</span>
      </button>
      <button
        type="button"
        aria-label={`More for ${s.name}`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((m) => !m)}
        className="absolute right-0 top-0 grid h-8 w-8 place-items-center rounded-control text-muted transition-colors duration-(--dur-fast) hover:bg-surface-3 hover:text-text"
      >
        <MoreHorizontal size={16} />
      </button>
      {menu ? (
        <div role="menu" className="absolute right-0 top-9 z-30 w-52 rounded-control border border-border bg-surface p-1 shadow-pop">
          <MenuItem onClick={() => pick({ snoozeDays: s.medianGap })}>Not now, until next cycle</MenuItem>
          <MenuItem onClick={() => pick({ mode: s.pinned ? null : "pinned" })}>{s.pinned ? "Unpin" : "Pin, always suggest when due"}</MenuItem>
          <MenuItem onClick={() => pick({ mode: "muted" })}>Never suggest</MenuItem>
        </div>
      ) : null}
    </li>
  );
}

function MenuItem({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className="block w-full rounded-inset px-3 py-2 text-left text-sm transition-colors duration-(--dur-fast) hover:bg-surface-3">
      {children}
    </button>
  );
}
