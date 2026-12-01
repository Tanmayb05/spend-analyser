import { describe, expect, it } from "vitest";
import {
  cycleDays,
  estTotal,
  groupList,
  matchKey,
  matchReceiptLines,
  median,
  recurringItems,
  suggestionState,
  toShareText,
  type HistoryRow,
  type ListItem,
} from "@/lib/grocery";

const row = (name: string, purchased_at: string, over: Partial<HistoryRow> = {}): HistoryRow => ({
  name,
  purchased_at,
  quantity: 1,
  unit_price: 2,
  total_price: 2,
  merchant_id: "m-store",
  item_category: "Dairy",
  ...over,
});
const buys = (name: string, dates: string[], over: Partial<HistoryRow> = {}) => dates.map((d) => row(name, d, over));

const item = (over: Partial<ListItem> & { id: string; name: string }): ListItem => ({
  match_name: null,
  quantity: null,
  unit: null,
  merchant_id: null,
  est_price: null,
  checked_at: null,
  sort_order: 0,
  ...over,
});

const TODAY = "2026-11-30";
// every 14 days, last on Nov 15 -> due Nov 29 (1 day overdue)
const MILK = buys("Milk", ["2026-08-09", "2026-08-23", "2026-09-06", "2026-09-20", "2026-10-04", "2026-10-18", "2026-11-01", "2026-11-15"]);

