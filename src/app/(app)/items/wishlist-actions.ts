"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/server";
import { getReferenceData } from "@/lib/data/reference";
import { generateJson } from "@/lib/ai/generate";
import { parseWishSchema } from "@/lib/ai/schemas";
import { parseWishSystem } from "@/lib/ai/prompts";
import { categoryList, context, matchCategory } from "@/lib/ai/context";
import { toWishPreset, type WishPreset } from "@/lib/ai/parse-wish";

type Result = { ok: true; message?: string } | { ok: false; error: string };

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const price = z.number().min(0).max(1e12);

const wishInput = z
  .object({
    id: uuid.optional(),
    name: z.string().trim().min(1, "Name the item").max(120),
    note: z.string().trim().max(1000).nullable(),
    url: z
      .string()
      .trim()
      .max(2000)
      .refine((s) => /^https?:\/\/\S+$/i.test(s) && URL.canParse(s), "Links must start with http:// or https://")
      .nullable(),
    category_id: uuid.nullable(),
    price: price.nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/, "Pick a currency"),
    priority: z.number().int().min(1).max(3),
    target_month: z.string().regex(/^\d{4}-\d{2}-01$/, "Pick a month").nullable(),
    plan_kind: z.enum(["spread", "emi"]).nullable(),
    plan_months: z.number().int().min(1).max(360).nullable(),
    wait_until: isoDate.nullable(),
    /** receipt item name it came from ("buy again"); set on create only */
    source_item: z.string().trim().max(120).nullable().optional(),
  })
  .refine((v) => (v.plan_kind == null) === (v.plan_months == null), { message: "Give the number of months" });
export type WishInput = z.input<typeof wishInput>;

const done = (message?: string): Result => {
  revalidatePath("/items");
  return { ok: true, message };
};

/** Create or edit an item. A new price (or currency) is logged so the detail can draw its history. */
export async function saveWish(input: WishInput): Promise<Result> {
  const v = wishInput.safeParse({ ...input, note: input.note || null, url: input.url || null });
  if (!v.success) return { ok: false, error: v.error.issues[0].message };
  const { supabase } = await requireUser();
  const { today } = await getReferenceData();
  const { id, ...row } = v.data;

  let itemId = id;
  let logPrice = row.price != null;
  if (id) {
    const { data: before } = await supabase.from("wishlist_items").select("price, currency").eq("id", id).maybeSingle();
    if (!before) return { ok: false, error: "Item not found" };
    logPrice = row.price != null && (before.price == null || Number(before.price) !== row.price || before.currency !== row.currency);
    const { source_item: _s, ...edit } = row;
    void _s;
    const { error } = await supabase.from("wishlist_items").update(edit).eq("id", id);
    if (error) return { ok: false, error: error.message };
  } else {
    const { data, error } = await supabase.from("wishlist_items").insert(row).select("id").single();
    if (error) return { ok: false, error: error.message };
    itemId = data.id;
  }
  if (logPrice && itemId) {
    await supabase.from("wishlist_prices").insert({ item_id: itemId, price: row.price!, currency: row.currency, noted_at: today });
  }
  return done(id ? "Saved" : `Added ${row.name}`);
}

/** Quick price update from the detail: sets the price and logs it. */
export async function updateWishPrice(id: string, newPrice: number): Promise<Result> {
  if (!uuid.safeParse(id).success || !price.safeParse(newPrice).success) return { ok: false, error: "Enter a price" };
  const { supabase } = await requireUser();
  const { today } = await getReferenceData();
  const { data, error } = await supabase.from("wishlist_items").update({ price: newPrice }).eq("id", id).select("currency").single();
  if (error) return { ok: false, error: error.message };
  await supabase.from("wishlist_prices").insert({ item_id: id, price: newPrice, currency: data.currency, noted_at: today });
  return done("Price updated");
}

