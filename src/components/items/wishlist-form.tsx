"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { useAppData } from "@/components/app-data";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { saveWish } from "@/app/(app)/items/wishlist-actions";
import { buildSchedule } from "@/lib/installments";
import { formatMonth, monthStart, parseISO, toISO } from "@/lib/dates";
import { allCurrencies } from "@/lib/money";
import type { WishRow } from "@/lib/data/wishlist";
import type { WishPreset } from "@/lib/ai/parse-wish";
import { TicketPreview, shortDay } from "./wishlist-pieces";

const CURRENCIES = allCurrencies();

/** Starting values for a new item (from Items history: "buy again"). */
export type { WishPreset };

type Pay = "full" | "spread" | "emi";
type Wait = "keep" | "0" | "1" | "7" | "30";

/** Add or edit a wishlist item. Planning (month, how to pay, cooling-off) is optional. */
export function WishlistForm({ item, preset, onDone }: { item?: WishRow; preset?: WishPreset; onDone: () => void }) {
  const app = useAppData();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [v, setV] = useState({
    name: item?.name ?? preset?.name ?? "",
    price: item?.price != null ? String(item.price) : preset?.price != null ? String(preset.price) : "",
    currency: item?.currency ?? preset?.currency ?? app.currency,
    category_id: item?.category_id ?? preset?.category_id ?? "",
    url: item?.url ?? preset?.url ?? "",
    note: item?.note ?? preset?.note ?? "",
    priority: String(item?.priority ?? preset?.priority ?? 2) as "1" | "2" | "3",
    target_month: (item?.target_month ?? preset?.target_month)?.slice(0, 7) ?? "",
    pay: (item?.plan_kind ?? preset?.plan_kind ?? "full") as Pay,
    plan_months: String(item?.plan_months ?? preset?.plan_months ?? 6),
    wait: (item?.wait_until ? "keep" : String(preset?.wait_days ?? 0)) as Wait,
  });
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((s) => ({ ...s, [k]: val }));

  const price = Number(v.price) || 0;
  const months = Math.max(0, Math.floor(Number(v.plan_months) || 0));
  const start = v.target_month ? `${v.target_month}-01` : monthStart(app.today);
  const schedule = v.pay !== "full" && price > 0 && months > 0 ? buildSchedule({ total: price, months, startMonth: start, dayOfMonth: 1 }) : [];

  const waitUntil = (): string | null => {
    if (v.wait === "keep") return item?.wait_until ?? null;
    if (v.wait === "0") return null;
    const d = parseISO(app.today);
    d.setDate(d.getDate() + Number(v.wait));
    return toISO(d);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    const res = await saveWish({
      id: item?.id,
      name: v.name,
      price: v.price.trim() ? Number(v.price) : null,
      currency: v.currency,
      category_id: v.category_id || null,
      url: v.url.trim() || null,
      note: v.note.trim() || null,
      priority: Number(v.priority),
      target_month: v.target_month ? `${v.target_month}-01` : null,
      plan_kind: v.pay === "full" ? null : v.pay,
      plan_months: v.pay === "full" ? null : months || null,
      wait_until: waitUntil(),
      ...(item ? {} : { source_item: preset?.source_item ?? null }),
    });
    setPending(false);
    if (!res.ok) return void toast.error(res.error);
    if (res.message) toast.success(res.message);
    router.refresh();
    onDone();
  };

  const waitOptions: { value: Wait; label: string }[] = [
    ...(item?.wait_until ? [{ value: "keep" as const, label: `Until ${shortDay(item.wait_until)}` }] : []),
    { value: "0", label: "None" },
    { value: "1", label: "1 day" },
    { value: "7", label: "7 days" },
    { value: "30", label: "30 days" },
  ];

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-card py-card">
        <Field label="What is it" htmlFor="wn">
          <Input id="wn" value={v.name} maxLength={120} autoFocus={!item} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Noise-cancelling headphones" />
        </Field>
        <Field label="Price (optional)" htmlFor="wp">
          <div className="flex gap-2">
            <Select aria-label="Currency" value={v.currency} onChange={(e) => set("currency", e.target.value)} className="w-28">
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
            <Input id="wp" type="number" inputMode="decimal" step="0.01" min={0} placeholder="0.00" value={v.price} onChange={(e) => set("price", e.target.value)} />
          </div>
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Category" htmlFor="wc" hint="Planned items count in this budget">
            <Select id="wc" value={v.category_id} onChange={(e) => set("category_id", e.target.value)}>
              <option value="">None</option>
              {app.categories.filter((c) => c.kind === "expense").map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-text">Priority</span>
            <Segmented
              ariaLabel="Priority"
              className="w-full [&>button]:flex-1"
              value={v.priority}
              onChange={(p) => set("priority", p)}
              options={[
                { value: "1", label: "High" },
                { value: "2", label: "Normal" },
                { value: "3", label: "Low" },
              ]}
            />
          </div>
        </div>

        <div className="space-y-4 border-t border-border pt-5">
          <Field label="Buy in (optional)" htmlFor="wm" hint={v.target_month ? "Shows as a hold tag and counts in that month's budget" : "Leave empty to keep it on the list without a date"}>
            <div className="flex gap-2">
              <Input id="wm" type="month" min={app.today.slice(0, 7)} value={v.target_month} onChange={(e) => set("target_month", e.target.value)} />
              {v.target_month ? (
                <Button variant="ghost" size="icon" aria-label="Clear month" onClick={() => set("target_month", "")}>
                  <X size={16} />
                </Button>
              ) : null}
            </div>
          </Field>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-text">How to pay</span>
            <Segmented
              ariaLabel="How to pay"
              className="w-full [&>button]:flex-1"
              value={v.pay}
              onChange={(p) => set("pay", p)}
              options={[
                { value: "full", label: "In full" },
                { value: "spread", label: "Paid upfront" },
                { value: "emi", label: "EMI" },
              ]}
            />
            {v.pay !== "full" ? (
              <>
                <Field label="Months" htmlFor="wpm" className="mt-2 max-w-40">
                  <Input id="wpm" type="number" inputMode="numeric" min={1} max={360} value={v.plan_months} onChange={(e) => set("plan_months", e.target.value)} />
                </Field>
                {schedule.length ? (
                  <TicketPreview
                    kind={v.pay}
                    months={schedule.length}
                    perMonth={schedule[0].amount}
                    currency={v.currency}
                    range={`${formatMonth(monthStart(schedule[0].due))} – ${formatMonth(monthStart(schedule.at(-1)!.due))}`}
                  />
                ) : (
                  <p className="text-xs text-faint">Enter a price and months to see the plan</p>
                )}
                <p className="text-xs text-faint">
                  {v.pay === "spread" ? "Paid upfront: you pay it all at once, but it counts a bit each month" : "EMI: each instalment counts in the month it's due"}
                  {v.target_month ? "" : `. Starts ${formatMonth(monthStart(app.today))} until you pick a month`}
                </p>
              </>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-text">Cooling-off</span>
            <Segmented ariaLabel="Cooling-off wait" compact className="w-full [&>button]:flex-1" value={v.wait} onChange={(w) => set("wait", w)} options={waitOptions} />
            <p className="text-xs text-faint">Wait before buying. The tag shows a stamp until the wait is over</p>
          </div>
        </div>

        <div className="space-y-5 border-t border-border pt-5">
          <Field label="Link (optional)" htmlFor="wu" hint="Kept as a plain link; the page is never fetched">
            <Input id="wu" type="url" inputMode="url" value={v.url} maxLength={2000} onChange={(e) => set("url", e.target.value)} placeholder="https://" />
          </Field>
          <Field label="Note (optional)" htmlFor="wno">
            <Textarea id="wno" value={v.note} maxLength={1000} onChange={(e) => set("note", e.target.value)} className="min-h-16" />
          </Field>
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-surface px-card py-3 pb-safe">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={pending} className="min-w-28">{item ? "Save" : "Add to wishlist"}</Button>
      </div>
    </form>
  );
}
