// Model output -> wishlist form preset. Pure, so the snapping rules are unit-tested.
import { monthStart, type ISODate } from "@/lib/dates";
import type { ParsedWish } from "./schemas";

/** Starting values for the wishlist form. Everything is reviewed in the form before anything is saved. */
export type WishPreset = {
  name: string;
  price?: number | null;
  currency?: string;
  source_item?: string;
  category_id?: string;
  priority?: 1 | 2 | 3;
  /** YYYY-MM-01 */
  target_month?: string | null;
  plan_kind?: "spread" | "emi" | null;
  plan_months?: number | null;
  /** one of the form's cooling-off choices */
  wait_days?: 0 | 1 | 7 | 30;
  url?: string | null;
  note?: string | null;
};

const WAITS = [0, 1, 7, 30] as const;

/** The form offers 0/1/7/30 days: pick the nearest, ties going to the longer wait. */
export function snapWait(days: number | null): WishPreset["wait_days"] {
  if (days == null || !(days > 0)) return 0;
  return [...WAITS].reverse().reduce((best, w) => (Math.abs(w - days) < Math.abs(best - days) ? w : best), 30 as (typeof WAITS)[number]);
}

export function toWishPreset(p: ParsedWish, opts: { today: ISODate; base: string; categoryId: (name: string | null) => string }): WishPreset {
  const thisMonth = monthStart(opts.today);
  const month = p.target_month && /^\d{4}-\d{2}-01$/.test(p.target_month) && p.target_month >= thisMonth ? p.target_month : null;
  const months = p.plan_months && p.plan_months >= 1 ? Math.min(360, Math.round(p.plan_months)) : null;
  const plan = p.plan !== "full" && months ? p.plan : null;
  const url = p.url && /^https?:\/\/\S+$/i.test(p.url.trim()) ? p.url.trim() : null;
  return {
    name: p.name.trim().slice(0, 120),
    price: p.price != null && p.price >= 0 ? p.price : null,
    currency: /^[A-Z]{3}$/.test(p.currency) ? p.currency : opts.base,
    category_id: opts.categoryId(p.category) || undefined,
    priority: p.priority === "high" ? 1 : p.priority === "low" ? 3 : 2,
    target_month: month,
    plan_kind: plan,
    plan_months: plan ? months : null,
    wait_days: snapWait(p.wait_days),
    url,
    note: p.note?.trim().slice(0, 1000) || null,
  };
}
