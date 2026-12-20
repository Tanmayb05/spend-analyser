"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyPassword } from "@/lib/supabase/reauth";
import { removeUserReceipts } from "@/lib/receipt-storage";
import { getRate } from "@/lib/fx";
import { todayIn } from "@/lib/dates";
import { emailSchema, passwordSchema } from "@/lib/validation/auth";
import { parseOverrides, validateOverrides } from "@/lib/shortcuts/commands";

export type Result = { ok: true; message?: string } | { ok: false; error: string };

const done = (message?: string): Result => {
  revalidatePath("/", "layout");
  return { ok: true, message };
};
const fail = (e: { message: string } | string): Result => ({ ok: false, error: typeof e === "string" ? e : friendly(e.message) });

function friendly(m: string) {
  if (m.includes("duplicate key")) return "That name is already used.";
  if (m.includes("violates foreign key")) return "It's still in use. Move or merge its transactions first.";
  return m;
}

const name = z.string().trim().min(1, "Enter a name").max(60);
const uuid = z.string().uuid();

// ---------------------------------------------------------------------------
// Profile / account
// ---------------------------------------------------------------------------
export async function updateProfile(displayName: string): Promise<Result> {
  const v = z.string().trim().min(1).max(80).safeParse(displayName);
  if (!v.success) return fail("Enter your name");
  const { supabase, userId } = await requireUser();
  const { error } = await supabase.from("profiles").update({ display_name: v.data }).eq("id", userId);
  return error ? fail(error) : done("Saved");
}

export async function updateEmail(email: string): Promise<Result> {
  const v = emailSchema.safeParse(email);
  if (!v.success) return fail("Enter a valid email");
  const { supabase } = await requireUser();
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const { error } = await supabase.auth.updateUser({ email: v.data }, { emailRedirectTo: `${site}/auth/confirm?next=/settings/profile` });
  return error ? fail(error) : { ok: true, message: "Check both inboxes to confirm the change." };
}

/**
 * Needs the current password. Checked here, and also sent to Supabase Auth so the
 * hosted "Require current password" setting can be on (it stops a connected app's
 * token from changing the password through the Auth API).
 */
export async function changePassword(current: string, password: string, confirm: string): Promise<Result> {
  if (!current) return fail("Enter your current password");
  const v = passwordSchema.safeParse(password);
  if (!v.success) return fail(v.error.issues[0].message);
  if (password !== confirm) return fail("Passwords don't match");
  const { supabase, userId, email } = await requireUser();
  if (!(await verifyPassword(email ?? "", current, userId))) return fail("Current password is wrong");
  const { error } = await supabase.auth.updateUser({ password, current_password: current });
  if (!error) return { ok: true, message: "Password updated" };
  if (error.code === "same_password") return fail("New password must differ from the old one.");
  if (error.code === "current_password_mismatch" || error.code === "current_password_required") return fail("Current password is wrong");
  return fail(error.message);
}

export async function signOutEverywhere() {
  const { supabase } = await requireUser();
  await supabase.auth.signOut({ scope: "global" });
  redirect("/login");
}

/** Removes an OAuth app's access (for example the Claude connector). Its tokens stop working. */
export async function revokeConnectedApp(form: FormData) {
  const clientId = uuid.safeParse(form.get("client_id"));
  if (!clientId.success) return;
  const { supabase } = await requireUser();
  const { error } = await supabase.auth.oauth.revokeGrant({ clientId: clientId.data });
  if (error) console.error("revokeGrant", error.code);
  revalidatePath("/settings/security");
}

