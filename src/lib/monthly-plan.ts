/**
 * "Monthly" plans in the add form. One feature, two kinds that only differ in when the money leaves:
 *   emi    = a monthly bill (rent, utilities, tuition, a phone plan): each payment counts when it's due
 *   spread = paid in full already (shopping): it counts a slice each month so one month doesn't spike
 * The kind is guessed (last plan at the same place, else the category) and can be flipped in one tap.
 */
import { evalAmount } from "@/lib/amount-expr";
import type { PlanKind } from "@/lib/data/types";

export const MAX_PLAN_MONTHS = 360;

/** Categories that are usually paid month by month. */
const BILL_CATEGORY = /rent|utilit|housing|subscri|educat|tuition|insur|bill|phone|internet|loan|emi\b/i;

export function guessPlanKind(o: { categoryName?: string | null; lastKind?: PlanKind | null }): PlanKind {
  if (o.lastKind) return o.lastKind;
  return o.categoryName && BILL_CATEGORY.test(o.categoryName) ? "emi" : "spread";
}

/** Why the kind was picked, for the line under the schedule. */
export function planKindReason(o: { categoryName?: string | null; lastKind?: PlanKind | null; place?: string }): string | null {
  if (o.lastKind) return o.place ? `like last time at ${o.place}` : null;
  if (o.categoryName && BILL_CATEGORY.test(o.categoryName)) return `${o.categoryName} is usually a monthly bill`;
  return null;
}

export type PlanExpr = {
  /** what the whole thing costs */
  total: number;
  months: number;
  /** set when it was typed per month ("553.50 x 6", "553.50/mo for 6") */
  perMonth: number | null;
  /** "6 emis", "in 6 payments" or a per-month amount read as a bill */
  kind: PlanKind | null;
};

const NUM = String.raw`([$€£₹¥]?\s*\d[\d,]*(?:\.\d+)?)`;
const MONTHS = String.raw`(\d{1,3})`;
const MO = String.raw`(?:mo|mos|month|months)`;
const BILLWORD = String.raw`(?:emis?|installments?|payments?)`;

const OVER = new RegExp(String.raw`^${NUM}\s*(?:over|across|for)\s*${MONTHS}\s*${MO}?$`, "i");
const IN_PAYMENTS = new RegExp(String.raw`^${NUM}\s*(?:in|over|for)?\s*${MONTHS}\s*${BILLWORD}$`, "i");
const OVER_YEARS = new RegExp(String.raw`^${NUM}\s*(?:over|across|for)\s*(\d{1,2})\s*(?:y|yr|yrs|year|years)$`, "i");
const PER_MONTH = new RegExp(String.raw`^${NUM}\s*(?:\/\s*mo(?:nth)?|a month|per month|monthly)\s*(?:[x×*]|for|over)?\s*${MONTHS}\s*${MO}?$`, "i");
const TIMES_MONTHS = new RegExp(String.raw`^${NUM}\s*[x×*]\s*${MONTHS}\s*${MO}$`, "i");
const TIMES = new RegExp(String.raw`^${NUM}\s*[x×*]\s*${MONTHS}$`, "i");

const num = (s: string) => evalAmount(s);
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Reads a monthly plan typed into the amount box:
 *   "98.82 over 6", "1200 over 2 years"  → a total, spread over the months
 *   "553.50 x 6 months", "553.50/mo for 6", "900 in 6 emis" → monthly payments
 *   "553.50 x 6" counts as a plan only when Monthly is already on (otherwise it's just a sum)
 */
export function parsePlanExpr(text: string, monthlyOn = false): PlanExpr | null {
  const t = text.trim().replace(/\s+/g, " ");
  if (!t || (!/[a-z/]/i.test(t) && !(monthlyOn && /[x×*]/i.test(t)))) return null;
  const done = (amount: number | null, months: number, per: boolean, kind: PlanKind | null): PlanExpr | null => {
    if (amount == null || !(amount > 0) || !Number.isInteger(months) || months < 1 || months > MAX_PLAN_MONTHS) return null;
    return per ? { total: round2(amount * months), months, perMonth: amount, kind } : { total: amount, months, perMonth: null, kind };
  };
  let m: RegExpExecArray | null;
  if ((m = OVER.exec(t))) return done(num(m[1]), Number(m[2]), false, null);
  if ((m = OVER_YEARS.exec(t))) return done(num(m[1]), Number(m[2]) * 12, false, null);
  if ((m = IN_PAYMENTS.exec(t))) return done(num(m[1]), Number(m[2]), false, "emi");
  if ((m = PER_MONTH.exec(t))) return done(num(m[1]), Number(m[2]), true, "emi");
  if ((m = TIMES_MONTHS.exec(t))) return done(num(m[1]), Number(m[2]), true, "emi");
  if (monthlyOn && (m = TIMES.exec(t))) return done(num(m[1]), Number(m[2]), true, null);
  return null;
}
