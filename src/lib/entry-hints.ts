/** What the add form learns from recent history: the categories and merchants you use most, and what you last paid each merchant with. */
export type HintRow = {
  type: "expense" | "income" | "refund";
  category_id: string;
  subcategory_id: string | null;
  merchant_id: string | null;
  payment_method_id: string | null;
  paid_by_id: string | null;
  amount?: number | null;
  currency?: string | null;
  /** the transaction's monthly plan, if it has one (PostgREST may embed it as a list) */
  spread_plans?: PlanRow | PlanRow[] | null;
};
type PlanRow = { kind: "spread" | "emi"; months: number };

export type MerchantLast = {
  category_id: string;
  subcategory_id: string | null;
  payment_method_id: string | null;
  paid_by_id: string | null;
};

export type EntryHints = {
  /** category ids, most used first, by form kind (refunds count as expenses) */
  topCategories: { expense: string[]; income: string[] };
  /** merchant ids, most used first */
  topMerchants: string[];
  /** category ids, most recently used first, by form kind */
  recentCategories: { expense: string[]; income: string[] };
  /** merchant ids, most recently used first */
  recentMerchants: string[];
  /** the most recent transaction for each merchant id */
  lastByMerchant: Record<string, MerchantLast>;
  /** typical amount (median of the last few) and how often it's used, per merchant id */
  usualByMerchant: Record<string, { amount: number; currency: string; count: number }>;
  /** the most recent monthly plan at each merchant id: a bill or paid in full, and for how many months */
  planByMerchant: Record<string, PlanRow>;
};

export const EMPTY_HINTS: EntryHints = {
  topCategories: { expense: [], income: [] },
  topMerchants: [],
  recentCategories: { expense: [], income: [] },
  recentMerchants: [],
  lastByMerchant: {},
  usualByMerchant: {},
  planByMerchant: {},
};

const USUAL_OF = 5;
function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round(((s[mid - 1] + s[mid]) / 2) * 100) / 100;
}

const byCount = (counts: Map<string, number>, order: Map<string, number>) =>
  [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || order.get(a)! - order.get(b)!);

/** `rows` must be newest first. Ties go to whichever was used more recently. */
export function buildEntryHints(rows: HintRow[]): EntryHints {
  const cat = { expense: new Map<string, number>(), income: new Map<string, number>() };
  const merchants = new Map<string, number>();
  const seen = new Map<string, number>();
  const recentCat = { expense: [] as string[], income: [] as string[] };
  const recentMerchants: string[] = [];
  const lastByMerchant: Record<string, MerchantLast> = {};
  const amounts = new Map<string, { currency: string; xs: number[] }>();
  const planByMerchant: Record<string, PlanRow> = {};

  rows.forEach((r, i) => {
    const kind = r.type === "income" ? "income" : "expense";
    cat[kind].set(r.category_id, (cat[kind].get(r.category_id) ?? 0) + 1);
    if (!recentCat[kind].includes(r.category_id)) recentCat[kind].push(r.category_id);
    if (!seen.has(r.category_id)) seen.set(r.category_id, i);
    if (r.merchant_id) {
      merchants.set(r.merchant_id, (merchants.get(r.merchant_id) ?? 0) + 1);
      if (!recentMerchants.includes(r.merchant_id)) recentMerchants.push(r.merchant_id);
      if (!seen.has(r.merchant_id)) seen.set(r.merchant_id, i);
      const a = amounts.get(r.merchant_id) ?? { currency: r.currency ?? "", xs: [] };
      // same type and currency as the latest one only, so a refund or a trip abroad doesn't skew it
      if (r.amount != null && r.type === "expense" && (r.currency ?? "") === a.currency && a.xs.length < USUAL_OF) a.xs.push(Number(r.amount));
      amounts.set(r.merchant_id, a);
      const plan = Array.isArray(r.spread_plans) ? r.spread_plans[0] : r.spread_plans;
      if (plan && !planByMerchant[r.merchant_id]) planByMerchant[r.merchant_id] = { kind: plan.kind, months: plan.months };
      if (!lastByMerchant[r.merchant_id]) {
        lastByMerchant[r.merchant_id] = {
          category_id: r.category_id,
          subcategory_id: r.subcategory_id,
          payment_method_id: r.payment_method_id,
          paid_by_id: r.paid_by_id,
        };
      }
    }
  });

  return {
    topCategories: { expense: byCount(cat.expense, seen), income: byCount(cat.income, seen) },
    topMerchants: byCount(merchants, seen),
    recentCategories: recentCat,
    recentMerchants,
    lastByMerchant,
    planByMerchant,
    usualByMerchant: Object.fromEntries(
      [...amounts.entries()].filter(([, a]) => a.xs.length && a.currency).map(([id, a]) => [id, { amount: median(a.xs), currency: a.currency, count: merchants.get(id) ?? 0 }]),
    ),
  };
}