/** Permanently deletes the account. Needs the typed word AND the current password. */
export async function deleteAccount(confirm: string, password: string): Promise<Result> {
  if (confirm !== "DELETE") return fail("Type DELETE to confirm.");
  const { supabase, userId, email } = await requireUser();
  if (!(await verifyPassword(email ?? "", password, userId))) return fail("Wrong password.");
  const admin = createAdminClient();
  // receipts in storage first (database rows cascade with the user)
  try {
    await removeUserReceipts(admin, userId);
  } catch (e) {
    return fail(`Couldn't remove receipt files, nothing was deleted: ${(e as Error).message}`);
  }
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) return fail(error);
  await supabase.auth.signOut();
  redirect("/signup");
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------
const prefsSchema = z.object({
  base_currency: z.string().regex(/^[A-Z]{3}$/),
  locale: z.string().min(2).max(20),
  timezone: z.string().min(1).max(64),
  week_start: z.coerce.number().int().min(0).max(1),
  theme: z.enum(["dark", "light", "system"]),
  default_spread_months: z.coerce.number().int().min(1).max(120),
  default_entry_method: z.enum(["ai", "manual"]),
  convert_budgets: z.boolean().optional(),
});

export async function updatePreferences(input: z.input<typeof prefsSchema>): Promise<Result> {
  const v = prefsSchema.safeParse(input);
  if (!v.success) return fail(v.error.issues[0].message);
  try {
    new Intl.DateTimeFormat("en", { timeZone: v.data.timezone });
  } catch {
    return fail("Unknown timezone");
  }
  const { supabase, userId } = await requireUser();
  const { data: current } = await supabase.from("profiles").select("base_currency").eq("id", userId).single();

  const { convert_budgets, base_currency, ...rest } = v.data;
  const { error } = await supabase.from("profiles").update(rest).eq("id", userId);
  if (error) return fail(error);

  (await cookies()).set("theme", v.data.theme, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });

  if (current && current.base_currency !== base_currency) {
    // gather every (currency, date) pair and look up its rate into the new base
    const pairs = new Set<string>();
    for (let from = 0; ; from += 1000) {
      const { data } = await supabase.from("transactions").select("currency,date").neq("currency", base_currency).range(from, from + 999);
      for (const r of data ?? []) pairs.add(`${r.currency}|${r.date}`);
      if (!data || data.length < 1000) break;
    }
    const rates: Record<string, number> = {};
    try {
      await Promise.all(
        [...pairs].map(async (k) => {
          const [ccy, date] = k.split("|");
          rates[k] = await getRate(date, ccy, base_currency);
        }),
      );
    } catch (e) {
      return fail(`Couldn't fetch exchange rates: ${(e as Error).message}`);
    }
    const budgetRate = convert_budgets ? await getRate(todayIn("UTC"), current.base_currency, base_currency) : null;
    const { error: rbErr } = await supabase.rpc("rebase_currency", { p_new: base_currency, p_rates: rates, p_budget_rate: budgetRate ?? undefined });
    if (rbErr) return fail(rbErr);
    return done(`Switched to ${base_currency}; ${pairs.size ? "all amounts were converted at each day's rate" : "amounts updated"}.`);
  }
  return done("Saved");
}

// ---------------------------------------------------------------------------
// Categories & subcategories
// ---------------------------------------------------------------------------
const categorySchema = z.object({
  id: uuid.optional(),
  name,
  kind: z.enum(["expense", "income"]),
  is_core: z.boolean(),
  color: z.string().regex(/^c[1-8]$/).nullable(),
  description: z.string().max(200).nullable().optional(),
});

export async function saveCategory(input: z.input<typeof categorySchema>): Promise<Result> {
  const v = categorySchema.safeParse(input);
  if (!v.success) return fail(v.error.issues[0].message);
  const { supabase } = await requireUser();
  const { id, ...data } = v.data;
  if (id) {
    const { error } = await supabase.from("categories").update(data).eq("id", id);
    return error ? fail(error) : done("Saved");
  }
  const { data: max } = await supabase.from("categories").select("sort_order").order("sort_order", { ascending: false }).limit(1).maybeSingle();
  const { error } = await supabase.from("categories").insert({ ...data, sort_order: (max?.sort_order ?? 0) + 1 });
  return error ? fail(error) : done("Category added");
}

