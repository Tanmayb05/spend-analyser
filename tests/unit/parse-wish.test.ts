import { describe, expect, it } from "vitest";
import { snapWait, toWishPreset } from "@/lib/ai/parse-wish";
import type { ParsedWish } from "@/lib/ai/schemas";

const base: ParsedWish = {
  name: " Headphones ",
  price: 300,
  currency: "USD",
  category: "Shopping",
  target_month: "2027-03-01",
  plan: "full",
  plan_months: null,
  wait_days: 7,
  priority: "normal",
  url: null,
  note: null,
};
const opts = { today: "2026-11-30", base: "USD", categoryId: (n: string | null) => (n === "Shopping" ? "cat-shop" : "") };

describe("snapWait", () => {
  it("snaps to the form's choices", () => {
    expect([null, 0, 1, 2, 5, 7, 14, 19, 60].map(snapWait)).toEqual([0, 0, 1, 1, 7, 7, 7, 30, 30]);
  });
});

describe("toWishPreset", () => {
  it("maps the fields the form needs", () => {
    expect(toWishPreset(base, opts)).toEqual({
      name: "Headphones",
      price: 300,
      currency: "USD",
      category_id: "cat-shop",
      priority: 2,
      target_month: "2027-03-01",
      plan_kind: null,
      plan_months: null,
      wait_days: 7,
      url: null,
      note: null,
    });
  });
  it("drops a past month, an unknown category, a bad link and a plan without months", () => {
    const p = toWishPreset({ ...base, target_month: "2026-10-01", category: "Nope", url: "javascript:alert(1)", plan: "emi", plan_months: null, priority: "high" }, opts);
    expect(p).toMatchObject({ target_month: null, category_id: undefined, url: null, plan_kind: null, priority: 1 });
  });
  it("keeps an EMI plan with months, this month, and a bad currency falls back to base", () => {
    const p = toWishPreset({ ...base, target_month: "2026-11-01", plan: "emi", plan_months: 6, currency: "usd", priority: "low" }, opts);
    expect(p).toMatchObject({ target_month: "2026-11-01", plan_kind: "emi", plan_months: 6, currency: "USD", priority: 3 });
  });
});
