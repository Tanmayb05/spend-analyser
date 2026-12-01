"use client";
import { useOptimistic, useRef, useState, useSyncExternalStore, useTransition, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, ReceiptText, Share2, X } from "lucide-react";
import { useAppData } from "@/components/app-data";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { ZigEdge } from "@/components/ui/zig-edge";
import { GroceryShelf } from "./grocery-shelf";
import {
  addGroceryItem,
  addGrocerySuggestions,
  clearTickedGrocery,
  removeGroceryItem,
  setGroceryCategory,
  setGroceryChecked,
  setGroceryStaple,
} from "@/app/(app)/items/grocery-actions";
import { estTotal, groupList, matchKey, toShareText, type Suggestion } from "@/lib/grocery";
import type { GroceryData, GroceryRow } from "@/lib/data/grocery";
import { monogram } from "@/lib/monogram";
import { formatMoney } from "@/lib/money";
import { cn, round2 } from "@/lib/utils";

type Result = { ok: true; message?: string } | { ok: false; error: string };
type Op =
  | { type: "add"; rows: GroceryRow[] }
  | { type: "toggle"; id: string; checked: boolean }
  | { type: "remove"; id: string }
  | { type: "clear" };

function reduce(items: GroceryRow[], op: Op): GroceryRow[] {
  switch (op.type) {
    case "add":
      return [...items, ...op.rows];
    case "toggle":
      return items.map((i) => (i.id === op.id ? { ...i, checked_at: op.checked ? new Date().toISOString() : null } : i));
    case "remove":
      return items.filter((i) => i.id !== op.id);
    case "clear":
      return items.filter((i) => !i.checked_at);
  }
}

/** Store/Aisle choice, remembered per browser. Storage can be blocked, so every access is guarded. */
const GROUP_KEY = "grocery-group";
type GroupBy = "store" | "aisle";
const groupListeners = new Set<() => void>();
const readGroup = (): GroupBy => {
  try {
    return localStorage.getItem(GROUP_KEY) === "aisle" ? "aisle" : "store";
  } catch {
    return "store";
  }
};
let memoryGroup: GroupBy | null = null;
const groupStore = {
  subscribe(fn: () => void) {
    groupListeners.add(fn);
    return () => groupListeners.delete(fn);
  },
  get: (): GroupBy => memoryGroup ?? readGroup(),
  set(v: GroupBy) {
    memoryGroup = v;
    try {
      localStorage.setItem(GROUP_KEY, v);
    } catch {}
    groupListeners.forEach((fn) => fn());
  },
};
let tmp = 0;
const draft = (name: string, over: Partial<GroceryRow> = {}): GroceryRow => ({
  id: `tmp-${++tmp}`,
  name,
  match_name: matchKey(name),
  quantity: null,
  unit: null,
  note: null,
  merchant_id: null,
  est_price: null,
  checked_at: null,
  receipt_item_id: null,
  paid: null,
  txn_id: null,
  source: "manual",
  sort_order: Number.MAX_SAFE_INTEGER,
  ...over,
});

