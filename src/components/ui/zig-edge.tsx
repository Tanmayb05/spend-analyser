"use client";
import { useId } from "react";
import { cn } from "@/lib/utils";

/** Torn paper edge (thermal receipt, notepad sheet). Colour follows the paper via `className` text colour (default surface-2). */
export function ZigEdge({ flip, className }: { flip?: boolean; className?: string }) {
  const id = `zig-${useId().replace(/:/g, "")}`;
  const w = 12;
  const h = 6;
  return (
    <svg aria-hidden width="100%" height={h} className={cn("block text-surface-2", flip && "rotate-180", className)}>
      <defs>
        <pattern id={id} width={w} height={h} patternUnits="userSpaceOnUse">
          <polygon points={`0,${h} ${w / 2},0 ${w},${h}`} fill="currentColor" />
          <polyline points={`0,${h} ${w / 2},0.5 ${w},${h}`} fill="none" stroke="var(--border)" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="100%" height={h} fill={`url(#${id})`} />
    </svg>
  );
}
