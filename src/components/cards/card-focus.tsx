"use client";

import { useState } from "react";
import Link from "next/link";
import { Banknote, CreditCard, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useFilterNav } from "@/hooks/use-back-nav";
import { PaySheet } from "./card-forms";
import { MiniCard } from "./mini-card";
import { faceFill } from "./card-face";
import { UtilMeter } from "./card-tile";
import { utilBand, type Statement } from "@/lib/cards";
import { formatDay, relativeDays } from "@/lib/dates";
import { formatMoney, formatPercent } from "@/lib/money";
import { cn } from "@/lib/utils";

export type FocusCard = { id: string; name: string; color: string | null; network: string | null; last4: string | null };

export type CardFocusProps = {
  card: FocusCard;
  /** every credit card, for the switcher (shown when there is more than one) */
  cards: FocusCard[];
  outstanding: number;
  /** EMI principal not yet billed; part of `outstanding`, not of the running balance */
  emiLocked: number;
  available: number | null;
  limit: number | null;
  utilization: number | null;
  statement: Statement | null;
  currency: string;
  today: string;
};

/**
 * Activity filtered to one credit card: the card itself, what's owed, the latest bill and a switcher to the other cards.
 * Sits above the filters so the list below reads as that card's statement, with a running balance on each row.
 */
export function CardFocus({ card, cards, outstanding, emiLocked, available, limit, utilization, statement: s, currency, today }: CardFocusProps) {
  const [paying, setPaying] = useState(false);
  const go = useFilterNav();
  const money = (n: number) => formatMoney(n, currency);
  const band = utilization !== null ? utilBand(utilization) : null;
  const others = cards.length > 1 ? cards : [];

  const facts: { label: string; value: React.ReactNode; note?: React.ReactNode }[] = [
    {
      label: "Owed now",
      value: <span className="num-lg text-2xl font-medium">{money(outstanding)}</span>,
      note: emiLocked > 0.005 ? <><span className="money">{money(emiLocked)}</span> of it is EMI not yet billed</> : null,
    },
    {
      label: "Available",
      value: available !== null ? <span className="money text-base">{money(available)}</span> : <span className="text-muted">No limit set</span>,
      note: limit ? <>of <span className="money">{formatMoney(limit, currency, { whole: true })}</span></> : null,
    },
    {
      label: "Latest bill",
      value: s ? (
        <span className="flex flex-wrap items-center gap-2">
          <span className="money text-base">{money(s.status === "paid" ? s.amount : s.remaining)}</span>
          {s.status === "paid" ? <Badge tone="good">Paid</Badge> : <Badge tone={s.status === "overdue" ? "bad" : "warn"}>{s.status === "overdue" ? "Overdue" : "Due"}</Badge>}
        </span>
      ) : (
        <span className="text-muted">—</span>
      ),
      note: s ? (s.status === "paid" ? `Closed ${formatDay(s.closing)}` : `Due ${formatDay(s.due)} (${relativeDays(s.due, today)})`) : "Add the statement day to see bills",
    },
  ];

  return (
    <section aria-label={`Credit card: ${card.name}`} className="mb-4 mt-4 rounded-card border border-border bg-surface">
      {others.length ? (
        <div className="border-b border-border px-compact py-2 sm:px-card">
          <div role="radiogroup" aria-label="Credit card" className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1">
            {others.map((c) => {
              const on = c.id === card.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => !on && go({ pay: c.id })}
                  className={cn(
                    "flex h-9 shrink-0 items-center gap-2 rounded-control border px-2.5 text-sm transition-[background-color,border-color] duration-(--dur-fast) ease-(--ease-ui)",
                    on ? "border-accent bg-accent/15 font-medium" : "border-border text-muted hover:bg-surface-2 hover:text-text",
                  )}
                >
                  <span aria-hidden className={cn("h-4 w-6 shrink-0 rounded-sm ring-1 ring-inset ring-bg/20", faceFill(c.color).className)} style={faceFill(c.color).style} />
                  <span className="max-w-40 truncate">{c.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 p-compact sm:p-card lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:items-center lg:gap-card-lg">
        {/* identity: the drawn card, its name and number */}
        <div className="flex min-w-0 items-center gap-3">
          <MiniCard color={card.color} network={card.network} last4={card.last4} className="w-16 lg:w-24 lg:p-2" />
          <div className="min-w-0">
            <p className="card-title truncate text-lg">{card.name}</p>
            <p className="text-xs text-muted">{card.last4 ? <>Card ending <span className="money">{card.last4}</span></> : "Credit card"}</p>
          </div>
          <Button size="icon" variant="ghost" className="ml-auto text-muted lg:hidden" aria-label="Show all transactions" onClick={() => go({ pay: null })}>
            <X size={16} />
          </Button>
        </div>

        {/* figures: ruled cells, two per row on phones */}
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-inset border border-border bg-border sm:grid-cols-3">
          {facts.map((f, i) => (
            <div key={f.label} className={cn("min-w-0 bg-surface p-3", i === 0 && "col-span-2 sm:col-span-1")}>
              <dt className="text-label text-muted">{f.label}</dt>
              <dd className="mt-1">{f.value}</dd>
              {f.note ? <dd className="mt-0.5 text-xs text-muted">{f.note}</dd> : null}
            </div>
          ))}
        </dl>

        <div className="flex flex-wrap items-center gap-2 lg:flex-col lg:items-stretch">
          <Button size="sm" variant="accent" onClick={() => setPaying(true)}>
            <Banknote size={16} /> Mark payment
          </Button>
          <Link
            href={`/transactions?tab=cards#card-${card.id}`}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-control border border-border bg-surface-2 px-3 text-sm font-medium transition-[background-color] duration-(--dur-fast) hover:bg-surface-3"
          >
            <CreditCard size={16} /> Card details
          </Link>
          <Button size="sm" variant="ghost" className="max-lg:hidden" onClick={() => go({ pay: null })}>
            <X size={16} /> All transactions
          </Button>
        </div>

        {utilization !== null && band ? (
          <div className="lg:col-span-3">
            <div className="mb-1.5 flex items-baseline justify-between gap-3 text-xs text-muted">
              <span>
                <span className="num text-text">{formatPercent(utilization)}</span> of limit used · {band.label}
              </span>
              <span>30% guide</span>
            </div>
            <UtilMeter value={utilization} />
          </div>
        ) : null}
      </div>

      <p className="border-t border-border px-compact py-2 text-xs text-faint sm:px-card">
        Balance on each entry is what you owed after it, as the bank bills: EMI purchases add each installment when it bills, payments lower it
      </p>

      {paying ? (
        <PaySheet cardId={card.id} cardName={card.name} suggested={s?.remaining ?? 0} outstanding={Math.max(0, outstanding)} open onClose={() => setPaying(false)} currency={currency} today={today} />
      ) : null}
    </section>
  );
}