/** `focusAdd`: opened from the command menu ("Add to grocery list"), so the add row takes focus. */
export function GroceryTab({ data, today, currency, categories, focusAdd }: { data: GroceryData; today: string; currency: string; categories: { id: string; name: string }[]; focusAdd?: boolean }) {
  const [items, apply] = useOptimistic(data.items, reduce);
  const [hidden, hide] = useOptimistic<Set<string>, string[]>(new Set(), (s, keys) => new Set([...s, ...keys]));
  const [, start] = useTransition();
  const by = useSyncExternalStore(groupStore.subscribe, groupStore.get, () => "store" as const);
  // just-ticked rows stay in place long enough to see the strike, then sink
  const [settling, setSettling] = useState<Set<string>>(new Set());

  const pickGroup = (v: GroupBy) => groupStore.set(v);

  const run = (op: Op | null, action: () => Promise<Result>, extra?: () => void) =>
    start(async () => {
      if (op) apply(op);
      extra?.();
      const r = await action();
      if (!r.ok) toast.error(r.error);
      else if (r.message) toast.success(r.message);
    });

  const addSuggestions = (list: Suggestion[]) =>
    run(
      { type: "add", rows: list.map((s) => draft(s.name, { match_name: s.key, quantity: s.quantity === 1 ? null : s.quantity, est_price: s.estPrice, merchant_id: s.merchant_id, source: "suggested" })) },
      () => addGrocerySuggestions(list.map((s) => ({ name: s.name, match_name: s.key, quantity: s.quantity === 1 ? null : s.quantity, est_price: s.estPrice, merchant_id: s.merchant_id }))),
      () => hide(list.map((s) => s.key)),
    );

  const staple = (s: Suggestion, change: { mode?: "pinned" | "muted" | null; snoozeDays?: number }) =>
    run(null, () => setGroceryStaple({ match_name: s.key, ...change }), () => (change.mode === "pinned" || change.mode === null ? undefined : hide([s.key])));

  const toggle = (row: GroceryRow) => {
    const checked = !row.checked_at;
    if (checked) {
      setSettling((s) => new Set(s).add(row.id));
      setTimeout(() => setSettling((s) => {
        const n = new Set(s);
        n.delete(row.id);
        return n;
      }), 700);
    }
    run({ type: "toggle", id: row.id, checked }, () => setGroceryChecked(row.id, checked));
  };

  const open = items.filter((i) => !i.checked_at || settling.has(i.id));
  const ticked = items.filter((i) => i.checked_at && !settling.has(i.id));
  const opts = { merchantName: (id: string) => data.merchants[id], aisleOf: (i: GroceryRow) => data.aisles[matchKey(i.match_name || i.name)] ?? null };
  const groups = groupList(open, by, opts);
  const total = estTotal(items.filter((i) => !i.checked_at));
  const suggestions = data.suggestions.filter((s) => !hidden.has(s.key));

  const share = async () => {
    const text = toShareText(groupList(items.filter((i) => !i.checked_at), by, opts));
    try {
      if (navigator.share && window.matchMedia("(pointer: coarse)").matches) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        toast.success("List copied");
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.error("Couldn't share the list");
    }
  };

  return (
    <div className="space-y-4">
      <GroceryShelf suggestions={suggestions} today={today} currency={currency} onAdd={addSuggestions} onStaple={staple} />

      <section aria-label="Grocery list" className="max-w-2xl rounded-card border border-border bg-surface p-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="card-title">List</h2>
            <p className="mt-1 text-sm text-muted">{open.length ? `${items.filter((i) => !i.checked_at).length} to buy` : "Nothing to buy yet"}</p>
          </div>
          <div className="flex items-center gap-2">
            <Segmented size="sm" ariaLabel="Group by" value={by} onChange={pickGroup} options={[{ value: "store", label: "Store" }, { value: "aisle", label: "Aisle" }]} />
            <Button size="sm" variant="outline" onClick={share} disabled={!items.some((i) => !i.checked_at)} aria-label="Share or copy the list">
              <Share2 size={16} /> Share
            </Button>
          </div>
        </div>

        {/* the notepad sheet */}
        <div>
          <ZigEdge />
          <div className="relative bg-surface-2 pb-4">
            <span aria-hidden className="absolute bottom-0 left-10 top-0 w-px bg-accent/40" />
            <AddRow autoFocus={focusAdd} onAdd={(name, quantity) => run({ type: "add", rows: [draft(name, { quantity })] }, () => addGroceryItem({ name, quantity }))} />
            {groups.map((g) => (
              <div key={g.key}>
                <GroupHeading label={g.label} tile={by === "store" && g.key !== "store:none"} subtotal={sumOpen(g.items)} currency={currency} />
                <ul>
                  {g.items.map((i) => (
                    <Row key={i.id} row={i} currency={currency} onToggle={() => toggle(i)} onRemove={() => run({ type: "remove", id: i.id }, () => removeGroceryItem(i.id))} />
                  ))}
                </ul>
              </div>
            ))}
            {!open.length && !ticked.length ? <p className="py-6 pl-14 pr-4 text-sm text-muted">Type an item above, or tap a jar on the shelf</p> : null}

            {ticked.length ? (
              <div className="mt-2">
                <div className="flex items-center justify-between gap-3 py-2 pl-14 pr-3">
                  <span className="text-label text-faint">Ticked ({ticked.length})</span>
                  <Button size="sm" variant="ghost" onClick={() => run({ type: "clear" }, () => clearTickedGrocery())}>
                    Clear ticked
                  </Button>
                </div>
                <ul>
                  {ticked.map((i) => (
                    <Row key={i.id} row={i} currency={currency} onToggle={() => toggle(i)} onRemove={() => run({ type: "remove", id: i.id }, () => removeGroceryItem(i.id))} />
                  ))}
                </ul>
              </div>
            ) : null}

            <Till groups={groups.map((g) => ({ label: g.label, amount: sumOpen(g.items) }))} total={total} paid={round2(items.reduce((s, i) => (i.checked_at && i.paid != null ? s + i.paid : s), 0))} budget={data.budget} currency={currency} />
          </div>
          <ZigEdge flip />
        </div>

        <BudgetPicker data={data} categories={categories} onPick={(id) => run(null, () => setGroceryCategory(id))} />
      </section>
    </div>
  );
}

