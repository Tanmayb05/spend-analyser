import { describe, expect, it } from "vitest";
import {
  envelopeTally,
  groupWishes,
  monthDiff,
  plannedByCategory,
  plannedMonths,
  plannedShare,
  setAside,
  skippedTotal,
  waitState,
  type Wish,
} from "@/lib/wishlist";

const wish = (over: Partial<Wish> = {}): Wish => ({
  id: "w1",
  name: "Headphones",
  price: 300,
  currency: "USD",
  category_id: "cat-tech",
  priority: 2,
  target_month: null,
  plan_kind: null,
  plan_months: null,
  wait_until: null,
  status: "wanted",
  sort_order: 0,
  created_at: "2026-11-01T10:00:00Z",
  ...over,
});

describe("monthDiff", () => {
  it("counts across a year boundary", () => {
    expect(monthDiff("2026-11-01", "2027-02-01")).toBe(3);
    expect(monthDiff("2027-02-01", "2026-11-01")).toBe(-3);
  });
});

describe("setAside", () => {
  it("splits over the months left, this month included, across a year boundary", () => {
    expect(setAside(1200, "2027-02-01", "2026-11-15")).toEqual({ monthsLeft: 4, perMonth: 300 });
  });
  it("target this month = full price now", () => {
    expect(setAside(250, "2026-11-01", "2026-11-30")).toEqual({ monthsLeft: 1, perMonth: 250 });
  });
  it("past target is overdue", () => {
    expect(setAside(250, "2026-10-01", "2026-11-02")).toEqual({ monthsLeft: 0, perMonth: null, overdue: true });
  });
  it("rounds to cents", () => {
    expect(setAside(100, "2027-01-01", "2026-11-10").perMonth).toBe(33.33);
  });
});

describe("envelopeTally", () => {
  it("one mark per month passed since adding", () => {
    expect(envelopeTally("2026-10-05T08:00:00Z", "2027-01-01", "2026-11-30")).toEqual({ total: 4, passed: 1 });
  });
  it("caps at the total once the target has passed", () => {
    expect(envelopeTally("2026-10-05", "2026-11-01", "2027-03-01")).toEqual({ total: 2, passed: 2 });
  });
  it("target before the add month still shows one mark slot", () => {
    expect(envelopeTally("2026-11-05", "2026-10-01", "2026-11-05")).toEqual({ total: 1, passed: 0 });
  });
});

describe("waitState", () => {
  it("no wait", () => expect(waitState(wish(), "2026-11-30")).toBe("none"));
  it("waiting before the date, ready on it", () => {
    expect(waitState(wish({ wait_until: "2026-12-12" }), "2026-12-11")).toBe("waiting");
    expect(waitState(wish({ wait_until: "2026-12-12" }), "2026-12-12")).toBe("ready");
  });
  it("decided items show the decision", () => {
    expect(waitState(wish({ status: "bought", wait_until: "2026-12-12" }), "2026-12-01")).toBe("bought");
    expect(waitState(wish({ status: "skipped" }), "2026-12-01")).toBe("skipped");
  });
});

describe("plannedShare", () => {
  it("pay in full lands in the target month only", () => {
    const w = wish({ target_month: "2026-12-01" });
    expect(plannedShare(w, "2026-12-01")).toBe(300);
    expect(plannedShare(w, "2026-11-01")).toBe(0);
  });
  it("EMI counts each month's share, last absorbs rounding", () => {
    const w = wish({ price: 100, target_month: "2026-12-01", plan_kind: "emi", plan_months: 3 });
    expect(["2026-12-01", "2027-01-01", "2027-02-01", "2027-03-01"].map((m) => plannedShare(w, m))).toEqual([33.33, 33.33, 33.34, 0]);
  });
  it("unplanned, priceless or decided items add nothing", () => {
    expect(plannedShare(wish(), "2026-12-01")).toBe(0);
    expect(plannedShare(wish({ target_month: "2026-12-01", price: null }), "2026-12-01")).toBe(0);
    expect(plannedShare(wish({ target_month: "2026-12-01", status: "bought" }), "2026-12-01")).toBe(0);
  });
  it("lists the months a plan touches", () => {
    expect(plannedMonths(wish({ target_month: "2026-12-01", plan_kind: "spread", plan_months: 2 }))).toEqual(["2026-12-01", "2027-01-01"]);
    expect(plannedMonths(wish())).toEqual([]);
  });
});

describe("plannedByCategory", () => {
  it("sums per category in base currency, skipping uncategorised and decided", () => {
    const items = [
      wish({ id: "a", target_month: "2026-12-01", price: 100 }),
      wish({ id: "b", target_month: "2026-12-01", price: 50, currency: "EUR" }),
      wish({ id: "c", target_month: "2026-12-01", price: 999, category_id: null }),
      wish({ id: "d", target_month: "2026-12-01", price: 999, status: "skipped" }),
      wish({ id: "e", target_month: "2026-12-01", price: 40, category_id: "cat-home" }),
    ];
    const toBase = (amount: number, cur: string) => (cur === "EUR" ? amount * 2 : amount);
    expect(Object.fromEntries(plannedByCategory(items, "2026-12-01", toBase))).toEqual({ "cat-tech": 200, "cat-home": 40 });
  });
});

describe("skippedTotal", () => {
  it("adds skipped prices only", () => {
    const items = [wish({ status: "skipped", price: 120 }), wish({ status: "skipped", price: null }), wish({ status: "bought", price: 50 }), wish({ price: 10 })];
    expect(skippedTotal(items)).toBe(120);
  });
});

describe("groupWishes", () => {
  it("planned by month then priority, wanted by priority, decided last", () => {
    const g = groupWishes([
      wish({ id: "p2", target_month: "2027-01-01", priority: 1 }),
      wish({ id: "p1b", target_month: "2026-12-01", priority: 3 }),
      wish({ id: "p1a", target_month: "2026-12-01", priority: 1 }),
      wish({ id: "w-low", priority: 3 }),
      wish({ id: "w-high", priority: 1 }),
      wish({ id: "done", status: "bought" }),
    ]);
    expect(g.planned.map((w) => w.id)).toEqual(["p1a", "p1b", "p2"]);
    expect(g.wanted.map((w) => w.id)).toEqual(["w-high", "w-low"]);
    expect(g.done.map((w) => w.id)).toEqual(["done"]);
  });
});
