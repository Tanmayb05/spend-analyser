import { Card, CardHeader } from "@/components/ui/card";
import { Meter, MeterGrid } from "@/components/ui/meter";
import { formatMoney } from "@/lib/money";
import type { MoverView } from "@/components/insights/category-movers";
import type { ReactNode } from "react";

/**
 * One upright meter per budgeted category: the tube is the budget, the fill is what is spent (plus wishlist plans, hatched).
 * The amount sits above each tube and turns into the percent used on hover. Colour steps green to red on the 5-step scale.
 * Alphabetical by category name.
 */
export function BudgetGauges({ items, currency, info, subtitle }: { items: MoverView[]; currency: string; info?: ReactNode; subtitle: string }) {
  const money = (n: number) => formatMoney(n, currency, { whole: true });
  const gauges = items.filter((c) => c.budget > 0).sort((a, b) => a.name.localeCompare(b.name));
  if (!gauges.length) return null;
  return (
    <Card>
      <CardHeader title="Budgets" subtitle={subtitle} info={info} />
      <MeterGrid>
        {gauges.map((c) => {
          const planned = c.planned ?? 0;
          const pct = `${Math.round(((c.spent + planned) / c.budget) * 100)}%`;
          const over = c.spent > c.budget;
          return (
            <li key={c.categoryId}>
              <Meter
                href={c.href}
                name={c.name}
                color={c.color}
                value={c.spent}
                max={c.budget}
                pending={planned}
                figure={money(c.spent)}
                hoverFigure={pct}
                label={`${c.name}: ${money(c.spent)} of ${money(c.budget)} budget, ${pct} used${planned ? `, ${money(planned)} planned` : ""}`}
                note={over ? `${money(c.spent - c.budget)} over` : `${money(c.budget - c.spent)} left`}
                extra={planned ? `${money(planned)} planned` : undefined}
              />
            </li>
          );
        })}
      </MeterGrid>
    </Card>
  );
}
