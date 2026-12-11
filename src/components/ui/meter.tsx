import Link from "next/link";
import type { ReactNode } from "react";
import { meterBand, type MeterBand } from "@/lib/analytics/budgets";
import { cn } from "@/lib/utils";

/** Fill and hatch colour for each step of the 5-step scale (green, yellow-green, yellow, orange, red). */
const BAND_BG: Record<MeterBand, string> = { 1: "bg-meter-1", 2: "bg-meter-2", 3: "bg-meter-3", 4: "bg-meter-4", 5: "bg-meter-5" };
const BAND_TEXT: Record<MeterBand, string> = { 1: "text-meter-1", 2: "text-meter-2", 3: "text-meter-3", 4: "text-meter-4", 5: "text-meter-5" };
const TICKS = [0.25, 0.5, 0.75];

type Props = {
  href: string;
  name: string;
  /** category dot colour */
  color: string;
  /** what fills the tube */
  value: number;
  /** what the tube holds (a budget, or the comparison amount) */
  max: number;
  /** pencilled-in amount stacked on the fill as hatching; counts toward the colour */
  pending?: number;
  /** figure above the tube, e.g. "$420" */
  figure: string;
  /** what the figure turns into on hover or focus, e.g. "84%" */
  hoverFigure: string;
  /** full sentence for the tooltip and screen readers */
  label: string;
  /** short line under the name, e.g. "$80 left" */
  note?: ReactNode;
  /** a second line under the note */
  extra?: ReactNode;
};

/**
 * One upright meter: the tube is `max`, the fill is `value` (plus hatched `pending`). The colour steps green to red on the
 * 5-step scale; past the top the tube stays full and gets a red outline. The amount sits above; hover or focus shows the percent.
 */
export function Meter({ href, name, color, value, max, pending = 0, figure, hoverFigure, label, note, extra }: Props) {
  const band = meterBand(value + pending, max);
  const ratio = max > 0 ? value / max : value > 0 ? 1 : 0;
  const fill = Math.min(1, ratio);
  const pendingH = max > 0 ? Math.max(0, Math.min(1, (value + pending) / max) - fill) : 0;
  const pct = max > 0 ? Math.round(((value + pending) / max) * 100) : null;
  return (
    <Link href={href} title={label} aria-label={label} className="group flex flex-col items-center gap-2 rounded-control p-1 hover:bg-surface-2">
      <span className="grid h-5 place-items-center text-sm font-medium" aria-hidden>
        <span className="money col-start-1 row-start-1 group-hover:invisible group-focus-visible:invisible">{figure}</span>
        <span className="num invisible col-start-1 row-start-1 group-hover:visible group-focus-visible:visible">{hoverFigure}</span>
      </span>
      <span
        role="meter"
        aria-label={`${name}: ${figure}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct == null ? 100 : Math.min(100, pct)}
        aria-valuetext={hoverFigure}
        className={cn("relative h-32 w-9 overflow-hidden rounded-inset bg-surface-3", band === 5 && "ring-1 ring-meter-5")}
      >
        <span className={cn("absolute inset-x-0 bottom-0 transition-[height] duration-(--dur-slow) ease-(--ease-ui)", BAND_BG[band])} style={{ height: `${fill * 100}%` }} />
        {pendingH > 0 ? (
          <span aria-hidden className={cn("pencil-hatch absolute inset-x-0", BAND_TEXT[band])} style={{ bottom: `${fill * 100}%`, height: `${pendingH * 100}%` }} />
        ) : null}
        {TICKS.map((t) => (
          <span key={t} aria-hidden className="absolute left-0 h-px w-2 bg-text/30" style={{ bottom: `${t * 100}%` }} />
        ))}
      </span>
      <span className="flex w-full min-w-0 items-center justify-center gap-1.5 text-xs">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
        <span className="truncate">{name}</span>
      </span>
      {note != null ? <span className="money text-center text-xs text-muted">{note}</span> : null}
      {extra != null ? <span className="money -mt-1.5 text-center text-xs text-faint">{extra}</span> : null}
    </Link>
  );
}

/** Grid that lays meters out side by side, wrapping as the card narrows. */
export function MeterGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn("grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-x-3 gap-y-6", className)}>{children}</ul>;
}
