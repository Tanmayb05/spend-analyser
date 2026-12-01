// Grocery list logic. Pure, so suggestions, totals and receipt auto-tick are unit-tested.
//
// Recurring rule (hybrid): an item counts if it was bought in at least 3 of the last 4 calendar months
// (this month included). Its due date is the last purchase plus the median gap between purchases.
// Pinned items skip the 3-of-4 rule; muted and snoozed items are never suggested.
import { matchByName } from "./ai/parse-text";
import { addMonths, monthStart, parseISO, toISO, type ISODate } from "./dates";
import { round2 } from "./utils";

/** One receipt line from history (receipt_items). */
export type HistoryRow = {
  name: string; // normalized_name || raw_name
  purchased_at: ISODate;
  quantity: number | null;
  unit_price: number | null;
  total_price: number | null;
  merchant_id: string | null;
  item_category: string | null;
};

export type Staple = { match_name: string; mode: "pinned" | "muted" | null; snoozed_until: ISODate | null };

export type SuggestionState = "overdue" | "due" | "soon";

export type Suggestion = {
  key: string; // matchKey(name)
  name: string; // latest spelling
  state: SuggestionState;
  due: ISODate;
  daysUntil: number; // negative = overdue
  lastBought: ISODate;
  medianGap: number; // days
  level: number; // pantry jar fill: 1 just bought .. 0 empty (due or past)
  estPrice: number | null; // last unit price x median quantity
  quantity: number; // median quantity bought
  merchant_id: string | null; // last store
  item_category: string | null;
  pinned: boolean;
};

export const WINDOW_MONTHS = 4;
export const MIN_MONTHS = 3;
export const FALLBACK_GAP = 30;
const MAX_GAPS = 8; // median over the most recent gaps only, so habits can change

const DAY = 86_400_000;
const daysBetween = (a: ISODate, b: ISODate) => Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / DAY);
const addDays = (d: ISODate, n: number) => {
  const x = parseISO(d);
  x.setDate(x.getDate() + n);
  return toISO(x);
};

