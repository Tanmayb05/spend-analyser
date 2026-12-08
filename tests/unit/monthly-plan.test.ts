import { describe, expect, it } from "vitest";
import { guessPlanKind, parsePlanExpr, planKindReason } from "@/lib/monthly-plan";
import { blankValues, toSaveInput } from "@/components/transactions/entry-model";
import { parseDescribe, type ParseContext } from "@/lib/entry-parse";
import { transactionSchema } from "@/lib/validation/transaction";

describe("parsePlanExpr", () => {
  it("reads a total spread over months", () => {
    expect(parsePlanExpr("98.82 over 6")).toEqual({ total: 98.82, months: 6, perMonth: null, kind: null });
    expect(parsePlanExpr("$1,200 over 2 years")).toEqual({ total: 1200, months: 24, perMonth: null, kind: null });
    expect(parsePlanExpr("300 for 3 months")).toMatchObject({ total: 300, months: 3 });
  });
  it("reads a monthly amount as a bill", () => {
    expect(parsePlanExpr("553.50 x 6 months")).toEqual({ total: 3321, months: 6, perMonth: 553.5, kind: "emi" });
    expect(parsePlanExpr("553.50/mo for 6")).toMatchObject({ total: 3321, months: 6, kind: "emi" });
    expect(parsePlanExpr("30 a month x 12")).toMatchObject({ total: 360, months: 12 });
    expect(parsePlanExpr("900 in 6 emis")).toEqual({ total: 900, months: 6, perMonth: null, kind: "emi" });
  });
  it("leaves plain sums alone unless Monthly is on", () => {
    expect(parsePlanExpr("3x4.25")).toBeNull();
    expect(parsePlanExpr("553.50 x 6")).toBeNull();
    expect(parsePlanExpr("553.50 x 6", true)).toEqual({ total: 3321, months: 6, perMonth: 553.5, kind: null });
    expect(parsePlanExpr("3 x 4.25", true)).toBeNull();
    expect(parsePlanExpr("42")).toBeNull();
  });
  it("refuses nonsense", () => {
    expect(parsePlanExpr("0 over 6")).toBeNull();
    expect(parsePlanExpr("100 over 0")).toBeNull();
    expect(parsePlanExpr("100 over 999")).toBeNull();
    expect(parsePlanExpr("lunch")).toBeNull();
  });
});

describe("guessPlanKind", () => {
  it("uses the last plan at the place first, then the category", () => {
    expect(guessPlanKind({ categoryName: "Shopping", lastKind: "emi" })).toBe("emi");
    expect(guessPlanKind({ categoryName: "Rent & Utilities" })).toBe("emi");
    expect(guessPlanKind({ categoryName: "Education" })).toBe("emi");
    expect(guessPlanKind({ categoryName: "Subscriptions" })).toBe("emi");
    expect(guessPlanKind({ categoryName: "Shopping" })).toBe("spread");
    expect(guessPlanKind({})).toBe("spread");
  });
  it("says why", () => {
    expect(planKindReason({ categoryName: "Rent & Utilities" })).toBe("Rent & Utilities is usually a monthly bill");
    expect(planKindReason({ lastKind: "emi", place: "Spectrum" })).toBe("like last time at Spectrum");
    expect(planKindReason({ categoryName: "Shopping" })).toBeNull();
  });
});

const app = {
  people: [],
  paymentMethods: [],
  profile: { default_payment_method_id: null, default_spread_months: 6 },
  today: "2026-12-08",
  currency: "USD",
} as unknown as Parameters<typeof blankValues>[0];
const CAT = "22222222-2222-4222-8222-222222222222";

describe("toSaveInput with a plan typed in the amount", () => {
  it("saves the total and the months", () => {
    const input = toSaveInput({ ...blankValues(app), amount: "553.50 x 6 months", category_id: CAT }, { source: "manual", baseCurrency: "USD" });
    expect(input.amount).toBe("3321");
    expect(input.plan).toEqual({ kind: "emi", months: 6, start_month: "2026-12-01", installment_amount: null });
    expect(transactionSchema.safeParse(input).success).toBe(true);
  });
  it("keeps the picked kind for a total spread over months", () => {
    const input = toSaveInput({ ...blankValues(app), amount: "98.82 over 6", category_id: CAT, plan_kind: "spread" }, { source: "manual", baseCurrency: "USD" });
    expect(input).toMatchObject({ amount: "98.82", plan: { kind: "spread", months: 6 } });
  });
  it("ignores plan words on income", () => {
    const input = toSaveInput({ ...blankValues(app), type: "income", amount: "100 over 6", category_id: CAT }, { source: "manual", baseCurrency: "USD" });
    expect(input.plan).toBeNull();
  });
});

describe("Describe it reads monthly plans", () => {
  const ctx: ParseContext = {
    today: "2026-12-08",
    baseCurrency: "USD",
    categories: [{ id: "shop", name: "Shopping", kind: "expense", archived: false }],
    subcategories: [],
    merchants: [],
    paymentMethods: [],
    lastByMerchant: {},
    defaultPaymentId: "",
  };
  const one = (t: string) => parseDescribe(t, ctx).entries[0];
  it("a total over months", () => {
    expect(one("nike shoes 98.82 over 6 months")).toMatchObject({ amount: 98.82, plan: { months: 6, kind: null } });
    expect(one("laptop 1200 over 2 years")).toMatchObject({ amount: 1200, plan: { months: 24 } });
  });
  it("a monthly amount", () => {
    expect(one("rent 553.50 x 6 months")).toMatchObject({ amount: 3321, plan: { months: 6, kind: "emi" }, description: "rent" });
    expect(one("spectrum 30/mo for 12")).toMatchObject({ amount: 360, plan: { months: 12, kind: "emi" } });
    expect(one("phone 900 in 6 emis")).toMatchObject({ amount: 900, plan: { months: 6, kind: "emi" } });
  });
  it("leaves ordinary entries alone", () => {
    expect(one("3x4.25 coffee")).toMatchObject({ amount: 12.75, plan: null });
    expect(one("lunch for 2 at chipotle 30").plan).toBeNull();
  });
});

describe("buildEntryHints remembers plans per place", async () => {
  const { buildEntryHints } = await import("@/lib/entry-hints");
  it("keeps the newest plan at each merchant", () => {
    const row = { type: "expense" as const, category_id: "c", subcategory_id: null, payment_method_id: null, paid_by_id: null };
    const h = buildEntryHints([
      { ...row, merchant_id: "spectrum", spread_plans: [{ kind: "emi", months: 12 }] },
      { ...row, merchant_id: "spectrum", spread_plans: { kind: "spread", months: 3 } },
      { ...row, merchant_id: "kroger", spread_plans: [] },
    ]);
    expect(h.planByMerchant).toEqual({ spectrum: { kind: "emi", months: 12 } });
  });
});
