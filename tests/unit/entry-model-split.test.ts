import { describe, expect, it } from "vitest";
import { blankValues, toSaveInput } from "@/components/transactions/entry-model";
import { transactionSchema } from "@/lib/validation/transaction";

const app = {
  people: [{ id: "11111111-1111-4111-8111-111111111111", name: "Me", is_self: true, archived: false, user_id: "u" }],
  paymentMethods: [],
  profile: { default_payment_method_id: null, default_spread_months: 6 },
  today: "2026-12-08",
  currency: "USD",
} as unknown as Parameters<typeof blankValues>[0];
const CAT = "22222222-2222-4222-8222-222222222222";
const SAM = "33333333-3333-4333-8333-333333333333";

describe("toSaveInput with a split", () => {
  it("sends the others' shares and evaluates a sum", () => {
    const v = { ...blankValues(app), amount: "60+30", category_id: CAT, split: true, split_how: "equal" as const, split_people: [{ person_id: SAM, name: "Sam", val: "" }, { person_id: "", name: "Riya", val: "" }] };
    const input = toSaveInput(v, { source: "manual", baseCurrency: "USD" });
    expect(input.amount).toBe("90");
    expect(input.split).toEqual({ method: "equal", shares: [{ person_id: SAM, name: "", amount: 30 }, { person_id: null, name: "Riya", amount: 30 }] });
    const parsed = transactionSchema.safeParse(input);
    expect(parsed.success).toBe(true);
  });
  it("leaves split off for income and when unticked", () => {
    const base = { ...blankValues(app), amount: "90", category_id: CAT, split_people: [{ person_id: SAM, name: "Sam", val: "" }] };
    expect(toSaveInput({ ...base, split: false }, { source: "manual", baseCurrency: "USD" }).split).toBeNull();
    expect(toSaveInput({ ...base, split: true, type: "income" }, { source: "manual", baseCurrency: "USD" }).split).toBeNull();
  });
  it("refuses shares over the total", () => {
    const v = { ...blankValues(app), amount: "20", category_id: CAT, split: true, split_how: "amount" as const, split_people: [{ person_id: SAM, name: "Sam", val: "25" }] };
    const parsed = transactionSchema.safeParse(toSaveInput(v, { source: "manual", baseCurrency: "USD" }));
    expect(parsed.success).toBe(false);
  });
  it("sends a payer typed as a new name", () => {
    const v = { ...blankValues(app), amount: "40", category_id: CAT, paid_by_id: "", paid_by_name: "Jordan" };
    expect(toSaveInput(v, { source: "manual", baseCurrency: "USD" }).paid_by_name).toBe("Jordan");
  });
});
