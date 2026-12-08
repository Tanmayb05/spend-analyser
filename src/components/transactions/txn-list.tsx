"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, m } from "motion/react";
import { toast } from "sonner";
import { CheckSquare, Square, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CardPaymentItem, LedgerItem, type CardPaymentLine, type LedgerRowWithLink } from "./ledger-item";
import { SwipeRow } from "./swipe-row";
import { TxnDetail } from "./txn-detail";
import { useBackSheet } from "@/hooks/use-back-nav";
import { useAppData } from "@/components/app-data";
import { useShortcut, useShortcuts } from "@/components/shortcuts/shortcuts-provider";
import { ShortcutHint } from "@/components/ui/kbd";
import { formatDay } from "@/lib/dates";
import { tintKey } from "@/lib/tint";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { TxnSort } from "@/lib/analytics/filters";
import { deleteTransactions, restoreTransactions } from "@/app/(app)/transactions/actions";
import type { LedgerRow } from "@/lib/data/types";

type Group = { key: string; title: string; note: string; rows: LedgerRowWithLink[]; showDate: boolean; upcoming?: boolean; pays?: CardPaymentLine[] };

type Line = { kind: "row"; row: LedgerRowWithLink; key: string } | { kind: "pay"; pay: CardPaymentLine; key: string };

/**
 * Credit-card view: put bill payments into the day groups (adding days that only have a payment) and order each day by
 * the card's history so the running balance reads top to bottom. "Largest first" mixes them in by size.
 */
export function mergePayments<G extends { key: string; day: string | null; rows: LedgerRowWithLink[] }>(groups: G[], pays: CardPaymentLine[], sort: TxnSort, make: (day: string | null) => G): (G & { pays: CardPaymentLine[] })[] {
  const out = groups.map((g) => ({ ...g, pays: [] as CardPaymentLine[] }));
  for (const p of pays) {
    const day = sort === "largest" ? null : p.date;
    let g = out.find((x) => x.day === day);
    if (!g) {
      g = { ...make(day), pays: [] };
      out.push(g);
    }
    g.pays.push(p);
  }
  if (sort !== "largest") out.sort((a, b) => ((a.day ?? "") < (b.day ?? "") ? -1 : 1) * (sort === "oldest" ? 1 : -1));
  return out;
}

/** A group's rows and payments in display order. */
export function groupLines(rows: LedgerRowWithLink[], pays: CardPaymentLine[], keys: string[], sort: TxnSort): Line[] {
  const lines: Line[] = [...rows.map((row, i) => ({ kind: "row" as const, row, key: keys[i] })), ...pays.map((pay) => ({ kind: "pay" as const, pay, key: `pay-${pay.id}` }))];
  if (!pays.length) return lines;
  if (sort === "largest") {
    const size = (l: Line) => (l.kind === "pay" ? l.pay.amount : Math.abs(Number(l.row.amount)));
    return lines.sort((a, b) => size(b) - size(a));
  }
  const order = (l: Line) => (l.kind === "pay" ? l.pay.order : l.row.card_order ?? -1);
  return lines.sort((a, b) => (order(a) - order(b)) * (sort === "oldest" ? 1 : -1));
}

/** Day groups (newest or oldest first), or one flat "largest first" group. */
export function groupRows(rows: LedgerRow[], sort: TxnSort): { key: string; day: string | null; rows: LedgerRow[] }[] {
  if (sort === "largest") {
    return rows.length ? [{ key: "largest", day: null, rows: [...rows].sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount))) }] : [];
  }
  const days = new Map<string, LedgerRow[]>();
  for (const r of rows) {
    const l = days.get(r.entry_date) ?? [];
    l.push(r);
    days.set(r.entry_date, l);
  }
  return [...days.entries()]
    .sort(([a], [b]) => (sort === "oldest" ? (a < b ? -1 : 1) : a < b ? 1 : -1))
    .map(([day, list]) => ({ key: day, day, rows: list }));
}

/**
 * Keys that stay the same for a row across filter, sort and delete changes (enter/exit animations need them).
 * Index is only appended for the rare exact duplicate.
 */
export function rowKeys(rows: LedgerRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `${r.txn_id ?? r.trip_id}-${r.installment_seq ?? 0}-${r.entry_date}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}~${n}` : base;
  });
}