const sumOpen = (rows: GroceryRow[]) => round2(rows.reduce((s, r) => (!r.checked_at && r.est_price != null ? s + r.est_price : s), 0));

function AddRow({ onAdd, autoFocus }: { onAdd: (name: string, quantity: number | null) => void; autoFocus?: boolean }) {
  const name = useRef<HTMLInputElement>(null);
  const qty = useRef<HTMLInputElement>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = name.current?.value.trim() ?? "";
    if (!n) return;
    const q = Number(qty.current?.value);
    onAdd(n.slice(0, 120), q > 0 ? q : null);
    if (name.current) name.current.value = "";
    if (qty.current) qty.current.value = "";
    name.current?.focus();
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-2 border-b border-border py-2 pl-14 pr-3">
      <input ref={name} autoFocus={autoFocus} aria-label="Item name" placeholder="Add an item" maxLength={120} className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint" />
      <input ref={qty} aria-label="Quantity" placeholder="Qty" type="number" min="0" step="any" inputMode="decimal" className="h-10 w-16 rounded-control border border-border bg-surface px-2 text-sm outline-none transition-colors duration-(--dur-fast) focus:border-accent" />
      <Button type="submit" size="sm" variant="outline">
        Add
      </Button>
    </form>
  );
}

function GroupHeading({ label, tile, subtotal, currency }: { label: string; tile: boolean; subtotal: number; currency: string }) {
  return (
    <div className="flex items-center gap-2 border-b border-border pb-2 pl-14 pr-3 pt-4">
      {tile ? <span aria-hidden className="grid h-6 w-6 place-items-center rounded-inset bg-surface-3 text-xs font-medium">{monogram(label)}</span> : null}
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
      {subtotal ? <span className="money text-xs text-muted">{formatMoney(subtotal, currency)}</span> : null}
    </div>
  );
}

function Row({ row, currency, onToggle, onRemove }: { row: GroceryRow; currency: string; onToggle: () => void; onRemove: () => void }) {
  const checked = !!row.checked_at;
  const pending = row.id.startsWith("tmp-");
  const qty = row.quantity != null ? `${row.quantity}${row.unit ? ` ${row.unit}` : ""}` : row.unit;
  return (
    <li className="group flex items-center border-b border-border pr-1">
      <button type="button" onClick={onToggle} disabled={pending} aria-pressed={checked} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2 pl-3 text-left">
        <span aria-hidden className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors duration-(--dur-fast)", checked ? "border-transparent text-muted" : "border-text/30")}>
          {checked ? <Check size={16} /> : null}
        </span>
        <span className="ml-4 flex min-w-0 flex-1 items-baseline gap-2">
          <span className={cn("relative min-w-0 truncate text-sm transition-colors duration-(--dur-base)", checked && "text-muted")}>
            {row.name}
            <StrikeLine on={checked} />
          </span>
          {qty ? <span className="shrink-0 text-xs text-muted">×{qty}</span> : null}
        </span>
        {row.paid != null ? (
          <span className="money shrink-0 text-xs text-text" title={row.est_price != null ? `Estimated ${formatMoney(row.est_price, currency)}` : undefined}>
            {formatMoney(row.paid, currency)}
          </span>
        ) : (
          <span className={cn("money shrink-0 text-xs", checked ? "text-faint" : "text-muted")}>{row.est_price != null ? formatMoney(row.est_price, currency) : ""}</span>
        )}
      </button>
      {row.txn_id ? <ReceiptLink txnId={row.txn_id} name={row.name} /> : null}
      <button
        type="button"
        onClick={onRemove}
        disabled={pending}
        aria-label={`Remove ${row.name}`}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-control text-faint transition-[color,opacity] duration-(--dur-fast) hover:text-text sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
      >
        <X size={16} />
      </button>
    </li>
  );
}

