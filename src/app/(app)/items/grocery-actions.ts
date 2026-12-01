"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/server";
import { getReferenceData } from "@/lib/data/reference";
import { parseISO, toISO } from "@/lib/dates";
import { cycleDays, matchKey, median } from "@/lib/grocery";
import { round2 } from "@/lib/utils";

type Result = { ok: true; message?: string } | { ok: false; error: string };

const uuid = z.string().uuid();
const name = z.string().trim().min(1, "Name the item").max(120);
const matchName = z.string().trim().min(1).max(120);

const newItem = z.object({
  name,
  quantity: z.number().positive().max(100000).nullable().optional(),
  unit: z.string().trim().max(20).nullable().optional(),
  match_name: matchName.nullable().optional(),
  est_price: z.number().min(0).max(1e9).nullable().optional(),
  merchant_id: uuid.nullable().optional(),
});
export type NewGroceryItem = z.input<typeof newItem>;

const done = (message?: string): Result => {
  revalidatePath("/items");
  return { ok: true, message };
};

/** Price and store from receipt history when the client didn't send them (typed by hand). */
async function historyHint(key: string): Promise<{ est_price: number | null; merchant_id: string | null; match_name: string }> {
  const { supabase } = await requireUser();
  // matchKey leaves only [a-z0-9 ], so the word is safe inside a PostgREST filter
  const word = key.split(" ")[0];
  const { data } = await supabase
    .from("receipt_items")
    .select("normalized_name, raw_name, quantity, unit_price, total_price, merchant_id, purchased_at")
    .or(`normalized_name.ilike.%${word}%,raw_name.ilike.%${word}%`)
    .order("purchased_at", { ascending: false })
    .limit(100);
  const rows = (data ?? []).filter((r) => matchKey(r.normalized_name || r.raw_name) === key);
  if (!rows.length) return { est_price: null, merchant_id: null, match_name: key };
  const qty = median(rows.map((r) => (r.quantity && r.quantity > 0 ? Number(r.quantity) : 1))) ?? 1;
  const priced = rows.find((r) => (r.unit_price ?? r.total_price) != null);
  const unit = priced ? Number(priced.unit_price ?? Number(priced.total_price) / (priced.quantity && priced.quantity > 0 ? Number(priced.quantity) : 1)) : null;
  return {
    est_price: unit != null ? round2(unit * qty) : null,
    merchant_id: rows.find((r) => r.merchant_id)?.merchant_id ?? null,
    match_name: rows[0].normalized_name ? matchKey(rows[0].normalized_name) : key,
  };
}

async function nextSort(): Promise<number> {
  const { supabase } = await requireUser();
  const { data } = await supabase.from("grocery_items").select("sort_order").order("sort_order", { ascending: false }).limit(1);
  return (data?.[0]?.sort_order ?? 0) + 1;
}

/** Add one item typed by hand (or from the Items tab). Fills price and store from history when known. */
export async function addGroceryItem(input: NewGroceryItem): Promise<Result> {
  const v = newItem.safeParse(input);
  if (!v.success) return { ok: false, error: v.error.issues[0].message };
  const key = matchKey(v.data.match_name || v.data.name);
  if (!key) return { ok: false, error: "Name the item" };
  const { supabase } = await requireUser();

  const { data: open } = await supabase.from("grocery_items").select("name, match_name").is("checked_at", null);
  if ((open ?? []).some((r) => matchKey(r.match_name || r.name) === key)) return { ok: false, error: `${v.data.name} is already on the list` };

  const hint = v.data.est_price === undefined && v.data.merchant_id === undefined ? await historyHint(key) : null;
  const { error } = await supabase.from("grocery_items").insert({
    name: v.data.name,
    match_name: hint?.match_name ?? key,
    quantity: v.data.quantity ?? null,
    unit: v.data.unit || null,
    est_price: v.data.est_price ?? hint?.est_price ?? null,
    merchant_id: v.data.merchant_id ?? hint?.merchant_id ?? null,
    source: "manual",
    sort_order: await nextSort(),
  });
  return error ? { ok: false, error: error.message } : done(`Added ${v.data.name}`);
}

/** Add suggestions (one or "Add all due"). Items already on the list are skipped. */
export async function addGrocerySuggestions(input: NewGroceryItem[]): Promise<Result> {
  const v = z.array(newItem).min(1).max(100).safeParse(input);
  if (!v.success) return { ok: false, error: "Invalid items" };
  const { supabase } = await requireUser();
  const { data: open } = await supabase.from("grocery_items").select("name, match_name").is("checked_at", null);
  const have = new Set((open ?? []).map((r) => matchKey(r.match_name || r.name)));
  let sort = await nextSort();
  const rows = v.data
    .filter((i) => {
      const k = matchKey(i.match_name || i.name);
      if (!k || have.has(k)) return false;
      have.add(k);
      return true;
    })
    .map((i) => ({
      name: i.name,
      match_name: matchKey(i.match_name || i.name),
      quantity: i.quantity ?? null,
      unit: i.unit || null,
      est_price: i.est_price ?? null,
      merchant_id: i.merchant_id ?? null,
      source: "suggested" as const,
      sort_order: sort++,
    }));
  if (!rows.length) return done("Already on the list");
  const { error } = await supabase.from("grocery_items").insert(rows);
  return error ? { ok: false, error: error.message } : done(rows.length === 1 ? `Added ${rows[0].name}` : `Added ${rows.length} items`);
}

