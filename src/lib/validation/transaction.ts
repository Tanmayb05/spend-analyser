import { z } from "zod";
import { MAX_BIWEEKLY } from "@/lib/biweekly";

const uuid = z.string().uuid();
const optUuid = z.union([uuid, z.literal(""), z.null()]).optional().transform((v) => v || null);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");
const externalUrl = z.string().trim().max(2048, "Link is too long").refine((value) => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}, "Enter a full http:// or https:// link").transform((value) => value || null);

export const planSchema = z.union([
  z.object({ unchanged: z.literal(true) }),
  z.object({
    kind: z.enum(["spread", "emi"]),
    months: z.coerce.number().int().min(1, "At least 1 month").max(360),
    start_month: isoDate,
    installment_amount: z.coerce.number().positive().nullable().optional(),
    interest: z.coerce.number().min(0).optional().default(0),
  }),
]);

/** Income only: create `count` paychecks, one every 14 days starting on the transaction date. */
export const repeatSchema = z.object({
  kind: z.literal("biweekly"),
  count: z.coerce.number({ message: "Enter how many paychecks" }).int("Whole paychecks only").min(2, "At least 2 paychecks").max(MAX_BIWEEKLY, `At most ${MAX_BIWEEKLY} paychecks`),
});

/**
 * Expense only: who else shares the cost and how much each owes (in the transaction's currency).
 * A share names an existing person (person_id) or a new one (name; saved to People). Your share is what's left.
 */
export const splitSchema = z.object({
  method: z.enum(["equal", "amount", "percent"]),
  shares: z
    .array(
      z
        .object({
          person_id: optUuid,
          name: z.string().trim().max(60, "Name is too long").optional().default(""),
          amount: z.coerce.number({ message: "Enter a share" }).min(0, "Shares can't be negative").max(1e11),
        })
        .refine((s) => Boolean(s.person_id || s.name), { message: "Pick a person" }),
    )
    .min(1, "Add who you split it with")
    .max(30),
});

export const transactionSchema = z
  .object({
  id: optUuid,
  date: isoDate,
  type: z.enum(["expense", "income", "refund"]),
  category_id: z.string().uuid({ message: "Pick a category" }),
  subcategory_id: optUuid,
  merchant_name: z.string().trim().max(120).optional().default(""),
  description: z.string().trim().max(500).optional().default(""),
  external_url: externalUrl.optional().default(""),
  amount: z.coerce.number({ message: "Enter an amount" }).positive("Amount must be more than 0").max(1e11),
  currency: z.string().regex(/^[A-Z]{3}$/),
  fx_rate: z.coerce.number().positive().nullable().optional(),
  payment_method_id: optUuid,
  paid_by_id: optUuid,
  /** a payer who isn't in People yet (typed in the split); saved as a new person */
  paid_by_name: z.string().trim().max(60).optional().default(""),
  trip_id: optUuid,
  receipt_id: optUuid,
  notes: z.string().trim().max(2000).optional().default(""),
  source: z.enum(["manual", "text", "receipt", "voice", "import"]).optional().default("manual"),
  plan: planSchema.nullable().optional().default(null),
  repeat: repeatSchema.nullable().optional().default(null),
  split: splitSchema.nullable().optional().default(null),
  /** new expense that buys a wishlist item: the item is marked bought after the save */
  wish_id: optUuid,
  })
  .superRefine((v, ctx) => {
    if (v.wish_id && (v.id || v.type !== "expense")) ctx.addIssue({ code: "custom", path: ["wish_id"], message: "Only a new expense can buy a wishlist item" });
    if (v.split) {
      if (v.type !== "expense") ctx.addIssue({ code: "custom", path: ["split"], message: "Only expenses can be split" });
      const others = v.split.shares.reduce((s, x) => s + Math.round(x.amount * 100), 0);
      if (others > Math.round(v.amount * 100)) ctx.addIssue({ code: "custom", path: ["split"], message: "Shares add up to more than the amount" });
    }
    if (!v.repeat) return;
    if (v.type !== "income") ctx.addIssue({ code: "custom", path: ["repeat"], message: "Only income can repeat" });
    else if (v.id) ctx.addIssue({ code: "custom", path: ["repeat"], message: "Repeats apply to new transactions only" });
    else if (v.plan) ctx.addIssue({ code: "custom", path: ["repeat"], message: "Income can't be spread and repeat" });
    else if (v.trip_id) ctx.addIssue({ code: "custom", path: ["repeat"], message: "Trip transactions can't repeat" });
  });

export type TransactionInput = z.input<typeof transactionSchema>;
export type TransactionPayload = z.output<typeof transactionSchema>;