/** Skip (decided not to buy) or put back on the list. */
export async function setWishSkipped(id: string, skipped: boolean): Promise<Result> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Invalid item" };
  const { supabase } = await requireUser();
  const { error } = await supabase
    .from("wishlist_items")
    .update(skipped ? { status: "skipped", decided_at: new Date().toISOString() } : { status: "wanted", decided_at: null, transaction_id: null })
    .eq("id", id);
  return error ? { ok: false, error: error.message } : done(skipped ? "Skipped" : "Back on the list");
}

const snapshotSchema = z.object({
  item: z.record(z.string(), z.unknown()),
  prices: z.array(z.record(z.string(), z.unknown())),
});
export type WishSnapshot = z.infer<typeof snapshotSchema>;

/** Delete an item; returns what Undo needs to put it back. */
export async function deleteWish(id: string): Promise<{ ok: true; data: WishSnapshot } | { ok: false; error: string }> {
  if (!uuid.safeParse(id).success) return { ok: false, error: "Invalid item" };
  const { supabase } = await requireUser();
  const [{ data: item }, { data: prices }] = await Promise.all([
    supabase.from("wishlist_items").select("*").eq("id", id).maybeSingle(),
    supabase.from("wishlist_prices").select("*").eq("item_id", id),
  ]);
  if (!item) return { ok: false, error: "Item not found" };
  const { error } = await supabase.from("wishlist_items").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/items");
  return { ok: true, data: { item, prices: prices ?? [] } };
}

/** Undo a delete: re-insert the row and its price log with their original ids. RLS keeps it to the owner's rows. */
export async function restoreWish(snapshot: WishSnapshot): Promise<Result> {
  const v = snapshotSchema.safeParse(snapshot);
  if (!v.success) return { ok: false, error: "Nothing to restore" };
  const { supabase, userId } = await requireUser();
  // user_id comes from the session, never from the snapshot; a dropped category or transaction falls back to null
  const { updated_at: _u, user_id: _o, ...item } = v.data.item as Record<string, unknown>;
  void _u;
  void _o;
  const row = { ...item, user_id: userId } as never;
  let { error } = await supabase.from("wishlist_items").insert(row);
  if (error?.code === "23503") ({ error } = await supabase.from("wishlist_items").insert({ ...(row as object), category_id: null, subcategory_id: null, transaction_id: null } as never));
  if (error) return { ok: false, error: error.message };
  if (v.data.prices.length) {
    const prices = v.data.prices.map((p) => ({ ...p, user_id: userId })) as never;
    await supabase.from("wishlist_prices").insert(prices);
  }
  return done("Restored");
}

/**
 * Wishlist quick add (text or a transcript): the model turns the note into form presets. Nothing is saved here;
 * each preset opens in the form for review. Uses the same quota as Smart Add.
 */
export async function parseWishAction(text: string): Promise<{ ok: true; presets: WishPreset[]; note: string | null; remaining: number } | { ok: false; error: string }> {
  const t = z.string().trim().min(2).max(500).safeParse(text);
  if (!t.success) return { ok: false, error: "Type what you want, e.g. “headphones around 300, in March”" };
  try {
    const ctx = await context();
    const prompt = [`Expense categories:\n${categoryList(ctx.cats, ctx.subs, "expense")}`, `Note: """${t.data}"""`].join("\n\n");
    const { data, remaining } = await generateJson({ feature: "parse_text", system: parseWishSystem(ctx.today, ctx.base), input: { text: prompt }, schema: parseWishSchema });
    const expense = ctx.cats.filter((c) => c.kind === "expense");
    const presets = data.wishes.map((w) => toWishPreset(w, { today: ctx.today, base: ctx.base, categoryId: (name) => matchCategory(expense, ctx.subs, name, null).category_id }));
    if (!presets.length) return { ok: false, error: data.note ?? "Couldn't find an item in that. Try naming the thing you want" };
    return { ok: true, presets, note: data.note, remaining };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