export async function setGroceryChecked(id: string, checked: boolean): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Invalid item" };
  const { supabase } = await requireUser();
  const { error } = await supabase
    .from("grocery_items")
    .update(checked ? { checked_at: new Date().toISOString() } : { checked_at: null, receipt_item_id: null })
    .eq("id", id);
  return error ? { ok: false, error: error.message } : done();
}

const edit = z.object({
  name: name.optional(),
  quantity: z.number().positive().max(100000).nullable().optional(),
  unit: z.string().trim().max(20).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
});

export async function updateGroceryItem(id: string, input: z.input<typeof edit>): Promise<Result> {
  const v = edit.safeParse(input);
  if (!uuid.safeParse(id).success || !v.success) return { ok: false, error: v.error?.issues[0].message ?? "Invalid item" };
  const { supabase } = await requireUser();
  const { error } = await supabase.from("grocery_items").update({ ...v.data, unit: v.data.unit || null, note: v.data.note || null }).eq("id", id);
  return error ? { ok: false, error: error.message } : done();
}

export async function removeGroceryItem(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Invalid item" };
  const { supabase } = await requireUser();
  const { error } = await supabase.from("grocery_items").delete().eq("id", id);
  return error ? { ok: false, error: error.message } : done();
}

/**
 * Delete ticked rows. Purchase history stays in receipt_items.
 * Rows ticked by hand (no receipt) count as bought today, so their suggestion is snoozed for one usual cycle;
 * otherwise it would come straight back as overdue until a receipt records the purchase.
 */
export async function clearTickedGrocery(): Promise<Result> {
  const { supabase, userId } = await requireUser();
  const { data: ticked } = await supabase.from("grocery_items").select("name, match_name, receipt_item_id").not("checked_at", "is", null);
  const keys = [...new Set((ticked ?? []).filter((r) => !r.receipt_item_id).map((r) => matchKey(r.match_name || r.name)).filter(Boolean))];
  if (keys.length) {
    const { today } = await getReferenceData();
    const { data: history } = await supabase
      .from("receipt_items")
      .select("normalized_name, raw_name, purchased_at")
      .not("purchased_at", "is", null)
      .order("purchased_at", { ascending: false })
      .limit(5000);
    const dates = new Map<string, string[]>();
    for (const h of history ?? []) {
      const k = matchKey(h.normalized_name || h.raw_name);
      if (keys.includes(k)) dates.set(k, [...(dates.get(k) ?? []), h.purchased_at!]);
    }
    const rows = keys.map((k) => {
      const until = parseISO(today);
      until.setDate(until.getDate() + cycleDays(dates.get(k) ?? []));
      return { user_id: userId, match_name: k, snoozed_until: toISO(until) };
    });
    const { error } = await supabase.from("grocery_staples").upsert(rows, { onConflict: "user_id,match_name" });
    if (error) return { ok: false, error: error.message };
  }
  const { error, count } = await supabase.from("grocery_items").delete({ count: "exact" }).not("checked_at", "is", null);
  return error ? { ok: false, error: error.message } : done(count ? `Cleared ${count} ticked` : undefined);
}

/**
 * Suggestion preferences for one item: pin, mute, unset, or snooze for `snoozeDays` (until its next cycle).
 * Pin and mute replace each other; snoozing keeps the mode.
 */
export async function setGroceryStaple(input: { match_name: string; mode?: "pinned" | "muted" | null; snoozeDays?: number | null }): Promise<Result> {
  const v = z
    .object({ match_name: matchName, mode: z.enum(["pinned", "muted"]).nullable().optional(), snoozeDays: z.number().int().min(1).max(365).nullable().optional() })
    .safeParse(input);
  if (!v.success) return { ok: false, error: "Invalid item" };
  const { supabase, userId } = await requireUser();
  const key = matchKey(v.data.match_name);
  const row: { user_id: string; match_name: string; mode?: "pinned" | "muted" | null; snoozed_until?: string | null } = { user_id: userId, match_name: key };
  if (v.data.mode !== undefined) row.mode = v.data.mode;
  if (v.data.snoozeDays !== undefined) {
    if (v.data.snoozeDays == null) row.snoozed_until = null;
    else {
      const { today } = await getReferenceData();
      const d = parseISO(today);
      d.setDate(d.getDate() + v.data.snoozeDays);
      row.snoozed_until = toISO(d);
    }
  }
  const { error } = await supabase.from("grocery_staples").upsert(row, { onConflict: "user_id,match_name" });
  return error ? { ok: false, error: error.message } : done();
}

/** Which category the list total is compared with. */
export async function setGroceryCategory(categoryId: string | null): Promise<Result> {
  if (categoryId !== null && !uuid.safeParse(categoryId).success) return { ok: false, error: "Invalid category" };
  const { supabase, userId } = await requireUser();
  const { error } = await supabase.from("profiles").update({ grocery_category_id: categoryId }).eq("id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}
