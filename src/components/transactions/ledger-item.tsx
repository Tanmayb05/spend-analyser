"use client";

import Link from "next/link";
import { Banknote, ExternalLink, Plane } from "lucide-react";
import { useAppData } from "@/components/app-data";
import { Badge } from "@/components/ui/badge";
import { categoryColor } from "@/components/charts/colors";
import { formatMoney } from "@/lib/money";
import { formatDay } from "@/lib/dates";
import { monogram } from "@/lib/monogram";
import { cn } from "@/lib/utils";
import type { LedgerRow } from "@/lib/data/types";

export type LedgerRowWithLink = LedgerRow & {
  external_url?: string | null;
  notes?: string | null;
  /** credit-card view: balance owed on the card after this entry (undefined outside that view, null before tracking began) */
  card_balance?: number | null;
  /** credit-card view: position in the card's history, orders same-day entries */
  card_order?: number;
};

/** One ledger row. Tapping opens the parent transaction for editing. */
export function LedgerItem({ row, showDate = true, right, showKind = false, onOpen, tint, focusable = true }: { /** false: mouse-only (select mode, where the row's own toggle takes keyboard focus). */ focusable?: boolean; row: LedgerRowWithLink; /** Colour for the tile instead of the category's (the trip page matches its spending breakdown). */ tint?: string; showDate?: boolean; /** Open a detail view instead of the edit form. */ onOpen?: (row: LedgerRowWithLink) => void; right?: React.ReactNode; /** Tag each row Regular or Trip (calendar day list). */ showKind?: boolean }) {
  const app = useAppData();
  const cat = app.maps.category.get(row.category_id);
  const sub = row.subcategory_id ? app.maps.subcategory.get(row.subcategory_id) : null;
  const trip = row.trip_id ? app.maps.trip.get(row.trip_id) : null;
  const title = row.is_lump ? `${row.description} (trip)` : row.merchant_name || row.description || sub?.name || cat?.name || "Transaction";
  const income = row.type === "income";
  const refund = row.type === "refund";
  const foreign = row.orig_currency && row.orig_currency !== app.currency;
  const linkHref = safeHttpUrl(row.external_url);
  // trips set to "not counted" are shown for context but left out of every total
  const uncounted = showKind && trip?.include_mode === "excluded";

  return (
    <div className="relative flex min-h-14 w-full items-center gap-3 rounded-control px-2 py-2 text-left transition-colors hover:bg-surface-2">
      <button
        type="button"
        disabled={!row.txn_id}
        data-nav-item={focusable || undefined}
        tabIndex={focusable ? undefined : -1}
        onClick={() => row.txn_id && (onOpen ? onOpen(row) : app.openTxnSheet({ id: row.txn_id }))}
        className="absolute inset-0 z-0 rounded-control disabled:cursor-default focus-visible:outline-offset-0"
        aria-label={row.txn_id ? `View ${title}` : undefined}
      />
      {/* merchant monogram on a tile tinted with the category colour */}
      <span
        aria-hidden
        className="pointer-events-none relative z-10 grid h-9 w-9 shrink-0 place-items-center rounded-inset text-xs font-medium text-text"
        style={{ background: `color-mix(in srgb, ${tint ?? categoryColor(cat)} 24%, var(--surface-3))` }}
      >
        {monogram(row.merchant_name || title)}
      </span>
      <span className="pointer-events-none relative z-10 min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
          {showDate ? <span>{formatDay(row.entry_date)}</span> : null}
          {showDate ? <span aria-hidden>·</span> : null}
          <span className="max-w-full truncate">{sub ? `${cat?.name} › ${sub.name}` : cat?.name}</span>
          {linkHref ? (
            <a
              href={linkHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open link for ${title}`}
              title="Open related link"
              className="pointer-events-auto inline-flex shrink-0 items-center gap-1 font-medium text-accent transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <ExternalLink size={14} />
              <span className="hidden sm:inline">Link</span>
            </a>
          ) : null}
          {row.installment_seq ? (
            showKind ? (
              <span className="shrink-0 text-plan">
                {row.installment_seq}/{row.installment_count}
              </span>
            ) : (
              <PlanBadge row={row} />
            )
          ) : null}
          {showKind && (income || refund) ? (
            <Badge tone="good" className="shrink-0">{income ? "Income" : "Refund"}</Badge>
          ) : null}
          {showKind ? (
            trip ? (
              <span className="inline-flex min-w-0 shrink-0 items-center gap-1 rounded-full bg-trip/15 px-2 py-0.5 font-medium text-trip">
                <span className="max-w-32 truncate">Trip: {trip.name}</span>
              </span>
            ) : (
              row.plan_kind ? (
                <Badge tone="accent" className="shrink-0">
                  {row.plan_kind === "emi" ? "EMI" : row.installment_seq ? "Spread" : "Paid upfront"}
                </Badge>
              ) : income || refund ? null : (
                <Badge className="shrink-0">Regular</Badge>
              )
            )
          ) : trip ? (
            <span className="inline-flex shrink-0 items-center gap-1">
              <Plane size={14} />
              {trip.name}
            </span>
          ) : null}
          {uncounted ? <span className="shrink-0 text-faint">not counted</span> : null}
          {row.is_scheduled ? (
            <Badge tone="warn" className="shrink-0">Scheduled</Badge>
          ) : null}
        </span>
      </span>
      {right ?? (
        <span className="pointer-events-none relative z-10 shrink-0 text-right">
          <span className={cn("money block text-sm font-medium", income && "text-good", refund && "text-good", uncounted && "text-muted line-through decoration-faint")}>
            {formatMoney(income || refund ? Math.abs(Number(row.amount)) : -Math.abs(Number(row.amount)), app.currency, { signed: true })}
          </span>
          {foreign && !row.installment_seq ? <span className="money block text-xs text-faint">{formatMoney(Number(row.orig_amount), row.orig_currency!)}</span> : null}
          {row.card_balance != null ? (
            <CardBalance value={row.card_balance} currency={app.currency} />
          ) : row.card_balance === null ? (
            <span className="block text-xs text-faint" title="Bought before tracking began on this card, so it is part of the opening balance">In opening balance</span>
          ) : null}
        </span>
      )}
    </div>
  );
}

/** "Bal $1,240": what was owed on the card after an entry. Shown under the amount in the credit-card view. */
function CardBalance({ value, currency }: { value: number; currency: string }) {
  return (
    <span className="block text-xs text-muted" title="Balance owed on the card after this entry">
      <span className="sr-only">Balance after: </span>
      <span aria-hidden>Bal </span>
      <span className="money">{formatMoney(value, currency)}</span>
    </span>
  );
}

export type CardPaymentLine = { id: string; date: string; amount: number; note: string | null; balance: number | null; order: number };

/** A bill payment in the credit-card view. Not spend, so it never sits in the ledger; it only lowers the balance. */
export function CardPaymentItem({ pay, showDate }: { pay: CardPaymentLine; showDate?: boolean }) {
  const app = useAppData();
  return (
    <div className="flex min-h-14 w-full items-center gap-3 rounded-control px-2 py-2">
      <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-inset bg-good/15 text-good">
        <Banknote size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">Card payment</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
          {showDate ? <span>{formatDay(pay.date)} ·</span> : null}
          <span className="truncate">{pay.note || "Bill paid, not counted as spend"}</span>
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="money block text-sm font-medium text-good">{formatMoney(pay.amount, app.currency, { signed: true })}</span>
        {pay.balance != null ? <CardBalance value={pay.balance} currency={app.currency} /> : null}
      </span>
    </div>
  );
}

/** "EMI 2/12" badge; links to that plan in the Plans tab. */
export function PlanBadge({ row }: { row: LedgerRow }) {
  const badge = (
    <Badge tone={row.plan_kind === "emi" ? "warn" : "accent"}>
      {row.plan_kind === "emi" ? "EMI" : "Spread"} {row.installment_seq}/{row.installment_count}
    </Badge>
  );
  if (!row.txn_id) return <span className="shrink-0">{badge}</span>;
  return (
    <Link href={`/transactions?tab=plans#plan-${row.txn_id}`} aria-label={`View plan: ${row.plan_kind === "emi" ? "EMI" : "Spread"} ${row.installment_seq} of ${row.installment_count}`} className="pointer-events-auto shrink-0 rounded-full hover:opacity-80 focus-visible:outline-2 focus-visible:outline-accent">
      {badge}
    </Link>
  );
}

function safeHttpUrl(value?: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname ? url.href : null;
  } catch {
    return null;
  }
}
