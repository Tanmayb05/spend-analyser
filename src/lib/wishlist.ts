// Wishlist planning math. Pure, so the list, the budget bars and notifications all agree.
// "Planned" = a wanted item with a target month. Set-aside is computed only; no money is tracked.
import { addMonths, monthStart, type ISODate } from "./dates";
import { buildSchedule } from "./installments";
import { round2 } from "./utils";

export type WishStatus = "wanted" | "bought" | "skipped";
export type PlanKind = "spread" | "emi";

export type Wish = {
  id: string;
  name: string;
  price: number | null;
  currency: string;
  category_id: string | null;
  priority: number; // 1 high .. 3 low
  target_month: ISODate | null;
  plan_kind: PlanKind | null;
  plan_months: number | null;
  wait_until: ISODate | null;
  status: WishStatus;
  sort_order: number;
  created_at: string; // timestamptz or ISO date
};

/** Converts an amount in `currency` to the base currency. Defaults to 1:1. */
export type ToBase = (amount: number, currency: string) => number;
const same: ToBase = (amount) => amount;

/** Whole months from month a to month b (b - a). */
export function monthDiff(a: ISODate, b: ISODate): number {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am);
}

export type SetAside = { monthsLeft: number; perMonth: number } | { monthsLeft: 0; perMonth: null; overdue: true };

/**
 * How much to put aside each month to have `price` by `targetMonth`, counting this month.
 * Target this month = the full price now. A past target is overdue (no per-month figure).
 */
export function setAside(price: number, targetMonth: ISODate, today: ISODate): SetAside {
  const monthsLeft = monthDiff(monthStart(today), monthStart(targetMonth)) + 1;
  if (monthsLeft < 1) return { monthsLeft: 0, perMonth: null, overdue: true };
  return { monthsLeft, perMonth: round2(price / monthsLeft) };
}

/** Envelope tally marks: one per month passed out of the months from adding the item to its target. */
export function envelopeTally(createdAt: string, targetMonth: ISODate, today: ISODate): { total: number; passed: number } {
  const start = monthStart(createdAt.slice(0, 10));
  const total = Math.max(1, monthDiff(start, monthStart(targetMonth)) + 1);
  const passed = Math.min(total, Math.max(0, monthDiff(start, monthStart(today))));
  return { total, passed };
}

export type WaitState = "none" | "waiting" | "ready" | "bought" | "skipped";

/** Rubber-stamp state: decided items show their decision; otherwise the cooling-off wait, if any. */
export function waitState(w: Pick<Wish, "status" | "wait_until">, today: ISODate): WaitState {
  if (w.status !== "wanted") return w.status;
  if (!w.wait_until) return "none";
  return today < w.wait_until ? "waiting" : "ready";
}

/**
 * What one planned item adds to `month`: the full price in its target month, or for a spread/EMI plan
 * its monthly share in each month of the plan (same split as the real schedule).
 */
export function plannedShare(w: Wish, month: ISODate): number {
  if (w.status !== "wanted" || !w.target_month || !(w.price && w.price > 0)) return 0;
  const m = monthStart(month);
  if (!w.plan_kind || !w.plan_months) return monthStart(w.target_month) === m ? w.price : 0;
  const row = buildSchedule({ total: w.price, months: w.plan_months, startMonth: monthStart(w.target_month), dayOfMonth: 1 })
    .find((r) => r.due.slice(0, 7) === m.slice(0, 7));
  return row?.amount ?? 0;
}

/** Planned (pencilled-in) amount per category for a month, in base currency. Uncategorised items are left out. */
export function plannedByCategory(items: Wish[], month: ISODate, toBase: ToBase = same): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of items) {
    if (!w.category_id) continue;
    const share = plannedShare(w, month);
    if (share > 0) out.set(w.category_id, round2((out.get(w.category_id) ?? 0) + toBase(share, w.currency)));
  }
  return out;
}

/** "Not spent": the total of skipped items' prices, in base currency. */
export function skippedTotal(items: Wish[], toBase: ToBase = same): number {
  return round2(items.reduce((s, w) => (w.status === "skipped" && w.price ? s + toBase(w.price, w.currency) : s), 0));
}

/** Months a planned item touches (target month, or every month of its plan). */
export function plannedMonths(w: Wish): ISODate[] {
  if (!w.target_month) return [];
  const n = w.plan_kind && w.plan_months ? w.plan_months : 1;
  return Array.from({ length: n }, (_, i) => addMonths(monthStart(w.target_month!), i));
}

export type WishGroups<T extends Wish = Wish> = { planned: T[]; wanted: T[]; done: T[] };

/** Planned (by target month, then priority), wanted without a date (by priority, then order), then decided. */
export function groupWishes<T extends Wish>(items: T[]): WishGroups<T> {
  const byPriority = (a: T, b: T) => a.priority - b.priority || a.sort_order - b.sort_order || a.name.localeCompare(b.name);
  const planned = items.filter((w) => w.status === "wanted" && w.target_month);
  const wanted = items.filter((w) => w.status === "wanted" && !w.target_month);
  const done = items.filter((w) => w.status !== "wanted");
  planned.sort((a, b) => a.target_month!.localeCompare(b.target_month!) || byPriority(a, b));
  wanted.sort(byPriority);
  done.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return { planned, wanted, done };
}