/** Key used to group history, staples and list rows: lowercase words only. */
export function matchKey(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function suggestionState(daysUntil: number): SuggestionState | null {
  if (daysUntil < 0) return "overdue";
  if (daysUntil <= 3) return "due";
  if (daysUntil <= 7) return "soon";
  return null;
}

/** Median days between distinct purchase dates (most recent gaps only); 30 with fewer than two dates. */
export function cycleDays(dates: ISODate[]): number {
  const d = [...new Set(dates)].sort();
  const gaps = d.slice(1).map((x, i) => daysBetween(d[i], x)).slice(-MAX_GAPS);
  return Math.max(1, Math.round(median(gaps) ?? FALLBACK_GAP));
}

const unitPrice = (r: HistoryRow) =>
  r.unit_price != null && r.unit_price > 0 ? r.unit_price
  : r.total_price != null && r.total_price > 0 ? r.total_price / (r.quantity && r.quantity > 0 ? r.quantity : 1)
  : null;

/**
 * Due and upcoming items from purchase history, most urgent first.
 * `onList` = match keys already on the list (ticked or not); those are left out.
 */
export function recurringItems(
  rows: HistoryRow[],
  today: ISODate,
  opts: { staples?: Staple[]; onList?: Iterable<string> } = {},
): Suggestion[] {
  const staples = new Map((opts.staples ?? []).map((s) => [matchKey(s.match_name), s]));
  const onList = new Set([...(opts.onList ?? [])].map(matchKey));
  const firstMonth = addMonths(monthStart(today), -(WINDOW_MONTHS - 1));

  const byKey = new Map<string, HistoryRow[]>();
  for (const r of rows) {
    const key = matchKey(r.name);
    if (!key || !r.purchased_at || r.purchased_at > today) continue;
    (byKey.get(key) ?? byKey.set(key, []).get(key)!).push(r);
  }

  const out: Suggestion[] = [];
  for (const [key, list] of byKey) {
    const staple = staples.get(key);
    if (staple?.mode === "muted" || onList.has(key)) continue;
    if (staple?.snoozed_until && staple.snoozed_until > today) continue;
    const pinned = staple?.mode === "pinned";

    const months = new Set(list.filter((r) => r.purchased_at >= firstMonth).map((r) => r.purchased_at.slice(0, 7)));
    if (!pinned && months.size < MIN_MONTHS) continue;

    list.sort((a, b) => a.purchased_at.localeCompare(b.purchased_at));
    const medianGap = cycleDays(list.map((r) => r.purchased_at));

    const last = list.at(-1)!;
    const lastBought = last.purchased_at;
    const due = addDays(lastBought, medianGap);
    const daysUntil = daysBetween(today, due);
    const state = suggestionState(daysUntil);
    if (!state) continue;

    const quantity = median(list.map((r) => (r.quantity && r.quantity > 0 ? r.quantity : 1))) ?? 1;
    const lastPriced = [...list].reverse().find((r) => unitPrice(r) != null);
    const price = lastPriced ? unitPrice(lastPriced) : null;
    out.push({
      key,
      name: last.name,
      state,
      due,
      daysUntil,
      lastBought,
      medianGap,
      level: round2(Math.min(1, Math.max(0, 1 - daysBetween(lastBought, today) / medianGap))),
      estPrice: price != null ? round2(price * quantity) : null,
      quantity,
      merchant_id: last.merchant_id,
      item_category: last.item_category,
      pinned,
    });
  }
  return out.sort((a, b) => a.daysUntil - b.daysUntil || a.name.localeCompare(b.name));
}

/** A row on the grocery list. */
export type ListItem = {
  id: string;
  name: string;
  match_name: string | null;
  quantity: number | null;
  unit: string | null;
  merchant_id: string | null;
  est_price: number | null;
  checked_at: string | null;
  sort_order: number;
};

/** Till total: estimate of everything on the list, plus how many rows have no price yet. */
export function estTotal(items: Pick<ListItem, "est_price" | "checked_at">[], opts: { openOnly?: boolean } = {}): { total: number; unpriced: number } {
  let total = 0;
  let unpriced = 0;
  for (const i of items) {
    if (opts.openOnly && i.checked_at) continue;
    if (i.est_price == null) unpriced++;
    else total += i.est_price;
  }
  return { total: round2(total), unpriced };
}

export type ListGroup<T> = { key: string; label: string; items: T[] };

/**
 * Group the list by store (merchant; null = "Anywhere") or aisle (receipt item category; null = "Other").
 * Groups keep first-seen order by sort order; the catch-all group goes last.
 */
export function groupList<T extends ListItem>(
  items: T[],
  by: "store" | "aisle",
  opts: { merchantName?: (id: string) => string | undefined; aisleOf?: (item: T) => string | null } = {},
): ListGroup<T>[] {
  const fallback = by === "store" ? "Anywhere" : "Other";
  const groups = new Map<string, ListGroup<T>>();
  const sorted = [...items].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  for (const item of sorted) {
    const raw = by === "store" ? item.merchant_id : (opts.aisleOf?.(item) ?? null);
    const label = raw ? (by === "store" ? opts.merchantName?.(raw) : raw) : undefined;
    const key = label ? `${by}:${raw}` : `${by}:none`;
    (groups.get(key) ?? groups.set(key, { key, label: label ?? fallback, items: [] }).get(key)!).items.push(item);
  }
  const none = `${by}:none`;
  return [...groups.values()].sort((a, b) => Number(a.key === none) - Number(b.key === none));
}

const fmtQty = (q: number | null, unit: string | null) => {
  if (q == null) return unit ? ` (${unit})` : "";
  const n = Number.isInteger(q) ? String(q) : String(round2(q));
  return unit ? ` ${n} ${unit}` : q === 1 ? "" : ` ×${n}`;
};

/** Plain-text list for share/copy: open items only, grouped as shown. */
export function toShareText(groups: ListGroup<ListItem>[], title = "Grocery list"): string {
  const lines = [title];
  for (const g of groups) {
    const open = g.items.filter((i) => !i.checked_at);
    if (!open.length) continue;
    if (groups.length > 1) lines.push("", g.label);
    for (const i of open) lines.push(`☐ ${i.name}${fmtQty(i.quantity, i.unit)}`);
  }
  return lines.join("\n");
}

/** A saved receipt line, for auto-tick. */
export type ReceiptLine = { id: string; normalized_name: string | null; raw_name: string };

/**
 * Pair open list items with lines from a just-saved receipt: exact name first, then the loose whole-word
 * rule. Each line ticks at most one item; an ambiguous match is left unticked.
 */
export function matchReceiptLines(list: ListItem[], lines: ReceiptLine[]): { itemId: string; receiptItemId: string }[] {
  const open = list.filter((i) => !i.checked_at);
  const free = new Map(lines.map((l) => [l.id, l]));
  const out: { itemId: string; receiptItemId: string }[] = [];
  const labels = (l: ReceiptLine) => [l.normalized_name, l.raw_name];

  // Pass 1: exact keys, so "milk" never loses its line to a loose "oat milk" match.
  const pending: ListItem[] = [];
  for (const item of open) {
    const q = matchKey(item.match_name || item.name);
    const exact = [...free.values()].filter((l) => labels(l).some((x) => matchKey(x) === q));
    if (exact.length === 1) {
      out.push({ itemId: item.id, receiptItemId: exact[0].id });
      free.delete(exact[0].id);
    } else if (exact.length === 0) pending.push(item);
  }
  // Pass 2: loose matching on what is left.
  for (const item of pending) {
    const hit = matchByName([...free.values()], item.match_name || item.name, labels);
    if (hit) {
      out.push({ itemId: item.id, receiptItemId: hit.id });
      free.delete(hit.id);
    }
  }
  return out;
}
