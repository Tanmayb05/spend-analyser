"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, ExternalLink, Pencil, Plus, ReceiptText, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAppData } from "@/components/app-data";
import { PriceLine } from "@/components/charts/price-line";
import { StatStrip } from "@/components/cards/stat-strip";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty";
import { Input } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { categoryColor } from "@/components/charts/colors";
import { showUndoToast } from "@/components/vendor/kokonut/undo-toast";
import { deleteWish, parseWishAction, restoreWish, setWishSkipped, updateWishPrice } from "@/app/(app)/items/wishlist-actions";
import { DescribeInput } from "@/components/ai/describe-input";
import type { WishPreset } from "@/lib/ai/parse-wish";
import { buildSchedule } from "@/lib/installments";
import { formatDay, formatMonth, monthStart } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { envelopeTally, groupWishes, setAside, waitState } from "@/lib/wishlist";
import type { WishlistData, WishRow } from "@/lib/data/wishlist";
import { cn } from "@/lib/utils";
import { WishlistForm } from "./wishlist-form";
import { Envelope, HoldTag, JarIcon, MarkdownSticker, PRIORITY, TicketPreview, WishStamp } from "./wishlist-pieces";

/** form: `queue` holds the quick-add presets still to review after this one. */
type SheetState = { kind: "closed" } | { kind: "form"; item?: WishRow; preset?: WishPreset; queue?: WishPreset[] } | { kind: "detail"; id: string };

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** `startAdding`: opened from the command menu ("Add to wishlist"), so the add form starts open. */
export function WishlistTab({ data, startAdding }: { data: WishlistData; startAdding?: boolean }) {
  const app = useAppData();
  const router = useRouter();
  const [sheet, setSheet] = useState<SheetState>(startAdding ? { kind: "form" } : { kind: "closed" });
  // drop ?new=1 so a reload or a later refresh doesn't open the form again
  useEffect(() => {
    if (startAdding) router.replace("/items?tab=wishlist", { scroll: false });
  }, [startAdding, router]);
  const close = () => setSheet({ kind: "closed" });
  /** After saving (or cancelling) a quick-add preset, the next one opens; the form is keyed so it starts fresh. */
  const formDone = () => setSheet((s) => (s.kind === "form" && s.queue?.length ? { kind: "form", preset: s.queue[0], queue: s.queue.slice(1) } : { kind: "closed" }));
  const { planned, wanted, done } = groupWishes(data.items);
  const bought = done.filter((w) => w.status === "bought");
  const skipped = done.filter((w) => w.status === "skipped");
  const detail = sheet.kind === "detail" ? data.items.find((w) => w.id === sheet.id) : undefined;
  const money = (n: number) => formatMoney(n, app.currency, { whole: n >= 1000 });
  const open = (id: string) => setSheet({ kind: "detail", id });

  const stats = [
    { label: "Planned this month", value: money(data.stats.plannedThisMonth), note: "Counts in this month's budgets" },
    { label: "Put aside a month", value: money(data.stats.setAsidePerMonth), note: planned.length ? `For ${planned.length} planned ${planned.length === 1 ? "item" : "items"}` : "Plan an item to see this" },
    { label: "Wanted", value: money(data.stats.wantedTotal), note: `${data.stats.wantedCount} ${data.stats.wantedCount === 1 ? "item" : "items"}` },
    {
      label: "Not spent",
      value: (
        <span className="inline-flex items-center gap-2">
          {money(data.stats.notSpent)}
          <JarIcon className="text-faint" />
        </span>
      ),
      note: skipped.length ? `${skipped.length} skipped` : "Skip an item to count it here",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Things you want, and when you plan to buy them.</p>
        <Button onClick={() => setSheet({ kind: "form" })}>
          <Plus size={16} /> Add item
        </Button>
      </div>

      {app.aiReady ? <WishQuickAdd onPresets={(list) => setSheet({ kind: "form", preset: list[0], queue: list.slice(1) })} /> : null}

      {data.items.length ? (
        <>
          <StatStrip stats={stats} />

          {planned.length ? (
            <section aria-labelledby="wl-planned">
              <h2 id="wl-planned" className="card-title mb-3 text-lg">Planned</h2>
              <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {planned.map((w) => (
                  <li key={w.id}>
                    <PlannedTag w={w} onOpen={open} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {wanted.length ? (
            <section aria-labelledby="wl-wanted" className="rounded-card border border-border bg-surface p-card">
              <h2 id="wl-wanted" className="card-title text-lg">Wanted</h2>
              <p className="mt-1 text-sm text-muted">No date yet. Most wanted first</p>
              <ul className="mt-3 divide-y divide-border">
                {wanted.map((w) => (
                  <li key={w.id}>
                    <WishRowButton w={w} onOpen={open} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {bought.length ? <DoneList title="Bought" items={bought} onOpen={open} /> : null}
          {skipped.length ? <DoneList title="Skipped" items={skipped} onOpen={open} /> : null}
        </>
      ) : (
        <EmptyState
          title="Nothing on your wishlist"
          body="Add things you want to buy. Give one a month and it shows how much to put aside, and counts in that month's budget."
          action={
            <Button onClick={() => setSheet({ kind: "form" })}>
              <Plus size={16} /> Add item
            </Button>
          }
        />
      )}

      <Sheet
        open={sheet.kind === "form"}
        onClose={close}
        title={sheet.kind === "form" && sheet.item ? `Edit ${sheet.item.name}` : sheet.kind === "form" && sheet.queue?.length ? `Add to wishlist (${sheet.queue.length} more after this)` : "Add to wishlist"}
        bare
      >
        {sheet.kind === "form" ? <WishlistForm key={sheet.preset ? JSON.stringify(sheet.preset) + (sheet.queue?.length ?? 0) : "form"} item={sheet.item} preset={sheet.preset} onDone={formDone} /> : null}
      </Sheet>
      <Sheet open={!!detail} onClose={close} title={detail?.name ?? ""} bare>
        {detail ? <WishDetail w={detail} data={data} onEdit={() => setSheet({ kind: "form", item: detail })} onClose={close} /> : null}
      </Sheet>
    </div>
  );
}

function PlannedTag({ w, onOpen }: { w: WishRow; onOpen: (id: string) => void }) {
  const app = useAppData();
  const aside = w.price && w.target_month && w.plan_kind !== "emi" ? setAside(w.price, w.target_month, app.today) : null;
  const per = w.price && w.plan_kind && w.plan_months ? buildSchedule({ total: w.price, months: w.plan_months, startMonth: w.target_month!, dayOfMonth: 1 })[0]?.amount : null;
  const late = w.target_month! < monthStart(app.today);
  return (
    <button type="button" data-nav-item onClick={() => onOpen(w.id)} className="block h-full w-full text-left transition-opacity duration-(--dur-fast) hover:opacity-85">
      <HoldTag>
        <p className="truncate font-medium">{w.name}</p>
        <p className="num-lg mt-2 text-2xl font-medium">{w.price != null ? formatMoney(w.price, w.currency) : <span className="text-faint">No price</span>}</p>
        <div className="mt-3 flex items-end justify-between gap-3 border-t border-dashed border-border pt-3">
          <div className="min-w-0">
            <p className={cn("text-sm", late ? "text-warn" : "text-text")}>{late ? `Was held for ${formatMonth(w.target_month!)}` : `Hold for ${formatMonth(w.target_month!)}`}</p>
            <p className="mt-1 text-xs text-muted">
              {per != null && w.plan_kind === "emi"
                ? `EMI · ${formatMoney(per, w.currency)}/mo × ${w.plan_months}`
                : aside?.perMonth != null
                  ? `Put aside ${formatMoney(aside.perMonth, w.currency)}/mo${w.plan_kind === "spread" ? ` · counts over ${w.plan_months} months` : ""}`
                  : w.price
                    ? "Target month has passed"
                    : "Add a price to plan for it"}
            </p>
          </div>
          <WishStamp state={waitState(w, app.today)} waitUntil={w.wait_until} className="mb-1 shrink-0" />
        </div>
      </HoldTag>
    </button>
  );
}

function WishRowButton({ w, onOpen }: { w: WishRow; onOpen: (id: string) => void }) {
  const app = useAppData();
  const cat = w.category_id ? app.maps.category.get(w.category_id) : undefined;
  const state = waitState(w, app.today);
  return (
    <button type="button" data-nav-item onClick={() => onOpen(w.id)} className="flex w-full items-center gap-3 rounded-control px-2 py-3 text-left transition-colors duration-(--dur-fast) hover:bg-surface-2">
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium">{w.name}</span>
          {state !== "none" ? <WishStamp state={state} waitUntil={w.wait_until} className="origin-left scale-90" /> : null}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
          {cat ? <span aria-hidden className="size-2 rounded-sm" style={{ background: categoryColor(cat) }} /> : null}
          {[cat?.name, `${PRIORITY[w.priority]} priority`].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className="money shrink-0 text-sm">{w.price != null ? formatMoney(w.price, w.currency) : <span className="text-faint">–</span>}</span>
      <ChevronRight size={16} className="shrink-0 text-faint" aria-hidden />
    </button>
  );
}

function DoneList({ title, items, onOpen }: { title: string; items: WishRow[]; onOpen: (id: string) => void }) {
  return (
    <details className="group rounded-card border border-border bg-surface px-card py-compact">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium">
        <ChevronRight size={16} aria-hidden className="text-muted transition-transform duration-(--dur-fast) group-open:rotate-90" />
        {title} <span className="text-muted">({items.length})</span>
      </summary>
      <ul className="mt-2 divide-y divide-border">
        {items.map((w) => (
          <li key={w.id}>
            <button type="button" onClick={() => onOpen(w.id)} className="flex w-full items-center gap-3 rounded-control px-2 py-2.5 text-left text-sm transition-colors duration-(--dur-fast) hover:bg-surface-2">
              <span className="min-w-0 flex-1 truncate text-muted">{w.name}</span>
              {w.decided_at ? <span className="shrink-0 text-xs text-faint">{formatDay((w.paid?.date ?? w.decided_at).slice(0, 10))}</span> : null}
              {w.paid ? (
                <span className="shrink-0 text-right">
                  <span className="money block text-text">{formatMoney(w.paid.amount, w.paid.currency)}</span>
                  {w.price != null ? <span className="money block text-xs text-faint">planned {formatMoney(w.price, w.currency)}</span> : null}
                </span>
              ) : (
                <span className="money shrink-0 text-muted">{w.price != null ? formatMoney(w.price, w.currency) : "–"}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function WishDetail({ w, data, onEdit, onClose }: { w: WishRow; data: WishlistData; onEdit: () => void; onClose: () => void }) {
  const app = useAppData();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [newPrice, setNewPrice] = useState("");
  const log = data.prices[w.id] ?? [];
  const sameCur = log.filter((p) => p.currency === w.currency);
  const prev = sameCur.length > 1 ? sameCur.at(-2)!.price : null;
  const cat = w.category_id ? app.maps.category.get(w.category_id) : undefined;
  const state = waitState(w, app.today);
  const planned = w.status === "wanted" && w.target_month;
  const schedule = w.price && w.plan_kind && w.plan_months ? buildSchedule({ total: w.price, months: w.plan_months, startMonth: w.target_month ?? monthStart(app.today), dayOfMonth: 1 }) : [];
  const aside = planned && w.price && w.plan_kind !== "emi" ? setAside(w.price, w.target_month!, app.today) : null;

  const run = (fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error);
      if (r.message) toast.success(r.message);
      after?.();
      router.refresh();
    });

  const submitPrice = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(newPrice);
    if (!newPrice.trim() || !(n >= 0)) return void toast.error("Enter a price");
    run(() => updateWishPrice(w.id, n), () => setNewPrice(""));
  };

  /** Opens the add-transaction sheet filled in from the item; saving it marks the item bought. */
  const markBought = () => {
    onClose();
    app.openTxnSheet({
      preset: {
        type: "expense",
        amount: w.price != null ? String(w.price) : "",
        currency: w.currency,
        category_id: w.category_id ?? "",
        subcategory_id: w.subcategory_id ?? "",
        description: w.name,
        external_url: w.url ?? "",
        wish_id: w.id,
        ...(w.plan_kind && w.plan_months
          ? { spread: "1", plan_kind: w.plan_kind, plan_months: String(w.plan_months), plan_start: (w.target_month && w.target_month > app.today ? w.target_month : app.today).slice(0, 7) }
          : {}),
      },
    });
  };

  const remove = () =>
    start(async () => {
      const r = await deleteWish(w.id);
      if (!r.ok) return void toast.error(r.error);
      onClose();
      router.refresh();
      showUndoToast(`Deleted ${w.name}`, async () => {
        const back = await restoreWish(r.data);
        if (back.ok) router.refresh();
        else toast.error(back.error);
      });
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-card py-card">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="num-lg text-3xl font-medium">{w.price != null ? formatMoney(w.price, w.currency) : <span className="text-faint">No price</span>}</p>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
              {cat ? <span aria-hidden className="size-2.5 rounded-sm" style={{ background: categoryColor(cat) }} /> : null}
              {[cat?.name ?? "No category", `${PRIORITY[w.priority]} priority`].join(" · ")}
            </p>
          </div>
          <WishStamp state={state} waitUntil={w.wait_until} className="mt-1 shrink-0" />
        </div>
        {prev != null && w.price != null ? <MarkdownSticker before={prev} now={w.price} currency={w.currency} /> : null}

        {w.status === "wanted" ? (
          <form onSubmit={submitPrice} className="flex items-end gap-2">
            <label className="flex flex-1 flex-col gap-2">
              <span className="text-sm font-medium text-text">Price changed?</span>
              <Input type="number" inputMode="decimal" step="0.01" min={0} placeholder={`New price in ${w.currency}`} value={newPrice} onChange={(e) => setNewPrice(e.target.value)} />
            </label>
            <Button type="submit" variant="outline" size="lg" disabled={pending}>Update</Button>
          </form>
        ) : null}

        {sameCur.length > 1 ? (
          <div>
            <p className="mb-2 text-sm font-medium">Price history</p>
            <PriceLine points={sameCur.map((p) => ({ date: p.noted_at, price: p.price }))} currency={w.currency} />
          </div>
        ) : null}

        {planned ? (
          <div className="space-y-3">
            <p className="text-sm font-medium">Hold for {formatMonth(w.target_month!)}</p>
            {aside && w.price ? (
              <Envelope
                perMonth={aside.perMonth}
                currency={w.currency}
                monthsLeft={aside.monthsLeft}
                overdue={"overdue" in aside}
                tally={envelopeTally(w.added_on, w.target_month!, app.today)}
              />
            ) : null}
            {schedule.length && w.plan_kind ? (
              <TicketPreview
                kind={w.plan_kind}
                months={schedule.length}
                perMonth={schedule[0].amount}
                currency={w.currency}
                range={`${formatMonth(monthStart(schedule[0].due))} – ${formatMonth(monthStart(schedule.at(-1)!.due))}`}
              />
            ) : null}
            {!w.price ? <p className="text-sm text-muted">Add a price to see what to put aside</p> : null}
          </div>
        ) : null}

        {w.status === "bought" ? <PlannedVsActual w={w} onOpenTxn={w.transaction_id ? () => { onClose(); app.openTxnSheet({ id: w.transaction_id! }); } : undefined} /> : null}

        {w.url ? (
          <a href={w.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-2 text-sm text-accent hover:underline">
            <ExternalLink size={16} aria-hidden className="shrink-0" />
            <span className="truncate">{host(w.url)}</span>
          </a>
        ) : null}
        {w.note ? <p className="whitespace-pre-wrap text-sm text-muted">{w.note}</p> : null}
        <p className="text-xs text-faint">
          Added {formatDay(w.created_at.slice(0, 10))}
          {w.decided_at ? ` · ${w.status === "bought" ? "bought" : "skipped"} ${formatDay(w.decided_at.slice(0, 10))}` : ""}
        </p>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-surface px-card py-3 pb-safe">
        <Button variant="ghost" aria-label="Delete item" disabled={pending} className="-ml-3 text-bad hover:bg-bad/15 max-sm:w-11 max-sm:px-0" onClick={remove}>
          <Trash2 size={16} />
          <span className="max-sm:sr-only">Delete</span>
        </Button>
        <div className="flex items-center gap-2">
          {w.status === "wanted" ? (
            <Button variant="ghost" disabled={pending} onClick={() => run(() => setWishSkipped(w.id, true), onClose)}>Skip it</Button>
          ) : (
            <Button variant="ghost" disabled={pending} onClick={() => run(() => setWishSkipped(w.id, false))}>
              <RotateCcw size={16} /> Put back
            </Button>
          )}
          <Button variant="outline" aria-label="Edit item" className="max-sm:w-11 max-sm:px-0" onClick={onEdit}>
            <Pencil size={16} />
            <span className="max-sm:sr-only">Edit</span>
          </Button>
          {w.status === "wanted" ? (
            <Button disabled={pending} onClick={markBought}>
              <Check size={16} /> Mark bought
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Bought: what was planned against what the linked purchase cost. */
function PlannedVsActual({ w, onOpenTxn }: { w: WishRow; onOpenTxn?: () => void }) {
  if (!w.paid) return <p className="text-sm text-muted">Bought. The purchase isn&apos;t linked any more</p>;
  const same = w.price != null && w.paid.currency === w.currency;
  const diff = same ? w.paid.amount - w.price! : 0;
  return (
    <div className="rounded-inset border border-border bg-surface-2 p-compact">
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-muted">Planned</dt>
          <dd className="money mt-1 text-left">{w.price != null ? formatMoney(w.price, w.currency) : "–"}</dd>
        </div>
        <div>
          <dt className="text-muted">Paid {formatDay(w.paid.date)}</dt>
          <dd className="money mt-1 text-left font-medium">{formatMoney(w.paid.amount, w.paid.currency)}</dd>
        </div>
      </dl>
      {same ? (
        <p className={cn("mt-3 text-sm", diff < 0 ? "text-good" : diff > 0 ? "text-bad" : "text-muted")}>
          {diff === 0 ? "As planned" : `${formatMoney(Math.abs(diff), w.currency)} ${diff < 0 ? "under" : "over"} plan`}
        </p>
      ) : null}
      {onOpenTxn ? (
        <button type="button" onClick={onOpenTxn} className="mt-3 inline-flex items-center gap-2 text-sm text-accent hover:underline">
          <ReceiptText size={16} aria-hidden /> Open the transaction
        </button>
      ) : null}
    </div>
  );
}

/** Type or say what you want; each item the AI finds opens in the form for review. Nothing is saved until you press Add. */
function WishQuickAdd({ onPresets }: { onPresets: (p: WishPreset[]) => void }) {
  const [text, setText] = useState("");
  const [reading, start] = useTransition();
  const run = (t: string) =>
    start(async () => {
      const res = await parseWishAction(t);
      if (!res.ok) return void toast.error(res.error);
      if (res.note) toast.message(res.note);
      setText("");
      onPresets(res.presets);
    });
  return (
    <DescribeInput
      text={text}
      onText={setText}
      onRun={run}
      running={reading}
      autoFocus={false}
      label="Describe something you want"
      placeholder="e.g. headphones around 300, buy in March, wait a week"
      hint={(mic) => (
        <>
          Type{mic ? " or say" : ""} what you want, with a price, a month or a wait if you have one. Each item opens in the form so you can check it first.
        </>
      )}
    />
  );
}
