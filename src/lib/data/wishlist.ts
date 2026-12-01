import "server-only";
import { requireUser } from "@/lib/supabase/server";
import { getRate } from "@/lib/fx";
import { plannedByCategory, plannedShare, setAside, skippedTotal, type ToBase, type Wish } from "@/lib/wishlist";
import { round2 } from "@/lib/utils";
import { dayIn } from "@/lib/dates";
import type { ReferenceData } from "./types";

export type WishRow = Wish & {
  note: string | null;
  url: string | null;
  subcategory_id: string | null;
  decided_at: string | null;
  transaction_id: string | null;
  source_item: string | null;
  /** the purchase that bought it (Mark bought), for planned vs actual */
  paid: { amount: number; currency: string; date: string } | null;
  /** created_at / decided_at as calendar days in the profile time zone */
  added_on: string;
  decided_on: string | null;
};

export type WishPrice = { price: number; currency: string; noted_at: string };

export type WishlistData = {
  items: WishRow[];
  /** item id -> logged prices, oldest first */
  prices: Record<string, WishPrice[]>;
  /** currency -> rate into the base currency today; a missing currency had no rate */
  rates: Record<string, number>;
  stats: {
    plannedThisMonth: number;
    /** monthly set-aside summed over planned items paid in full or upfront */
    setAsidePerMonth: number;
    wantedCount: number;
    wantedTotal: number;
    notSpent: number;
  };
};

/** One rate per foreign currency into the base currency today. A currency with no rate is left out, so totals skip it. */
async function ratesToBase(currencies: string[], base: string, today: string): Promise<Record<string, number>> {
  const rates: Record<string, number> = { [base]: 1 };
  await Promise.all(
    [...new Set(currencies)]
      .filter((c) => c !== base)
      .map(async (c) => {
        try {
          rates[c] = await getRate(today, c, base);
        } catch {
          // no rate: totals skip this currency
        }
      }),
  );
  return rates;
}

/**
 * Pencilled-in wishlist amounts per category for a month (base currency), for the budget bars.
 * Only the current month and later: a past month's budget is history, not a plan.
 */
export async function plannedForMonth(ref: ReferenceData, month: string): Promise<Map<string, number>> {
  if (month.slice(0, 7) < ref.today.slice(0, 7)) return new Map();
  const { supabase } = await requireUser();
  const { data } = await supabase
    .from("wishlist_items")
    .select("id, name, price, currency, category_id, priority, target_month, plan_kind, plan_months, wait_until, status, sort_order, created_at")
    .eq("status", "wanted")
    .not("target_month", "is", null)
    .not("category_id", "is", null);
  const items: Wish[] = (data ?? []).map((r) => ({ ...r, price: r.price == null ? null : Number(r.price) }));
  if (!items.length) return new Map();
  const rates = await ratesToBase(items.map((i) => i.currency), ref.profile.base_currency, ref.today);
  return plannedByCategory(items, month, (amount, currency) => (rates[currency] ? amount * rates[currency] : 0));
}

/** Wanted (undecided) items, for the tab label. */
export async function wishlistOpenCount(): Promise<number> {
  const { supabase } = await requireUser();
  const { count } = await supabase.from("wishlist_items").select("id", { count: "exact", head: true }).eq("status", "wanted");
  return count ?? 0;
}

export async function loadWishlist(ref: ReferenceData): Promise<WishlistData> {
  const { supabase } = await requireUser();
  const base = ref.profile.base_currency;
  const [itemsRes, pricesRes] = await Promise.all([
    supabase
      .from("wishlist_items")
      .select("id, name, note, url, category_id, subcategory_id, price, currency, priority, target_month, plan_kind, plan_months, wait_until, status, decided_at, transaction_id, source_item, sort_order, created_at, txn:transactions!wishlist_items_transaction_id_user_id_fkey(amount, currency, date)")
      .order("sort_order")
      .order("created_at"),
    supabase.from("wishlist_prices").select("item_id, price, currency, noted_at").order("noted_at").order("id"),
  ]);
  const items: WishRow[] = (itemsRes.data ?? []).map(({ txn, ...r }) => ({
    ...r,
    price: r.price == null ? null : Number(r.price),
    paid: txn ? { amount: Number(txn.amount), currency: txn.currency, date: txn.date } : null,
    added_on: dayIn(r.created_at, ref.profile.timezone),
    decided_on: r.decided_at ? dayIn(r.decided_at, ref.profile.timezone) : null,
  }));
  const prices: Record<string, WishPrice[]> = {};
  for (const p of pricesRes.data ?? []) (prices[p.item_id] ??= []).push({ price: Number(p.price), currency: p.currency, noted_at: p.noted_at });

  const rates = await ratesToBase(items.map((i) => i.currency), base, ref.today);
  const toBase: ToBase = (amount, currency) => (rates[currency] ? amount * rates[currency] : 0);

  const wanted = items.filter((i) => i.status === "wanted");
  let plannedThisMonth = 0;
  let setAsidePerMonth = 0;
  for (const w of wanted) {
    plannedThisMonth += toBase(plannedShare(w, ref.today), w.currency);
    if (w.target_month && w.price && w.plan_kind !== "emi") {
      const s = setAside(w.price, w.target_month, ref.today);
      if (s.perMonth != null) setAsidePerMonth += toBase(s.perMonth, w.currency);
    }
  }

  return {
    items,
    prices,
    rates,
    stats: {
      plannedThisMonth: round2(plannedThisMonth),
      setAsidePerMonth: round2(setAsidePerMonth),
      wantedCount: wanted.length,
      wantedTotal: round2(wanted.reduce((s, w) => s + (w.price ? toBase(w.price, w.currency) : 0), 0)),
      notSpent: skippedTotal(items, toBase),
    },
  };
}
