import "server-only";
import { requireUser } from "@/lib/supabase/server";
import { getLedger } from "./ledger";
import { resolveBudget } from "@/lib/analytics/budgets";
import { addMonths, monthEnd, monthStart } from "@/lib/dates";
import { matchKey, recurringItems, type HistoryRow, type ListItem, type Staple, type Suggestion } from "@/lib/grocery";
import { round2 } from "@/lib/utils";
import type { ReferenceData } from "./types";

export type GroceryRow = ListItem & {
  note: string | null;
  source: "manual" | "suggested" | "ai";
  receipt_item_id: string | null;
  /** what the matched receipt line cost (ticked by a receipt), in base currency */
  paid: number | null;
  /** transaction that receipt line belongs to, for the receipt link */
  txn_id: string | null;
};

export type GroceryBudget = {
  categoryId: string;
  categoryName: string;
  budget: number; // 0 = no budget set
  spent: number; // this month, smoothed ledger
};

export type GroceryData = {
  items: GroceryRow[];
  suggestions: Suggestion[];
  /** match key -> receipt item category, for the Aisle grouping */
  aisles: Record<string, string>;
  /** merchant id -> name, for store headers */
  merchants: Record<string, string>;
  budget: GroceryBudget | null;
  /** category the budget line compares with was picked, not guessed */
  categoryChosen: boolean;
};

/** Unticked rows on the list, for the tab label. */
export async function groceryOpenCount(): Promise<number> {
  const { supabase } = await requireUser();
  const { count } = await supabase.from("grocery_items").select("id", { count: "exact", head: true }).is("checked_at", null);
  return count ?? 0;
}

/** History kept for due-date math outside the Grocery tab: enough for the 3-of-4 rule and recent gaps. */
const NOTICE_HISTORY_MONTHS = 9;

/** Regular items due or overdue and not on the list yet (for the daily notice). Reads only recent receipts. */
export async function dueGroceryItems(ref: ReferenceData): Promise<Suggestion[]> {
  const { supabase } = await requireUser();
  const since = addMonths(monthStart(ref.today), -NOTICE_HISTORY_MONTHS);
  const [hist, staples, list] = await Promise.all([
    supabase
      .from("receipt_items")
      .select("normalized_name, raw_name, quantity, unit_price, total_price, merchant_id, item_category, purchased_at")
      .gte("purchased_at", since)
      .limit(5000),
    supabase.from("grocery_staples").select("match_name, mode, snoozed_until"),
    supabase.from("grocery_items").select("name, match_name"),
  ]);
  const history: HistoryRow[] = (hist.data ?? [])
    .filter((r) => r.purchased_at)
    .map((r) => ({
      name: r.normalized_name || r.raw_name,
      purchased_at: r.purchased_at!,
      quantity: r.quantity == null ? null : Number(r.quantity),
      unit_price: r.unit_price == null ? null : Number(r.unit_price),
      total_price: r.total_price == null ? null : Number(r.total_price),
      merchant_id: r.merchant_id,
      item_category: r.item_category,
    }));
  return recurringItems(history, ref.today, { staples: (staples.data ?? []) as Staple[], onList: (list.data ?? []).map((r) => r.match_name || r.name) }).filter(
    (s) => s.state !== "soon",
  );
}

/** Everything the Grocery tab shows. `history` is receipt_items already loaded by the page. */
export async function loadGrocery(ref: ReferenceData, history: HistoryRow[]): Promise<GroceryData> {
  const { supabase } = await requireUser();
  const [items, staples] = await Promise.all([
    supabase
      .from("grocery_items")
      .select("id, name, match_name, quantity, unit, note, merchant_id, est_price, checked_at, receipt_item_id, source, sort_order, receipt_item:receipt_items(total_price, transaction_id)")
      .order("sort_order")
      .order("created_at"),
    supabase.from("grocery_staples").select("match_name, mode, snoozed_until"),
  ]);
  const rows: GroceryRow[] = (items.data ?? []).map(({ receipt_item, ...r }) => ({
    ...r,
    quantity: r.quantity == null ? null : Number(r.quantity),
    est_price: r.est_price == null ? null : Number(r.est_price),
    paid: receipt_item?.total_price == null ? null : Number(receipt_item.total_price),
    txn_id: receipt_item?.transaction_id ?? null,
  }));

  const onList = rows.map((r) => r.match_name || r.name);
  const suggestions = recurringItems(history, ref.today, { staples: (staples.data ?? []) as Staple[], onList });

  const aisles: Record<string, string> = {};
  for (const h of history) {
    const k = matchKey(h.name);
    if (h.item_category && !aisles[k]) aisles[k] = h.item_category; // history is newest first
  }
  const merchants = Object.fromEntries(ref.merchants.map((m) => [m.id, m.name]));

  // budget line: the chosen category, else one named "Groceries"
  const chosen = ref.profile.grocery_category_id;
  const cat = ref.categories.find((c) => c.id === chosen) ?? ref.categories.find((c) => c.kind === "expense" && c.name.toLowerCase() === "groceries");
  let budget: GroceryBudget | null = null;
  if (cat) {
    const month = monthStart(ref.today);
    const ledger = await getLedger(month, monthEnd(month));
    budget = {
      categoryId: cat.id,
      categoryName: cat.name,
      budget: resolveBudget(ref.budgets, cat.id, month).amount,
      spent: round2(ledger.filter((r) => r.category_id === cat.id).reduce((s, r) => s + r.spend, 0)),
    };
  }

  return { items: rows, suggestions, aisles, merchants, budget, categoryChosen: !!chosen && cat?.id === chosen };
}
