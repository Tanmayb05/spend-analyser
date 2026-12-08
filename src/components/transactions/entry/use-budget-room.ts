"use client";

import { useEffect, useMemo, useState } from "react";
import { useAppData } from "@/components/app-data";
import { createClient } from "@/lib/supabase/client";
import { monthEnd, monthStart } from "@/lib/dates";
import { resolveBudget } from "@/lib/analytics/budgets";
import { round2 } from "@/lib/utils";

export type BudgetRoom = { budget: number; spent: number; left: number };

/**
 * This month's budget and spend per category (the dashboard's normalized view), so the add form can show
 * how much room is left and what an entry does to it. Loaded once when the form opens; empty until it arrives.
 */
export function useBudgetRoom(): (categoryId: string) => BudgetRoom | null {
  const app = useAppData();
  const month = monthStart(app.today);
  const [spent, setSpent] = useState<Map<string, number> | null>(null);

  useEffect(() => {
    let live = true;
    const supabase = createClient();
    void supabase.rpc("ledger", { p_mode: app.profile.dashboard_mode, p_from: month, p_to: monthEnd(month) }).then(({ data }) => {
      if (!live) return;
      const m = new Map<string, number>();
      for (const r of data ?? []) if (r.category_id) m.set(r.category_id, round2((m.get(r.category_id) ?? 0) + Number(r.spend ?? 0)));
      setSpent(m);
    });
    return () => {
      live = false;
    };
  }, [month, app.profile.dashboard_mode]);

  return useMemo(
    () => (categoryId: string) => {
      if (!spent || !categoryId) return null;
      const budget = resolveBudget(app.budgets, categoryId, month).amount;
      if (!(budget > 0)) return null;
      const s = spent.get(categoryId) ?? 0;
      return { budget, spent: s, left: round2(budget - s) };
    },
    [spent, app.budgets, month],
  );
}
