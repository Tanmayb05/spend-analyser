import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type Stat = { label: string; /** text, or a <MoneyFlow> for amounts so they roll when the value changes */ value: ReactNode; /** Kept for callers: display figures are all set tabular (num-lg), mono is for table rows only. */ money?: boolean; /** small line under the figure, e.g. a comparison */ note?: string; noteTone?: "good" | "bad" };

/**
 * One ruled strip of figures: label over figure, hairline between cells. Replaces a row of separate stat cards.
 * Two columns on small screens, one row from lg. With an odd count the last cell spans the small-screen row so no empty cell shows.
 */
export function StatStrip({ stats, className }: { stats: Stat[]; className?: string }) {
  const odd = stats.length % 2 === 1;
  return (
    <section className={cn("grid grid-cols-2 gap-px overflow-hidden rounded-card border border-border bg-border", stats.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4", className)}>
      {stats.map((s, i) => (
        <div key={s.label} className={cn("min-w-0 bg-surface p-compact sm:p-card", odd && i === stats.length - 1 && "col-span-2 lg:col-span-1")}>
          <p className="text-label text-muted">{s.label}</p>
          <p className="num-lg mt-2 break-words text-xl font-medium sm:text-2xl">{s.value}</p>
          {s.note ? <p className={cn("mt-1 text-xs text-muted", s.noteTone === "good" && "text-good", s.noteTone === "bad" && "text-bad")}>{s.note}</p> : null}
        </div>
      ))}
    </section>
  );
}
