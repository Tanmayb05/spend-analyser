import { Card, CardHeader } from "@/components/ui/card";
import { Meter, MeterGrid } from "@/components/ui/meter";
import { MoverSwitch } from "@/components/insights/mover-switch";
import { formatMoney, formatPercent } from "@/lib/money";
import { cn } from "@/lib/utils";
import { barMax, deltaOf, splitMovers, STEADY_BELOW, STEADY_PCT, thanPhrase } from "@/lib/analytics/movers";
import type { CategoryMover } from "@/lib/analytics/insight-views";
import type { ReactNode } from "react";

/** `planned`: wishlist amount pencilled in for the month (status then counts spent + planned). */
export type MoverView = CategoryMover & { name: string; color: string; href: string; planned?: number };

/** Meters shown in each card before the rest fold away. */
const SHOWN = 10;

/**
 * Plain-language view of what changed against a baseline: one sentence and two bars for the total, then
 * "Spending more on", "Spending less on" and "About the same" as upright meters in one card with a switch, like the budget meters: the tube is the
 * comparison amount, the fill is this month. Hover shows this month as a percent of the comparison.
 */
export function CategoryMovers({ items, currency, info, baseLabel }: { items: MoverView[]; currency: string; info?: ReactNode; baseLabel: string }) {
  const money = (n: number) => formatMoney(n, currency, { whole: true });
  const { moved, steady } = splitMovers(items);
  const baseName = baseLabel.charAt(0).toUpperCase() + baseLabel.slice(1);

  if (!items.length)
    return (
      <Card>
        <CardHeader title="What moved" info={info} />
        <p className="text-sm text-muted">No spending to compare for this month</p>
      </Card>
    );

  const now = items.reduce((a, c) => a + c.spent, 0);
  const base = items.reduce((a, c) => a + c.base, 0);
  const total = now - base;
  const level = Math.abs(total) < STEADY_BELOW;
  const leaders = moved.filter((c) => (total > 0 ? deltaOf(c) > 0 : deltaOf(c) < 0)).slice(0, 2).map((c) => c.name);
  const sentence = level
    ? `You're spending about the same as ${baseLabel === "usual" ? "usual" : baseLabel}.`
    : `You're spending ${money(Math.abs(total))} ${total > 0 ? "more" : "less"} ${thanPhrase(baseLabel)}${leaders.length ? `, mostly ${total > 0 ? "on" : "because of less on"} ${leaders.join(" and ")}` : ""}.`;
  const totalMax = barMax([now, base]);

  const more = moved.filter((c) => deltaOf(c) > 0);
  const less = moved.filter((c) => deltaOf(c) < 0);

  const meter = (c: MoverView) => {
    const d = deltaOf(c);
    const pct = c.base > 0 ? `${Math.round((c.spent / c.base) * 100)}%` : "New";
    return (
      <li key={c.categoryId}>
        <Meter
          href={c.href}
          name={c.name}
          color={c.color}
          value={c.spent}
          max={c.base}
          figure={money(c.spent)}
          hoverFigure={pct}
          label={`${c.name}: ${money(c.spent)} this month, ${c.base > 0 ? `${pct} of ${money(c.base)} ${baseLabel}` : `nothing ${baseLabel}`}`}
          note={c.base <= 0 ? "new" : `${d > 0 ? "+" : d < 0 ? "−" : ""}${money(Math.abs(d))}`}
        />
      </li>
    );
  };

  const meters = (rows: MoverView[]) => (
    <>
      <MeterGrid>{rows.slice(0, SHOWN).map(meter)}</MeterGrid>
      {rows.length > SHOWN ? (
        <details className="mt-4 border-t border-border pt-3">
          <summary className="cursor-pointer text-sm text-muted transition-colors duration-(--dur-fast) hover:text-text">{rows.length - SHOWN} more</summary>
          <MeterGrid className="mt-4">{rows.slice(SHOWN).map(meter)}</MeterGrid>
        </details>
      ) : null}
    </>
  );

  return (
    <>
      <Card>
        <CardHeader title={`This month vs ${baseLabel}`} info={info} />
        <p className="text-base">{sentence}</p>
        <div className="mt-5 space-y-2">
          {[
            { label: "This month", value: now, bar: "bg-text" },
            { label: baseName, value: base, bar: "bg-surface-3 ring-1 ring-inset ring-border" },
          ].map((r) => (
            <div key={r.label} className="grid grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 text-sm sm:grid-cols-[9rem_minmax(0,1fr)_6rem]">
              <span className="truncate text-muted">{r.label}</span>
              <span className="block h-4 overflow-hidden rounded-sm" aria-hidden>
                <span className={cn("block h-full rounded-sm", r.bar)} style={{ width: `${Math.max(1, (r.value / totalMax) * 100)}%` }} />
              </span>
              <span className="money text-right">{money(r.value)}</span>
            </div>
          ))}
        </div>
      </Card>

      <MoverSwitch
        panels={[
          { key: "more", title: "Spending more on", short: "More", subtitle: `Categories that are higher ${thanPhrase(baseLabel)}`, count: more.length, content: meters(more) },
          { key: "less", title: "Spending less on", short: "Less", subtitle: `Categories that are lower ${thanPhrase(baseLabel)}`, count: less.length, content: meters(less) },
          { key: "same", title: "About the same", short: "Same", subtitle: `Within ${money(STEADY_BELOW)} or ${formatPercent(STEADY_PCT)} of ${baseLabel}`, count: steady.length, content: meters(steady) },
        ]}
      />
    </>
  );
}
