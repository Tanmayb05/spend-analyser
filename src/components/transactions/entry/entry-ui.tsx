"use client";

import type { ReactNode } from "react";
import { ShortcutHint } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

/** Form field heading with its shortcut on the right (desktop only). */
export function SectionLabel({ children, hint, shortcut, htmlFor, id }: { children: ReactNode; hint?: ReactNode; shortcut?: string; htmlFor?: string; id?: string }) {
  const Tag = htmlFor ? "label" : "p";
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <Tag id={id} htmlFor={htmlFor} className="text-sm font-medium text-text">
        {children}
        {hint ? <span className="font-normal text-faint"> · {hint}</span> : null}
      </Tag>
      {shortcut ? <ShortcutHint id={shortcut} /> : null}
    </div>
  );
}

/**
 * Arrow keys inside a group of buttons (tiles, chips, cards): ←→ move; ↑↓ move by a row in a grid.
 * Only the selected button is in the Tab order (roving tabindex), so Tab jumps between groups.
 */
export function rovingKeyDown(e: React.KeyboardEvent<HTMLElement>, grid = false) {
  if (e.altKey || e.metaKey || e.ctrlKey) return;
  const group = e.currentTarget;
  const items = Array.from(group.querySelectorAll<HTMLElement>("[data-roving-item]"));
  const i = items.indexOf(e.target as HTMLElement);
  if (i < 0) return;
  const cols = grid ? getComputedStyle(group).gridTemplateColumns.split(" ").length : items.length;
  const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: grid ? -cols : 0, ArrowDown: grid ? cols : 0 } as Record<string, number>)[e.key];
  let to: number | null = null;
  if (e.key === "Home") to = 0;
  else if (e.key === "End") to = items.length - 1;
  else if (step) to = Math.max(0, Math.min(items.length - 1, i + step));
  if (to === null) return;
  e.preventDefault();
  items.forEach((b, j) => (b.tabIndex = j === to ? 0 : -1));
  items[to].focus();
  items[to].scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** tabIndex for a roving item: the selected one, or the first when nothing is selected. */
export const rove = (selected: boolean, first: boolean, anySelected: boolean) => (selected || (first && !anySelected) ? 0 : -1);

/** Focus a section of the form: its input, or the selected (else first) button of its group. */
export function focusSection(root: HTMLElement | null, name: string) {
  const sec = root?.querySelector<HTMLElement>(`[data-section="${name}"]`);
  if (!sec) return false;
  const el =
    (sec.matches("input, textarea, button, select, [tabindex]") ? sec : null) ??
    sec.querySelector<HTMLElement>('[data-roving-item][tabindex="0"]') ??
    sec.querySelector<HTMLElement>("input, textarea, select, button, [tabindex]");
  if (!el) return false;
  el.focus();
  el.scrollIntoView({ block: "nearest" });
  if (el instanceof HTMLInputElement && el.type === "text") el.setSelectionRange(el.value.length, el.value.length);
  return true;
}

/** Small toggle row used by Spread, Repeat and Split. */
export function ToggleRow({ id, checked, onChange, title, detail, icon, shortcut }: { id: string; checked: boolean; onChange: (on: boolean) => void; title: string; detail: string; icon?: ReactNode; shortcut?: string }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-3">
      <span className="flex min-w-0 items-start gap-3">
        {icon ? <span className="mt-0.5 shrink-0 text-muted">{icon}</span> : null}
        <span className="min-w-0">
          <span className="block font-medium">{title}</span>
          <span className="block text-sm text-muted">{detail}</span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-3">
        {shortcut ? <ShortcutHint id={shortcut} /> : null}
        <input id={id} type="checkbox" className={cn("h-6 w-6 accent-(--accent)")} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      </span>
    </label>
  );
}
