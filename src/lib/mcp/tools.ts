import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { fetchLedger } from "@/lib/data/ledger";
import { byCategory, topWithOther, totalsFor } from "@/lib/analytics/summary";
import { monthEnd, monthStart, todayIn, type ISODate } from "@/lib/dates";

type Client = SupabaseClient<Database>;

/** A tool failure whose message is safe to show on the widget. */
export class ToolError extends Error {}

export type CategoryItem = { id: string; name: string; kind: "expense" | "income"; color: string | null };
export type Summary = {
  month: string;
  currency: string;
  spent: number;
  income: number;
  net: number;
  count: number;
  top_categories: { name: string; spent: number; share: number }[];
};
export type SavedEntry = { id: string; type: "expense" | "income"; amount: number; currency: string; date: string; category: string };
export type RecentEntry = { id: string; date: string; type: string; amount: number; currency: string; category: string | null; note: string | null };

async function logCall(sb: Client, tool: string) {
  const { error } = await sb.rpc("mcp_log_call", { p_tool: tool });
  if (error) throw friendly(error);
}

/** PostgREST / Postgres error -> short message for the widget. */
export function friendly(e: { message?: string; code?: string }): ToolError {
  const m = e.message ?? "";
  if (e.code === "PT401" || m.startsWith("Access was removed")) return new ToolError("Access was removed. Connect the app again");
  if (e.code === "PT429" || m.startsWith("Too many")) return new ToolError("Too many entries added. Try again later");
  if (e.code === "22023") return new ToolError(m);
  console.error("mcp tool", e.code ?? "error");
  return new ToolError("Something went wrong. Try again");
}

async function profileOf(sb: Client) {
  const { data, error } = await sb.from("profiles").select("base_currency, timezone").maybeSingle();
  if (error) throw friendly(error);
  return { currency: data?.base_currency ?? "USD", timeZone: data?.timezone ?? "UTC" };
}

export async function listCategories(sb: Client, kind?: "expense" | "income"): Promise<CategoryItem[]> {
  await logCall(sb, "list_categories");
  let q = sb.from("categories").select("id, name, kind, color").eq("archived", false);
  if (kind) q = q.eq("kind", kind);
  const { data, error } = await q.order("kind").order("sort_order").order("name");
  if (error) throw friendly(error);
  return (data ?? []).map((c) => ({ id: c.id, name: c.name, kind: c.kind, color: c.color }));
}

/** Month totals the way the Overview page counts them (normalized ledger, scheduled rows excluded). */
export async function getSummary(sb: Client, month?: string): Promise<Summary> {
  await logCall(sb, "get_summary");
  const { currency, timeZone } = await profileOf(sb);
  const today = todayIn(timeZone);
  const m: ISODate = month ? `${month}-01` : monthStart(today);

  const [rows, cats] = await Promise.all([
    fetchLedger(sb, m, monthEnd(m)),
    sb.from("categories").select("id, name"),
  ]);
  if (cats.error) throw friendly(cats.error);
  const names = new Map((cats.data ?? []).map((c) => [c.id, c.name]));

  const t = totalsFor(rows, m, today);
  const top = topWithOther(byCategory(rows, m, today), 5).map((c) => ({
    name: c.categoryId === "other" ? "Other" : (names.get(c.categoryId) ?? "Uncategorized"),
    spent: c.spent,
    share: t.spent > 0 ? Math.round((c.spent / t.spent) * 1000) / 1000 : 0,
  }));
  return { month: m.slice(0, 7), currency, spent: t.spent, income: t.income, net: t.net, count: t.count, top_categories: top };
}

export async function addEntry(
  sb: Client,
  type: "expense" | "income",
  input: { amount: number; category_id: string; note?: string; date?: string },
): Promise<SavedEntry> {
  const { data, error } = await sb.rpc("mcp_add_transaction", {
    p_type: type,
    p_amount: input.amount,
    p_category_id: input.category_id,
    p_note: input.note ?? undefined,
    p_date: input.date ?? undefined,
  });
  if (error) throw friendly(error);
  const d = data as Record<string, unknown>;
  return { id: String(d.id), type, amount: Number(d.amount), currency: String(d.currency), date: String(d.date), category: String(d.category) };
}

export async function listRecent(sb: Client, limit = 5): Promise<RecentEntry[]> {
  await logCall(sb, "list_recent");
  const { data, error } = await sb
    .from("transactions")
    .select("id, date, type, amount, currency, description, categories(name)")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw friendly(error);
  return (data ?? []).map((r) => ({
    id: r.id,
    date: r.date,
    type: r.type,
    amount: Number(r.amount),
    currency: r.currency,
    category: (r.categories as { name: string } | null)?.name ?? null,
    note: r.description,
  }));
}
