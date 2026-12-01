import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { matchReceiptLines, type ReceiptLine } from "@/lib/grocery";

type Client = SupabaseClient<Database>;

/**
 * Before a receipt's lines are replaced (re-save): untick the list rows those lines ticked,
 * so the fresh lines can tick them again instead of leaving them ticked with no receipt.
 */
export async function untickForReceipt(supabase: Client, receiptId: string): Promise<void> {
  const { data: old } = await supabase.from("receipt_items").select("id").eq("receipt_id", receiptId);
  const ids = (old ?? []).map((r) => r.id);
  if (!ids.length) return;
  await supabase.from("grocery_items").update({ checked_at: null, receipt_item_id: null }).in("receipt_item_id", ids);
}

/**
 * Tick unticked grocery list rows that a just-saved receipt bought. Exact names first, then the loose
 * whole-word rule; ambiguous matches stay unticked. Returns how many rows were ticked.
 * Never fails the receipt save: errors here only mean fewer ticks.
 */
export async function tickFromReceipt(supabase: Client, lines: ReceiptLine[], purchasedAt: string): Promise<number> {
  if (!lines.length) return 0;
  const { data: open } = await supabase
    .from("grocery_items")
    .select("id, name, match_name, quantity, unit, merchant_id, est_price, checked_at, sort_order")
    .is("checked_at", null);
  const pairs = matchReceiptLines(
    (open ?? []).map((r) => ({ ...r, quantity: r.quantity == null ? null : Number(r.quantity), est_price: r.est_price == null ? null : Number(r.est_price) })),
    lines,
  );
  // the purchase date (noon UTC) rather than now, so a receipt read later still reads as bought that day
  const checkedAt = `${purchasedAt}T12:00:00Z`;
  let n = 0;
  for (const p of pairs) {
    const { error } = await supabase.from("grocery_items").update({ checked_at: checkedAt, receipt_item_id: p.receiptItemId }).eq("id", p.itemId).is("checked_at", null);
    if (!error) n++;
  }
  return n;
}