export async function setCategoryArchived(id: string, archived: boolean): Promise<Result> {
  const { supabase } = await requireUser();
  const { error } = await supabase.from("categories").update({ archived }).eq("id", id);
  return error ? fail(error) : done(archived ? "Archived" : "Restored");
}

/** Delete a category; if it has transactions, they move to `mergeInto` first. */
export async function deleteCategory(id: string, mergeInto: string | null): Promise<Result> {
  const { supabase } = await requireUser();
  if (mergeInto) {
    const { error } = await supabase.rpc("merge_category", { p_from: id, p_to: mergeInto });
    return error ? fail(error) : done("Merged and deleted");
  }
  const { count } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("category_id", id);
  if (count) return fail(`${count} transactions use this category. Choose where to move them.`);
  const { error } = await supabase.from("categories").delete().eq("id", id);
  return error ? fail(error) : done("Deleted");
}

const reorderInput = z.object({
  table: z.enum(["categories", "subcategories", "payment_methods"]),
  ids: z.array(uuid).min(1).max(500).refine((ids) => new Set(ids).size === ids.length, "Duplicate ids"),
});

/** Saves a user-chosen order: sort_order = position (1-based). RLS limits the updates to the user's own rows. */
export async function reorder(table: "categories" | "subcategories" | "payment_methods", ids: string[]): Promise<Result> {
  const v = reorderInput.safeParse({ table, ids });
  if (!v.success) return fail("Couldn't save the new order");
  const { supabase } = await requireUser();
  const results = await Promise.all(v.data.ids.map((id, i) => supabase.from(v.data.table).update({ sort_order: i + 1 }).eq("id", id)));
  const err = results.find((r) => r.error)?.error;
  return err ? fail(err) : done();
}

export async function saveSubcategory(input: { id?: string; category_id: string; name: string }): Promise<Result> {
  const v = z.object({ id: uuid.optional(), category_id: uuid, name }).safeParse(input);
  if (!v.success) return fail(v.error.issues[0].message);
  const { supabase } = await requireUser();
  const { id, ...data } = v.data;
  const { error } = id ? await supabase.from("subcategories").update({ name: data.name }).eq("id", id) : await supabase.from("subcategories").insert(data);
  return error ? fail(error) : done();
}

export async function deleteSubcategory(id: string): Promise<Result> {
  const { supabase } = await requireUser();
  // transactions keep their category; subcategory is cleared by the FK (on delete set null)
  const { error } = await supabase.from("subcategories").delete().eq("id", id);
  return error ? fail(error) : done("Deleted");
}

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------
export async function setBudget(categoryId: string, month: string, amount: number, replaceFuture: boolean): Promise<Result> {
  const v = z.object({ c: uuid, m: z.string().regex(/^\d{4}-\d{2}-01$/), a: z.number().min(0).max(1e10) }).safeParse({ c: categoryId, m: month, a: amount });
  if (!v.success) return fail("Enter a valid amount");
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("set_budget", { p_category: categoryId, p_month: month, p_amount: amount, p_replace_future: replaceFuture });
  return error ? fail(error) : done("Budget saved");
}

// ---------------------------------------------------------------------------
// Payment methods & people (simple named lists)
// ---------------------------------------------------------------------------
type ListTable = "payment_methods" | "people";

export async function saveListItem(table: ListTable, input: { id?: string; name: string }): Promise<Result> {
  if (table !== "payment_methods" && table !== "people") return fail("Invalid list");
  const v = z.object({ id: uuid.optional(), name }).safeParse(input);
  if (!v.success) return fail(v.error.issues[0].message);
  const { supabase } = await requireUser();
  const { error } = v.data.id
    ? await supabase.from(table).update({ name: v.data.name }).eq("id", v.data.id)
    : await supabase.from(table).insert({ name: v.data.name });
  return error ? fail(error) : done();
}