describe("helpers", () => {
  it("median odd and even", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
  it("suggestion windows", () => {
    expect([-1, 0, 3, 4, 7, 8].map(suggestionState)).toEqual(["overdue", "due", "due", "soon", "soon", null]);
  });
  it("cycle days: median of distinct-date gaps, 30 with one date", () => {
    expect(cycleDays(["2026-11-15", "2026-11-01", "2026-11-01", "2026-10-18"])).toBe(14);
    expect(cycleDays(["2026-11-01"])).toBe(30);
    expect(cycleDays([])).toBe(30);
  });
  it("match key ignores case and punctuation", () => {
    expect(matchKey("  Oat-Milk 1L ")).toBe("oat milk 1l");
  });
});

describe("recurringItems", () => {
  it("due date = last purchase + median gap", () => {
    const [s] = recurringItems(MILK, TODAY);
    expect(s).toMatchObject({ key: "milk", medianGap: 14, due: "2026-11-29", daysUntil: -1, state: "overdue", level: 0 });
  });

  it("needs 3 of the last 4 calendar months", () => {
    // Aug, Sep, Oct: 3 months in window (Aug..Nov), median gap 31 -> due Nov 28
    expect(recurringItems(buys("Rice", ["2026-08-28", "2026-09-28", "2026-10-28"]), TODAY).map((s) => s.key)).toEqual(["rice"]);
    // Jul is outside the window: only Sep, Oct count
    expect(recurringItems(buys("Rice", ["2026-07-28", "2026-09-28", "2026-10-28"]), TODAY)).toEqual([]);
  });

  it("window crosses a year boundary", () => {
    const [s] = recurringItems(buys("Coffee", ["2026-10-12", "2026-11-12", "2026-12-12"]), "2027-01-10");
    expect(s).toMatchObject({ due: "2027-01-12", daysUntil: 2, state: "due" });
  });

  it("leaves out items not due within a week", () => {
    expect(recurringItems(buys("Soap", ["2026-09-25", "2026-10-25", "2026-11-25"]), TODAY)).toEqual([]);
  });

  it("pinned skips the 3-of-4 rule and falls back to 30 days with one purchase", () => {
    const rows = [row("Detergent", "2026-11-01")];
    expect(recurringItems(rows, TODAY)).toEqual([]);
    const [s] = recurringItems(rows, TODAY, { staples: [{ match_name: "detergent", mode: "pinned", snoozed_until: null }] });
    expect(s).toMatchObject({ medianGap: 30, due: "2026-12-01", daysUntil: 1, state: "due", pinned: true });
  });

  it("muted, snoozed and already-listed items are left out; an expired snooze is not", () => {
    expect(recurringItems(MILK, TODAY, { staples: [{ match_name: "Milk", mode: "muted", snoozed_until: null }] })).toEqual([]);
    expect(recurringItems(MILK, TODAY, { staples: [{ match_name: "milk", mode: null, snoozed_until: "2026-12-05" }] })).toEqual([]);
    expect(recurringItems(MILK, TODAY, { staples: [{ match_name: "milk", mode: null, snoozed_until: "2026-11-29" }] })).toHaveLength(1);
    expect(recurringItems(MILK, TODAY, { onList: ["MILK"] })).toEqual([]);
  });

  it("estimates price from the last unit price x median quantity", () => {
    const rows = [
      row("Eggs", "2026-09-01", { quantity: 2, unit_price: 1 }),
      row("Eggs", "2026-10-01", { quantity: 2, unit_price: 1.2 }),
      row("Eggs", "2026-11-01", { quantity: 1, unit_price: null, total_price: 1.5 }),
    ];
    expect(recurringItems(rows, TODAY)[0]).toMatchObject({ quantity: 2, estPrice: 3 });
  });

  it("several same-day lines count as one purchase date", () => {
    const rows = [...MILK, row("milk", "2026-11-15")];
    expect(recurringItems(rows, TODAY)[0].medianGap).toBe(14);
  });

  it("ignores future-dated rows and sorts most urgent first", () => {
    const rows = [...buys("Rice", ["2026-08-28", "2026-09-28", "2026-10-28"]), ...MILK, row("Milk", "2026-12-15")];
    expect(recurringItems(rows, TODAY).map((s) => s.key)).toEqual(["rice", "milk"]);
  });
});

describe("estTotal", () => {
  it("adds priced rows and counts unpriced", () => {
    const items = [{ est_price: 2.5, checked_at: null }, { est_price: null, checked_at: null }, { est_price: 1, checked_at: "2026-11-30" }];
    expect(estTotal(items)).toEqual({ total: 3.5, unpriced: 1 });
    expect(estTotal(items, { openOnly: true })).toEqual({ total: 2.5, unpriced: 1 });
  });
});

describe("groupList and share text", () => {
  const list = [
    item({ id: "1", name: "Milk", merchant_id: "m1", quantity: 2, sort_order: 1 }),
    item({ id: "2", name: "Bread", sort_order: 2 }),
    item({ id: "3", name: "Rice", merchant_id: "m1", quantity: 1.5, unit: "kg", sort_order: 3 }),
    item({ id: "4", name: "Eggs", merchant_id: "m1", checked_at: "2026-11-30T10:00:00Z", sort_order: 4 }),
    item({ id: "5", name: "Tea", merchant_id: "m-gone", sort_order: 0 }),
  ];
  const merchantName = (id: string) => ({ m1: "Costco" })[id];

  it("groups by store with Anywhere last; unknown stores fall into Anywhere", () => {
    const g = groupList(list, "store", { merchantName });
    expect(g.map((x) => [x.label, x.items.map((i) => i.id)])).toEqual([
      ["Costco", ["1", "3", "4"]],
      ["Anywhere", ["5", "2"]],
    ]);
  });

  it("groups by aisle", () => {
    const g = groupList(list, "aisle", { aisleOf: (i) => (i.name === "Milk" ? "Dairy" : null) });
    expect(g.map((x) => x.label)).toEqual(["Dairy", "Other"]);
  });

  it("share text lists open items with quantities, grouped", () => {
    expect(toShareText(groupList(list, "store", { merchantName }))).toBe(
      ["Grocery list", "", "Costco", "☐ Milk ×2", "☐ Rice 1.5 kg", "", "Anywhere", "☐ Tea", "☐ Bread"].join("\n"),
    );
  });

  it("share text without headers for one group", () => {
    expect(toShareText(groupList([list[1]], "store"))).toBe("Grocery list\n☐ Bread");
  });
});

describe("matchReceiptLines", () => {
  it("exact names win over loose ones", () => {
    const list = [item({ id: "milk", name: "Milk" }), item({ id: "oat", name: "Oat milk" })];
    const lines = [
      { id: "L1", normalized_name: "oat milk", raw_name: "OATLY OAT MLK" },
      { id: "L2", normalized_name: "milk", raw_name: "WHOLE MILK 1GAL" },
    ];
    expect(matchReceiptLines(list, lines)).toEqual([
      { itemId: "milk", receiptItemId: "L2" },
      { itemId: "oat", receiptItemId: "L1" },
    ]);
  });

  it("loose match when unique; ambiguous left unticked; ticked rows ignored", () => {
    const list = [
      item({ id: "bread", name: "Bread" }),
      item({ id: "tomato", name: "Tomatoes", match_name: "tomato" }),
      item({ id: "done", name: "Butter", checked_at: "2026-11-30" }),
    ];
    const lines = [
      { id: "L1", normalized_name: "white bread", raw_name: "WHT BREAD" },
      { id: "L2", normalized_name: "brown bread", raw_name: "BRN BREAD" },
      { id: "L3", normalized_name: "roma tomato", raw_name: "TOM ROMA" },
      { id: "L4", normalized_name: "butter", raw_name: "BUTTER" },
    ];
    expect(matchReceiptLines(list, lines)).toEqual([{ itemId: "tomato", receiptItemId: "L3" }]);
  });

  it("each line ticks one item only", () => {
    const list = [item({ id: "a", name: "Milk" }), item({ id: "b", name: "milk" })];
    expect(matchReceiptLines(list, [{ id: "L1", normalized_name: "milk", raw_name: "MILK" }])).toEqual([{ itemId: "a", receiptItemId: "L1" }]);
  });
});
