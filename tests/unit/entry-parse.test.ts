import { describe, expect, it } from "vitest";
import { parseDescribe, type ParseContext } from "@/lib/entry-parse";

const ctx: ParseContext = {
  today: "2026-12-08", // a Tuesday
  baseCurrency: "USD",
  categories: [
    { id: "groc", name: "Groceries", kind: "expense", archived: false },
    { id: "dine", name: "Dining", kind: "expense", archived: false },
    { id: "tran", name: "Transport", kind: "expense", archived: false },
    { id: "sal", name: "Salary", kind: "income", archived: false },
  ],
  subcategories: [
    { id: "coffee", name: "Coffee", category_id: "dine", archived: false },
    { id: "lunch", name: "Lunch", category_id: "dine", archived: false },
  ],
  merchants: [
    { id: "m-kroger", name: "Kroger", default_category_id: "groc", default_subcategory_id: null },
    { id: "m-sb", name: "Starbucks", default_category_id: "dine", default_subcategory_id: "coffee" },
    { id: "m-uber", name: "Uber", default_category_id: null, default_subcategory_id: null },
  ],
  paymentMethods: [
    { id: "pm-amex", name: "Amex Gold", archived: false },
    { id: "pm-cash", name: "Cash", archived: false },
  ],
  lastByMerchant: { "m-uber": { category_id: "tran", subcategory_id: null, payment_method_id: "pm-amex", paid_by_id: null } },
  defaultPaymentId: "pm-cash",
  topIncomeCategory: "sal",
};
const one = (t: string) => parseDescribe(t, ctx).entries[0];

describe("parseDescribe", () => {
  it("reads a plain entry and fills the rest from the place", () => {
    const e = one("54.20 kroger yesterday");
    expect(e).toMatchObject({ amount: 54.2, merchant_name: "Kroger", merchant_id: "m-kroger", category_id: "groc", date: "2026-12-07", payment_method_id: "pm-cash", type: "expense" });
    expect(e.src).toMatchObject({ amount: "typed", merchant: "typed", category: "memory", date: "typed", pay: "default" });
  });
  it("does sums and finds the card", () => {
    const e = one("12+8.50 lunch at chipotle @amex");
    expect(e).toMatchObject({ amount: 20.5, merchant_name: "Chipotle", category_id: "dine", subcategory_id: "lunch", payment_method_id: "pm-amex" });
    expect(e.src.pay).toBe("typed");
  });
  it("uses the subcategory a place had", () => {
    expect(one("6.45 starbucks")).toMatchObject({ category_id: "dine", subcategory_id: "coffee" });
  });
  it("uses last time's card and category for a place without a default", () => {
    expect(one("uber 18 on friday")).toMatchObject({ amount: 18, category_id: "tran", payment_method_id: "pm-amex", date: "2026-12-04" });
  });
  it("reads currency symbols and codes", () => {
    expect(one("€30 dinner")).toMatchObject({ amount: 30, currency: "EUR" });
    expect(one("30 gbp taxi")).toMatchObject({ amount: 30, currency: "GBP" });
    expect(one("30 for taxi").currency).toBe("USD");
  });
  it("reads dates without eating the amount", () => {
    expect(one("dec 5 12.50 kroger")).toMatchObject({ amount: 12.5, date: "2026-12-05" });
    expect(one("12.50 kroger 3 days ago").date).toBe("2026-12-05");
    expect(one("12 kroger on tuesday").date).toBe("2026-12-01");
  });
  it("reads income and refunds", () => {
    expect(one("got paid 2400")).toMatchObject({ type: "income", amount: 2400, category_id: "sal", payment_method_id: "" });
    expect(one("refund 20 kroger").type).toBe("refund");
  });
  it("reads #tags and leaves the rest as a note", () => {
    const e = one("40 #dining birthday cake");
    expect(e.category_id).toBe("dine");
    expect(e.description).toBe("birthday cake");
  });
  it("names a new place from 'at X'", () => {
    const e = one("40 at book loft");
    expect(e.merchant_name).toBe("Book Loft");
    expect(e.category_id).toBe("");
  });
  it("splits several entries", () => {
    const { entries, marks } = parseDescribe("€30 dinner on saturday, 6.45 starbucks\n12 kroger", ctx);
    expect(entries.map((x) => x.amount)).toEqual([30, 6.45, 12]);
    expect(marks.every((m) => m.end > m.start)).toBe(true);
  });
  it("marks the text it used", () => {
    const text = "54.20 kroger yesterday";
    const { marks } = parseDescribe(text, ctx);
    expect(marks.map((m) => [text.slice(m.start, m.end), m.kind])).toEqual([
      ["54.20", "amount"],
      ["kroger", "merchant"],
      ["yesterday", "date"],
    ]);
  });
});