/** Ticked by a scanned receipt: opens the transaction that receipt is on. */
function ReceiptLink({ txnId, name }: { txnId: string; name: string }) {
  const app = useAppData();
  return (
    <button
      type="button"
      onClick={() => app.openTxnSheet({ id: txnId })}
      aria-label={`Open the receipt ${name} was on`}
      title="Ticked by a receipt"
      className="grid h-9 w-9 shrink-0 place-items-center rounded-control text-muted transition-colors duration-(--dur-fast) hover:bg-surface-3 hover:text-text"
    >
      <ReceiptText size={16} />
    </button>
  );
}

/** A pen stroke drawn across a ticked item (no filled checkbox). */
function StrikeLine({ on }: { on: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 100 10" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-1/2 h-2.5 w-full -translate-y-1/2 overflow-visible text-text/60">
      <path
        d="M1 6 C 20 3.5, 40 7.5, 60 5 S 90 4, 99 5.5"
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={on ? 0 : 1}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        className="transition-[stroke-dashoffset] duration-(--dur-base)"
      />
    </svg>
  );
}

/** Till receipt footer: group subtotals on dotted leaders, the estimate, then what the budget has left. */
function Till({ groups, total, paid, budget, currency }: { groups: { label: string; amount: number }[]; total: { total: number; unpriced: number }; paid: number; budget: GroceryData["budget"]; currency: string }) {
  const priced = groups.filter((g) => g.amount > 0);
  if (!total.total && !total.unpriced && !paid) return null;
  const left = budget && budget.budget > 0 ? round2(budget.budget - budget.spent) : null;
  const after = left != null ? round2(left - total.total) : null;
  return (
    <div className="ml-14 mr-4 mt-4 font-mono text-xs">
      <hr className="mb-3 border-t border-dashed border-text/25" />
      {priced.length > 1 ? (
        <div className="mb-2 space-y-1.5 text-muted">
          {priced.map((g) => (
            <Line key={g.label} label={g.label} value={formatMoney(g.amount, currency)} />
          ))}
        </div>
      ) : null}
      <Line strong label="Est. total" value={formatMoney(total.total, currency)} />
      {total.unpriced ? <p className="mt-1 text-faint">+ {total.unpriced} without a price yet</p> : null}
      {paid ? <div className="mt-1.5 text-muted"><Line label="Paid on receipts" value={formatMoney(paid, currency)} /></div> : null}
      {left != null && after != null ? (
        <div className="mt-3 space-y-1.5">
          <Line label={`${budget!.categoryName} left this month`} value={formatMoney(left, currency)} tone={left < 0 ? "text-bad" : undefined} />
          <Line label="Left after this list" value={formatMoney(after, currency)} tone={after < 0 ? "text-bad" : "text-good"} />
        </div>
      ) : budget ? (
        <p className="mt-3 text-faint">No {budget.categoryName} budget this month</p>
      ) : null}
    </div>
  );
}

function Line({ label, value, strong, tone }: { label: ReactNode; value: string; strong?: boolean; tone?: string }) {
  return (
    <div className={cn("flex items-baseline gap-2", strong && "font-medium text-text")}>
      <span className="min-w-0 truncate">{label}</span>
      <span aria-hidden className="mb-1 min-w-4 flex-1 border-b border-dotted border-text/25" />
      <span className={cn("money shrink-0", tone)}>{value}</span>
    </div>
  );
}

function BudgetPicker({ data, categories, onPick }: { data: GroceryData; categories: { id: string; name: string }[]; onPick: (id: string | null) => void }) {
  return (
    <label className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
      Compare with budget
      <select
        value={data.budget?.categoryId ?? ""}
        onChange={(e) => onPick(e.target.value || null)}
        className="h-9 rounded-control border border-border bg-surface-2 px-2 text-xs text-text outline-none transition-colors duration-(--dur-fast) focus:border-accent"
      >
        {!data.budget ? <option value="">Pick a category</option> : null}
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}
