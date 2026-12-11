"use client";

import { useState, type ReactNode } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";

export type MoverPanel = { key: "more" | "less" | "same"; title: string; short: string; subtitle: string; count: number; content: ReactNode };

/**
 * "Spending more on", "Spending less on" and "About the same" in one card: a segmented switch picks which set of meters shows.
 * Empty sets are left out; with only one set there is no switch. The meters are rendered on the server and passed in.
 */
export function MoverSwitch({ panels }: { panels: MoverPanel[] }) {
  const shown = panels.filter((p) => p.count > 0);
  const [key, setKey] = useState<MoverPanel["key"] | undefined>(shown[0]?.key);
  const active = shown.find((p) => p.key === key) ?? shown[0];
  if (!active) return null;
  return (
    <Card>
      <CardHeader
        title={active.title}
        subtitle={active.subtitle}
        action={
          shown.length > 1 ? (
            <Segmented<MoverPanel["key"]>
              size="sm"
              compact
              ariaLabel="Show categories"
              value={active.key}
              onChange={setKey}
              options={shown.map((p) => ({
                value: p.key,
                label: (
                  <>
                    {p.short} <span className="num text-muted">{p.count}</span>
                  </>
                ),
              }))}
            />
          ) : null
        }
      />
      {active.content}
    </Card>
  );
}
