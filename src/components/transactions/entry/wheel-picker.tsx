"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type WheelItem = { key: string; main: string; sub?: string; right?: string; money?: boolean };

const ROW = 36;
const PAD = 72; // two rows above and below the middle one

/**
 * A rolling picker: the list scrolls with snap points and the middle row is the pick.
 * Scroll, use ↑↓ (PageUp/PageDown jump five), or type to jump to a match; Enter, Space or Tab picks, Esc cancels.
 * A click on a row moves it to the middle; a second click picks it. A click outside picks it too, or cancels
 * with `outside="cancel"` (for pickers that add something, so a stray click doesn't add it).
 * Render it inside a `relative` wrapper; it positions itself below the trigger.
 */
export function WheelPicker({
  items,
  value,
  label,
  onPick,
  onCancel,
  onLive,
  codeColumn = false,
  outside = "pick",
  className,
}: {
  items: WheelItem[];
  value: string;
  label: string;
  onPick: (key: string) => void;
  /** "outside" when a press elsewhere closed it, so focus should stay where the press went */
  onCancel: (how: "key" | "outside") => void;
  /** called as the middle row changes, before it is picked */
  onLive?: (key: string) => void;
  /** fixed-width first column (currency codes) */
  codeColumn?: boolean;
  /** what a press outside does */
  outside?: "pick" | "cancel";
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(() => Math.max(0, items.findIndex((x) => x.key === value)));
  const idxRef = useRef(idx);
  const typed = useRef({ text: "", at: 0 });
  const done = useRef(false);
  const live = useRef(onLive);
  useEffect(() => {
    live.current = onLive;
  });

  const pick = (i = idxRef.current) => {
    if (done.current || !items[i]) return;
    done.current = true;
    onPick(items[i].key);
  };
  const cancel = (how: "key" | "outside" = "key") => {
    if (done.current) return;
    done.current = true;
    onCancel(how);
  };
  const outsideRef = useRef(() => (outside === "cancel" ? cancel("outside") : pick()));
  useEffect(() => {
    outsideRef.current = () => (outside === "cancel" ? cancel("outside") : pick());
  });

  const goTo = (n: number, smooth = true) => {
    const i = Math.max(0, Math.min(items.length - 1, n));
    idxRef.current = i;
    setIdx(i);
    live.current?.(items[i].key);
    list.current?.scrollTo({ top: i * ROW, behavior: smooth ? "smooth" : "auto" });
  };

  // start on the current value, focused
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    el.scrollTop = idxRef.current * ROW;
    el.focus({ preventScroll: true });
    root.current?.scrollIntoView({ block: "nearest" });
  }, []);

  // a press outside picks what's in the middle
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) outsideRef.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, []);

  const onScroll = () => {
    const el = list.current;
    if (!el) return;
    const n = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / ROW)));
    if (n !== idxRef.current) {
      idxRef.current = n;
      setIdx(n);
      live.current?.(items[n].key);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const i = idxRef.current;
    const step: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 };
    if (e.key in step) {
      e.preventDefault();
      goTo(i + step[e.key]);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      goTo(e.key === "Home" ? 0 : items.length - 1);
    } else if (e.key === "Enter" || e.key === " " || e.key === "Tab") {
      e.preventDefault();
      pick();
    } else if (e.key === "Escape") {
      // keep the sheet open: only the picker closes
      e.preventDefault();
      e.stopPropagation();
      cancel();
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      const now = e.timeStamp;
      const t = typed.current;
      t.text = now - t.at < 800 ? t.text + e.key.toLowerCase() : e.key.toLowerCase();
      t.at = now;
      const starts = (x: WheelItem) => x.main.toLowerCase().startsWith(t.text) || (x.sub ?? "").toLowerCase().startsWith(t.text);
      // a single letter cycles through matches; a longer prefix finds the first
      const order = t.text.length === 1 ? items.map((_, j) => (i + 1 + j) % items.length) : items.map((_, j) => j);
      const hit = order.find((j) => starts(items[j]));
      if (hit !== undefined) goTo(hit);
    }
  };

  return (
    <div ref={root} className={cn("absolute left-0 top-full z-30 mt-2 w-72 scroll-mb-24 max-w-[calc(100vw-3rem)] rounded-card border border-border bg-surface p-2 shadow-pop", className)}>
      <div
        ref={list}
        role="listbox"
        aria-label={label}
        aria-activedescendant={`wheel-${idx}`}
        tabIndex={0}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        className="scrollbar-none relative h-45 snap-y snap-mandatory overflow-y-auto overscroll-contain rounded-inset outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
      >
        <div aria-hidden className="pointer-events-none sticky top-18 z-0 -mb-9 h-9 rounded-inset bg-accent/15 ring-1 ring-inset ring-accent" />
        <div style={{ height: PAD }} />
        {items.map((it, i) => {
          const d = Math.abs(i - idx);
          return (
            <div
              key={it.key}
              id={`wheel-${i}`}
              role="option"
              aria-selected={d === 0}
              onClick={() => (i === idxRef.current ? pick(i) : goTo(i))}
              className={cn(
                "relative z-10 flex h-9 cursor-pointer snap-center items-center gap-3 px-3 text-sm transition-opacity duration-(--dur-fast)",
                d === 0 ? "opacity-100" : d === 1 ? "opacity-60" : "opacity-30",
              )}
            >
              <span className={cn("truncate font-medium", codeColumn && "w-10 shrink-0 tabular-nums")}>{it.main}</span>
              {it.sub ? <span className="min-w-0 flex-1 truncate text-muted">{it.sub}</span> : <span className="flex-1" />}
              {it.right ? <span className={cn("shrink-0 text-xs text-muted", it.money && "money")}>{it.right}</span> : null}
            </div>
          );
        })}
        <div style={{ height: PAD }} />
      </div>
      <p className="hidden px-1 pt-2 text-xs text-faint pointer-fine:block">↑↓ or scroll · type to jump · Enter picks</p>
    </div>
  );
}