const rowMotion = {
  layout: "position" as const,
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
};

/** "$420 spent" / "$6,650 received" for a day's rows (spent wins when both). */
export function dayNote(rows: LedgerRow[], currency: string): string {
  const spent = rows.reduce((a, r) => a + Number(r.spend), 0);
  const income = rows.reduce((a, r) => a + Number(r.income), 0);
  if (spent > 0) return `${formatMoney(spent, currency, { whole: spent >= 1000 })} spent`;
  if (income > 0) return `${formatMoney(income, currency, { whole: income >= 1000 })} received`;
  return "";
}

/** Day-grouped list with select mode + bulk delete (with undo). Scheduled rows sit in their own "Upcoming" group. */
export function TxnList({ rows, upcoming = [], sort = "newest", tints, payments = [] }: { rows: LedgerRowWithLink[]; upcoming?: LedgerRowWithLink[]; sort?: TxnSort; /** tile colour per tintKey, to override the category colours */ tints?: Record<string, string>; /** credit-card view: bill payments, shown among the entries */ payments?: CardPaymentLine[] }) {
  const app = useAppData();
  const router = useRouter();
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const detail = useBackSheet<LedgerRowWithLink>(); // Back closes the detail sheet

  const groups: Group[] = mergePayments(groupRows(rows, sort), payments, sort, (day) => ({ key: day ?? "largest", day, rows: [] })).map((g) => {
    const paid = g.pays.reduce((a, p) => a + p.amount, 0);
    const spentNote = dayNote(g.rows, app.currency);
    return {
      key: g.key,
      title: g.day ? formatDay(g.day) : "Largest first",
      note: g.day ? spentNote || (paid ? `${formatMoney(paid, app.currency, { whole: paid >= 1000 })} paid` : "") : "",
      rows: g.rows,
      pays: g.pays,
      showDate: !g.day,
    };
  });
  if (upcoming.length) {
    const sum = upcoming.reduce((a, r) => a + Number(r.spend) - Number(r.income), 0);
    const newestFirst = sort === "newest";
    // newest-first: upcoming sits on top, furthest date first; other sorts keep it at the end, soonest first
    groups[newestFirst ? "unshift" : "push"]({
      key: "upcoming",
      title: "Upcoming",
      note: `${upcoming.length} scheduled · ${formatMoney(Math.abs(sum), app.currency, { whole: Math.abs(sum) >= 1000 })}${sum < 0 ? " in" : ""}`,
      rows: [...upcoming].sort((a, b) => ((a.entry_date < b.entry_date ? -1 : 1) * (newestFirst ? -1 : 1))),
      showDate: true,
      upcoming: true,
    });
  }
  const count = rows.length + upcoming.length + payments.length;
  const keys = useShortcuts();
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
  };

  // keyboard: x toggles the focused row, ⌘A / Ctrl+A picks every entry, ⌘⌫ / Ctrl+Backspace deletes (with undo), Esc leaves select mode
  useShortcut("select.toggle", () => {
    const id = document.activeElement?.closest<HTMLElement>("[data-txn-id]")?.dataset.txnId;
    if (id) toggle(id);
  }, selecting);
  useShortcut("select.all", () => {
    const all = [...rows, ...upcoming].map((r) => r.txn_id).filter((id): id is string => Boolean(id));
    setPicked((p) => (p.size === new Set(all).size ? new Set() : new Set(all)));
  }, selecting);
  useShortcut("select.delete", () => {
    if (picked.size && !pending) bulkDelete();
  }, selecting);
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      setSelecting(false);
      setPicked(new Set());
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selecting]);

  const toggle = (id: string | null) => {
    if (!id) return;
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  function bulkDelete() {
    const ids = [...picked];
    start(async () => {
      const res = await deleteTransactions(ids);
      if (!res.ok) return void toast.error(res.error);
      setPicked(new Set());
      setSelecting(false);
      router.refresh();
      toast(`Deleted ${ids.length} ${ids.length === 1 ? "transaction" : "transactions"}`, {
        action: {
          label: "Undo",
          onClick: async () => {
            const r = await restoreTransactions(res.data);
            if (r.ok) router.refresh();
            else toast.error(r.error);
          },
        },
      });
    });
  }

  return (
    <div className="relative">
      <div className="mb-3 flex items-center justify-between">
        <p className="num text-sm text-muted">{count} {count === 1 ? "entry" : "entries"}</p>
        {selecting ? (
          <Button variant="ghost" size="sm" onClick={stopSelecting}>
            Cancel
          </Button>
        ) : count ? (
          <Button variant="ghost" size="sm" data-shortcut="select-start" aria-keyshortcuts={keys.aria("select.start")} onClick={() => setSelecting(true)}>
            <CheckSquare size={16} /> Select <ShortcutHint id="select.start" />
          </Button>
        ) : null}
      </div>

      {/* initial={false}: no entrance on first paint; rows and day groups fade in/out and the rest slide into place */}
      <AnimatePresence initial={false} mode="popLayout">
        {groups.map((g) => {
          const keysForRows = rowKeys(g.rows);
          return (
            <m.section
              key={g.key}
              {...rowMotion}
              aria-label={g.upcoming ? "Upcoming scheduled" : undefined}
              className={cn("mb-4", g.upcoming && "mt-1 rounded-card border border-dashed border-border p-2")}
            >
              <div className="flex items-center justify-between gap-3 px-2 py-2 text-label text-muted">
                <span className={cn(g.upcoming && "text-warn")}>{g.title}</span>
                {g.note ? <span className="num">{g.upcoming ? g.note : `· ${g.note}`}</span> : null}
              </div>
              <div className="relative -mx-2 divide-y divide-border border-t border-border">
                <AnimatePresence initial={false} mode="popLayout">
                  {groupLines(g.rows, g.pays ?? [], keysForRows, sort).map((line) => {
                    const k = line.key;
                    if (line.kind === "pay") {
                      return (
                        <m.div key={k} {...rowMotion} className={cn(selecting && "pl-11 opacity-60")}>
                          <CardPaymentItem pay={line.pay} showDate={g.showDate} />
                        </m.div>
                      );
                    }
                    const r = line.row;
                    if (!selecting) {
                      return (
                        <m.div key={k} {...rowMotion}>
                          <SwipeRow txnId={r.txn_id} label={r.merchant_name || r.description || "transaction"}>
                            <LedgerItem row={r} showDate={g.showDate} onOpen={detail.show} tint={tints?.[tintKey(r)]} />
                          </SwipeRow>
                        </m.div>
                      );
                    }
                    const on = r.txn_id ? picked.has(r.txn_id) : false;
                    return (
                      <m.div key={k} {...rowMotion} data-txn-id={r.txn_id ?? undefined} className={cn("flex items-center gap-1 rounded-control", on && "bg-surface-3 ring-1 ring-inset ring-accent")}>
                        <button type="button" data-nav-item disabled={!r.txn_id} onClick={() => toggle(r.txn_id)} className="grid h-11 w-11 shrink-0 place-items-center text-muted" aria-pressed={on} aria-label={`Select ${r.merchant_name || r.description || "entry"}`}>
                          {on ? <CheckSquare size={18} className="text-accent" /> : <Square size={18} />}
                        </button>
                        <div className="min-w-0 flex-1" onClickCapture={(e) => { e.stopPropagation(); e.preventDefault(); toggle(r.txn_id); }}>
                          <LedgerItem row={r} showDate={g.showDate} tint={tints?.[tintKey(r)]} focusable={false} />
                        </div>
                      </m.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            </m.section>
          );
        })}
      </AnimatePresence>

      <TxnDetail row={detail.value} onClose={detail.hide} />

      {selecting ? (
        <div role="toolbar" aria-label="Bulk actions" className="sticky bottom-24 z-30 mt-3 flex items-center justify-between gap-3 rounded-card border border-border bg-surface-3 p-3 shadow-pop lg:bottom-4">
          <span className="text-sm text-muted" aria-live="polite">{picked.size ? `${picked.size} selected` : "Pick entries to delete"}</span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={stopSelecting} aria-label="Cancel selection">
              <X size={16} />
            </Button>
            <Button variant="danger" size="sm" disabled={!picked.size || pending} onClick={bulkDelete} aria-keyshortcuts={keys.aria("select.delete")}>
              <Trash2 size={16} /> Delete {picked.size || ""}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
