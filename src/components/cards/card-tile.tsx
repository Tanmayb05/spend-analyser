"use client";

import { useState } from "react";
import Link from "next/link";
import { Banknote, ChevronRight, ReceiptText, RotateCw, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { deleteCardPayment } from "@/app/(app)/transactions/card-actions";
import { CardSettingsSheet, PaySheet, type CardSettings } from "./card-forms";
import { CardFace, type CardLook } from "./card-face";
import { FlipCard } from "./flip-card";
import { utilBand, type CardPayment, type CardSummary } from "@/lib/cards";
import { formatDay, relativeDays } from "@/lib/dates";
import { formatMoney, formatPercent } from "@/lib/money";
import { cn } from "@/lib/utils";

const toneVar = { good: "var(--good)", warn: "var(--warn)", bad: "var(--bad)" } as const;

/** Horizontal meter of utilization with 30% guide tick. */
export function UtilMeter({ value, className }: { value: number; className?: string }) {
  const band = utilBand(value);
  return (
    <div className={cn("relative h-2 w-full overflow-hidden rounded-inset bg-surface-3", className)} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label="Credit utilization">
      <div className="h-full rounded-inset transition-[width] duration-(--dur-base)" style={{ width: `${Math.min(100, value * 100)}%`, background: toneVar[band.tone] }} />
      <div className="absolute inset-y-0 w-px bg-text/40" style={{ left: "30%" }} title="30% guide" />
    </div>
  );
}

export function CardTile({ data, payments, settings, look, currency, today }: { data: CardSummary; payments: CardPayment[]; settings: CardSettings; look: CardLook; currency: string; today: string }) {
  const [sheet, setSheet] = useState<"pay" | "edit" | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const a = useAction();
  const money = (n: number) => formatMoney(n, currency);
  const s = data.statement;
  const band = data.utilization !== null ? utilBand(data.utilization) : null;
  const rows: [string, string, boolean][] = [];
  if (data.available !== null) rows.push(["Available", money(data.available), true]);
  if (data.cycle) rows.push(["This cycle so far", money(data.unbilled), true]);
  if (data.emiLocked > 0.005) rows.push(["EMI not yet billed", money(data.emiLocked), true]);
  if (data.cycle) rows.push(["Next statement", formatDay(data.cycle.closing), false]);

  return (
    <Card id={`card-${data.card.id}`} className="min-w-0 scroll-mt-24">
      {/* the face fills the card's width; drag or tap it to turn it over for the balance */}
      <FlipCard
        className="aspect-[1.586/1] sm:aspect-auto sm:h-72"
        front={(flip) => (
          <CardFace
            fluid
            utilization={data.utilization}
            look={look}
            name={data.card.name}
            limit={data.card.credit_limit ? formatMoney(data.card.credit_limit, currency, { whole: true }) : null}
            onEdit={() => setSheet("edit")}
            extra={
              <Button size="icon" variant="ghost" className="h-9 w-9 text-bg hover:bg-bg/15" aria-label="Turn card over to see balance" onClick={flip}>
                <RotateCw size={16} />
              </Button>
            }
          />
        )}
        back={(flip) => (
          <div className="flex h-full flex-col overflow-y-auto rounded-card border border-border bg-surface-2 p-compact">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-label text-muted">Owed now</p>
                <p className="num-lg mt-1 text-2xl font-medium">{money(data.outstanding)}</p>
              </div>
              <div className="flex items-start gap-2">
                {data.utilization !== null && band ? (
                  <div className="text-right">
                    <Badge tone={band.tone}>{band.label}</Badge>
                    <p className="num mt-1 text-sm text-muted">{formatPercent(data.utilization)} used</p>
                  </div>
                ) : null}
                <Button size="icon" variant="ghost" className="-mr-2 -mt-2 h-9 w-9" aria-label="Turn card back over" onClick={flip}>
                  <RotateCw size={16} />
                </Button>
              </div>
            </div>
            {data.utilization !== null ? <UtilMeter value={data.utilization} className="mt-3" /> : null}
            {rows.length ? (
              <dl className="mt-3 grid text-sm sm:grid-cols-2 sm:gap-x-card-lg">
                {rows.map(([k, v, isMoney]) => (
                  <div key={k} className="flex items-baseline justify-between gap-3 border-t border-border py-1.5">
                    <dt className="text-muted">{k}</dt>
                    <dd className={isMoney ? "money" : "num"}>{v}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border pt-3">
              {s ? (
                <div className="min-w-0 text-sm">
                  <p>
                    Statement {formatDay(s.closing)} · <span className="money">{money(s.amount)}</span>
                  </p>
                  <p className="text-muted">
                    {s.status === "paid"
                      ? s.amount > 0 ? <>Paid · <span className="money">{money(s.paid)}</span></> : "Nothing to pay"
                      : <><span className="money">{money(s.remaining)}</span> left · due {formatDay(s.due)} ({relativeDays(s.due, today)})</>}
                  </p>
                  {s.status !== "paid" && s.minDue > 0 ? (
                    <p className={cn("text-xs", s.paid >= s.minDue ? "text-muted" : s.status === "overdue" ? "text-bad" : "text-muted")}>
                      {s.paid >= s.minDue ? `Minimum ${money(s.minDue)} covered · pay in full to avoid interest` : `Minimum due ~${money(s.minDue)}${s.paid > 0 ? ` · ${money(s.minDue - s.paid)} more to cover it` : ""}`}
                    </p>
                  ) : null}
                </div>
              ) : !data.card.statement_day ? (
                <p className="min-w-0 flex-1 text-sm text-muted">Add the statement and due day to see bills and reminders.</p>
              ) : <span />}
              <div className="flex shrink-0 items-center gap-2">
                {s ? (s.status === "paid" ? <Badge tone="good">Paid</Badge> : <Badge tone={s.status === "overdue" ? "bad" : "warn"}>{s.status === "overdue" ? "Overdue" : "Due"}</Badge>) : null}
                <Button size="sm" variant="accent" onClick={() => setSheet("pay")}>
                  <Banknote size={16} /> Mark payment
                </Button>
              </div>
            </div>
          </div>
        )}
      />

      {/* the card's own statement: Activity filtered to it, with a running balance */}
      <Link
        href={`/transactions?pay=${data.card.id}`}
        className="group mt-3 flex min-h-11 items-center gap-3 rounded-control px-2 text-sm transition-[background-color] duration-(--dur-fast) ease-(--ease-ui) hover:bg-surface-2"
      >
        <ReceiptText size={16} className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1">
          <span className="font-medium">Transactions</span>
          <span className="text-muted"> · with running balance</span>
        </span>
        <ChevronRight size={16} className="shrink-0 text-muted transition-transform duration-(--dur-fast) ease-(--ease-ui) group-hover:translate-x-0.5" />
      </Link>

      {payments.length ? (
        <details className="mt-4">
          <summary className="cursor-pointer list-none text-sm text-muted">Payments · {payments.length} · tap to show</summary>
          <ul className="mt-2 divide-y divide-border">
            {payments.slice(0, 24).map((p) => (
              <li key={p.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{formatDay(p.date)}{p.note ? <span className="text-muted"> · {p.note}</span> : null}</span>
                <span className="money">{money(p.amount)}</span>
                <Button
                  size={confirmId === p.id ? "sm" : "icon"}
                  variant="ghost"
                  className="text-bad"
                  aria-label={confirmId === p.id ? "Tap again to delete" : "Delete payment"}
                  onClick={() => (confirmId === p.id ? a.run(() => deleteCardPayment(p.id), () => setConfirmId(null)) : setConfirmId(p.id))}
                >
                  <Trash2 size={16} />
                  {confirmId === p.id ? "Confirm" : null}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {sheet === "pay" ? (
        <PaySheet cardId={data.card.id} cardName={data.card.name} suggested={s?.remaining ?? 0} outstanding={Math.max(0, data.outstanding)} open onClose={() => setSheet(null)} currency={currency} today={today} />
      ) : null}
      {sheet === "edit" ? <CardSettingsSheet card={settings} open onClose={() => setSheet(null)} currency={currency} today={today} /> : null}
    </Card>
  );
}