export async function setListItemArchived(table: ListTable, id: string, archived: boolean): Promise<Result> {
  if (table !== "payment_methods" && table !== "people") return fail("Invalid list");
  const { supabase } = await requireUser();
  const { error } = await supabase.from(table).update({ archived }).eq("id", id);
  if (error) return fail(error);
  // an archived payment method can't stay the default
  if (table === "payment_methods" && archived) {
    const { userId } = await requireUser();
    await supabase.from("profiles").update({ default_payment_method_id: null }).eq("id", userId).eq("default_payment_method_id", id);
  }
  return done(archived ? "Archived" : "Restored");
}

/** The payment method pre-selected on new transactions; null clears it. */
export async function setDefaultPaymentMethod(id: string | null): Promise<Result> {
  const v = uuid.nullable().safeParse(id);
  if (!v.success) return fail("Invalid payment method");
  const { supabase, userId } = await requireUser();
  if (v.data) {
    const { data } = await supabase.from("payment_methods").select("archived").eq("id", v.data).single();
    if (!data) return fail("Payment method not found");
    if (data.archived) return fail("Restore it before making it the default.");
  }
  const { error } = await supabase.from("profiles").update({ default_payment_method_id: v.data }).eq("id", userId);
  return error ? fail(error) : done(v.data ? "Default payment method set" : "Default cleared");
}

export async function deleteListItem(table: ListTable, id: string): Promise<Result> {
  if (table !== "payment_methods" && table !== "people") return fail("Invalid list");
  const { supabase } = await requireUser();
  if (table === "people") {
    const { data } = await supabase.from("people").select("is_self").eq("id", id).single();
    if (data?.is_self) return fail("You can't delete yourself. Rename it instead.");
  }
  // transactions keep their data; the reference is cleared (on delete set null)
  const { error } = await supabase.from(table).delete().eq("id", id);
  return error ? fail(error) : done("Deleted");
}

// ---------------------------------------------------------------------------
// Merchants
// ---------------------------------------------------------------------------
export async function saveMerchant(input: { id: string; name: string; default_category_id: string | null; default_subcategory_id: string | null }): Promise<Result> {
  const v = z
    .object({ id: uuid, name: z.string().trim().min(1).max(120), default_category_id: uuid.nullable(), default_subcategory_id: uuid.nullable() })
    .safeParse(input);
  if (!v.success) return fail(v.error.issues[0].message);
  const { supabase } = await requireUser();
  const { id, ...data } = v.data;
  const { error } = await supabase.from("merchants").update(data).eq("id", id);
  return error ? fail(error) : done("Saved");
}

export async function mergeMerchant(from: string, to: string): Promise<Result> {
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("merge_merchant", { p_from: from, p_to: to });
  return error ? fail(error) : done("Merged");
}

export async function deleteMerchant(id: string): Promise<Result> {
  const { supabase } = await requireUser();
  const { error } = await supabase.from("merchants").delete().eq("id", id);
  return error ? fail(error) : done("Deleted");
}

// ---------------------------------------------------------------------------
// Keyboard shortcuts
// ---------------------------------------------------------------------------
/** Saves the user's changed shortcuts (only those that differ from the defaults) and the character-keys switch. */
export async function updateShortcuts(input: { overrides: Record<string, string>; characterKeys: boolean }): Promise<Result> {
  const shape = z.object({ overrides: z.record(z.string().max(40), z.string().max(40)), characterKeys: z.boolean() }).safeParse(input);
  if (!shape.success) return fail("Couldn't read those shortcuts");
  const overrides = parseOverrides(shape.data.overrides);
  if (Object.keys(overrides).length !== Object.keys(shape.data.overrides).length) return fail("One of those shortcuts isn't valid");
  const problem = validateOverrides(overrides);
  if (problem) return fail(problem);
  const { supabase, userId } = await requireUser();
  const { error } = await supabase
    .from("profiles")
    .update({ shortcut_overrides: overrides, character_keys: shape.data.characterKeys })
    .eq("id", userId);
  return error ? fail(error) : done();
}
