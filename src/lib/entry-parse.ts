/**
 * "Describe it" reader that runs on every keystroke, with no AI call.
 * It finds the amount (with simple sums), currency, day, place, category (#tag or a category/subcategory word),
 * card (@tag or "on/with <card>") and income/refund words, and remembers which text it used for each so the
 * box can colour it. What it can't place is left for the AI ("Ask AI to fill the gaps").
 * Several entries can go in one box: new line, ";" or "and"/"," before another amount.
 */
import { evalAmount } from "@/lib/amount-expr";
import { CURRENCY_CODES } from "@/lib/currencies";
import { parseISO, toISO, type ISODate } from "@/lib/dates";
import type { MerchantLast } from "@/lib/entry-hints";
import { MAX_PLAN_MONTHS } from "@/lib/monthly-plan";

export type FieldSource = "typed" | "memory" | "default" | "guess";
export type MarkKind = "amount" | "date" | "merchant" | "category" | "pay" | "type";
export type Mark = { start: number; end: number; kind: MarkKind };
type EntryType = "expense" | "income" | "refund";

export type ParseContext = {
  today: ISODate;
  baseCurrency: string;
  categories: { id: string; name: string; kind: "expense" | "income"; archived: boolean }[];
  subcategories: { id: string; name: string; category_id: string; archived: boolean }[];
  merchants: { id: string; name: string; default_category_id: string | null; default_subcategory_id: string | null }[];
  paymentMethods: { id: string; name: string; archived: boolean }[];
  lastByMerchant: Record<string, MerchantLast>;
  defaultPaymentId: string;
  /** most used income category, for "got paid 2400" */
  topIncomeCategory?: string;
};

export type ParsedEntry = {
  start: number;
  end: number;
  type: EntryType;
  amount: number | null;
  currency: string;
  date: ISODate;
  merchant_name: string;
  merchant_id: string | null;
  category_id: string;
  subcategory_id: string;
  payment_method_id: string;
  description: string;
  /** a monthly plan in the words: "over 6 months", "x 6 months", "/mo for 12", "in 6 emis" (kind set when the words say) */
  plan: { months: number; kind: "spread" | "emi" | null } | null;
  src: Partial<Record<"type" | "amount" | "currency" | "date" | "merchant" | "category" | "subcategory" | "pay", FieldSource>>;
};

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const SYMBOLS: Record<string, string> = { "€": "EUR", "£": "GBP", "₹": "INR", "¥": "JPY" };
const WORDS: Record<string, string> = { euro: "EUR", euros: "EUR", pound: "GBP", pounds: "GBP", rs: "INR", rupee: "INR", rupees: "INR", yen: "JPY" };
const FILLER = /\b(at|on|for|from|with|to|my|and|the|a|an|i|spent|paid|pay|bought|got|in|of)\b/gi;
const CODES = new Set(CURRENCY_CODES.map((c) => c.toLowerCase()));

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** whole word, with an optional plural ("grocery" finds "groceries", "coffees" finds "coffee") */
function wordRe(name: string): RegExp {
  const base = esc(name.toLowerCase()).replace(/ies$/, "(?:y|ies)").replace(/s$/, "s?");
  return new RegExp(`(?<![\\w])${base}(?:s|es)?(?![\\w])`);
}
const addDays = (iso: ISODate, n: number) => {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
};
const titleCase = (s: string) => s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/** "$" means the base currency when that's a dollar, else US dollars. */
function dollar(base: string) {
  return ["USD", "CAD", "AUD", "NZD", "SGD", "HKD", "MXN"].includes(base) ? base : "USD";
}

export function parseDescribe(text: string, ctx: ParseContext): { entries: ParsedEntry[]; marks: Mark[] } {
  const entries: ParsedEntry[] = [];
  const marks: Mark[] = [];
  const re = /\n|;|,\s*(?:and\s+)?(?=[$€£₹¥]?\d)|\band\s+(?=[$€£₹¥]?\d)/g;
  let last = 0;
  const chunks: [number, number][] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    chunks.push([last, m.index]);
    last = m.index + m[0].length;
  }
  chunks.push([last, text.length]);
  for (const [s, e] of chunks) {
    const part = text.slice(s, e);
    if (!part.trim()) continue;
    const r = parseOne(part, s, ctx);
    entries.push(r.entry);
    marks.push(...r.marks);
  }
  return { entries, marks };
}

function parseOne(text: string, offset: number, ctx: ParseContext): { entry: ParsedEntry; marks: Mark[] } {
  const marks: Mark[] = [];
  // matches are blanked out of `work` (same length) so later rules don't reuse them and offsets stay put
  let work = text.toLowerCase();
  const take = (re: RegExp, kind: MarkKind): RegExpExecArray | null => {
    const m = re.exec(work);
    if (!m) return null;
    const lead = m[0].length - m[0].trimStart().length;
    const start = m.index + lead;
    const end = m.index + m[0].trimEnd().length;
    marks.push({ start: offset + start, end: offset + end, kind });
    work = work.slice(0, start) + " ".repeat(end - start) + work.slice(end);
    return m;
  };

  const e: ParsedEntry = {
    start: offset,
    end: offset + text.length,
    type: "expense",
    amount: null,
    currency: ctx.baseCurrency,
    date: ctx.today,
    merchant_name: "",
    merchant_id: null,
    category_id: "",
    subcategory_id: "",
    payment_method_id: "",
    description: "",
    plan: null,
    src: {},
  };

  // type
  let m = take(/\b(got paid|paycheck|salary|income|refunded|refund|returned)\b/, "type");
  if (m) {
    e.type = /refund|return/.test(m[1]) ? "refund" : "income";
    e.src.type = "typed";
  }

  // date (before the amount, so "dec 5" isn't read as 5)
  if (take(/\b(today|tonight|this morning)\b/, "date")) {
    e.src.date = "typed";
  } else if (take(/\b(yesterday|last night)\b/, "date")) {
    e.date = addDays(ctx.today, -1);
    e.src.date = "typed";
  } else if ((m = take(/\b(\d{4})-(\d{2})-(\d{2})\b/, "date"))) {
    e.date = `${m[1]}-${m[2]}-${m[3]}`;
    e.src.date = "typed";
  } else if ((m = take(/\b(\d{1,2}) days? ago\b/, "date"))) {
    e.date = addDays(ctx.today, -Number(m[1]));
    e.src.date = "typed";
  } else if ((m = take(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s(\d{1,2})(?:st|nd|rd|th)?\b|\b(\d{1,2})(?:st|nd|rd|th)?\s(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/, "date"))) {
    const mon = MONTHS.indexOf((m[1] ?? m[4]).slice(0, 3));
    const day = Number(m[2] ?? m[3]);
    const year = Number(ctx.today.slice(0, 4));
    let iso = toISO(new Date(year, mon, day));
    if (iso > ctx.today) iso = toISO(new Date(year - 1, mon, day));
    e.date = iso;
    e.src.date = "typed";
  } else if ((m = take(/\b(?:on |last )?(sun|mon|tue|wed|thu|fri|sat)(?:day|nesday|sday|urday|rsday)?\b/, "date"))) {
    const target = WEEKDAYS.indexOf(m[1]);
    const now = parseISO(ctx.today).getDay();
    e.date = addDays(ctx.today, -((now - target + 7) % 7 || 7));
    e.src.date = "typed";
  }

  // monthly plan words, read before the amount so "553.50/mo x 6" leaves just the number. Coloured as amount.
  let perMonth = false;
  let months = 0;
  let planKind: "spread" | "emi" | null = null;
  if (take(/(?<=\d)\s?(?:\/\s?mo(?:nth)?|a month|per month|monthly)\b/, "amount")) {
    perMonth = true;
    planKind = "emi";
  }
  if ((m = take(/(?<=\d)\s?[x×*]\s?(\d{1,3})\s?(?:months?|mos?)\b/, "amount"))) {
    perMonth = true;
    planKind = "emi";
    months = Number(m[1]);
  } else if ((m = take(/\b(?:over|for|across|in)\s(\d{1,3})\s?(months?|mos?|emis?|installments?|payments?)\b/, "amount"))) {
    months = Number(m[1]);
    if (!/^mo/.test(m[2])) planKind = "emi";
  } else if ((m = take(/\b(\d{1,3})\s?(?:emis?|installments?|monthly payments)\b/, "amount"))) {
    months = Number(m[1]);
    planKind = "emi";
  } else if ((m = take(/\b(?:over|for|across)\s(\d{1,2})\s?(?:years?|yrs?)\b/, "amount"))) {
    months = Number(m[1]) * 12;
  } else if (perMonth && (m = take(/(?:^|\s)(?:[x×*]|for|over)\s?(\d{1,3})\b/, "amount"))) {
    months = Number(m[1]);
  }

  // amount, with an optional symbol before or a currency code/word after
  m = take(/(?:([$€£₹¥])\s?)?(\d[\d,]*(?:\.\d{1,2})?(?:\s?[+\-*x×]\s?\d[\d,]*(?:\.\d{1,2})?)*)/, "amount");
  if (m) {
    e.amount = evalAmount(m[2]);
    e.src.amount = "typed";
    const sym = m[1];
    if (sym) e.currency = sym === "$" ? dollar(ctx.baseCurrency) : SYMBOLS[sym];
    const mk = marks[marks.length - 1];
    const after = /^\s?([a-z]+)\b/.exec(work.slice(mk.end - offset));
    const word = after?.[1];
    const code = !word ? null : word === "dollars" || word === "bucks" ? dollar(ctx.baseCurrency) : WORDS[word] ?? (CODES.has(word) ? word.toUpperCase() : null);
    if (after && code) {
      e.currency = code;
      const end = mk.end - offset + after[0].length;
      work = work.slice(0, mk.end - offset) + " ".repeat(after[0].length) + work.slice(end);
      mk.end = offset + end;
    }
    if (e.currency !== ctx.baseCurrency) e.src.currency = "typed";
  }
  if (months >= 1 && months <= MAX_PLAN_MONTHS && e.type === "expense") {
    e.plan = { months, kind: planKind };
    if (perMonth && e.amount != null) e.amount = Math.round(e.amount * months * 100) / 100;
  }

  // card: "@amex" or "on/with/using (my) <card>"
  const pms = ctx.paymentMethods.filter((p) => !p.archived);
  for (const p of pms) {
    const words = [p.name.toLowerCase(), ...p.name.toLowerCase().split(/\s+/).filter((w) => w.length >= 3)].map(esc);
    const alt = [...new Set(words)].join("|");
    if ((m = take(new RegExp(`@(?:${alt})\\w*|\\b(?:on|with|using|by|via) (?:my |the )?(?:${alt})\\b`), "pay"))) {
      e.payment_method_id = p.id;
      e.src.pay = "typed";
      break;
    }
  }

  // explicit category: "#dining" (category or subcategory name start)
  const cats = ctx.categories.filter((c) => !c.archived);
  const subs = ctx.subcategories.filter((s) => !s.archived);
  if ((m = take(/#([\p{L}\d-]+)/u, "category"))) {
    const tag = m[1].replace(/-/g, " ");
    const sub = subs.find((s) => s.name.toLowerCase().startsWith(tag));
    const cat = cats.find((c) => c.name.toLowerCase().startsWith(tag)) ?? (sub ? cats.find((c) => c.id === sub.category_id) : undefined);
    if (cat) {
      e.category_id = cat.id;
      e.src.category = "typed";
      if (sub && sub.category_id === cat.id && !cat.name.toLowerCase().startsWith(tag)) {
        e.subcategory_id = sub.id;
        e.src.subcategory = "typed";
      }
    }
  }

  // known place: longest name first so "Trader Joe's" wins over "Joe's"
  const merchants = [...ctx.merchants].sort((a, b) => b.name.length - a.name.length);
  for (const mc of merchants) {
    if (mc.name.length < 2) continue;
    const key = esc(mc.name.toLowerCase()).replace(/'/g, "'?");
    if ((m = take(new RegExp(`(?<![\\w])${key}(?![\\w])`), "merchant"))) {
      e.merchant_name = mc.name;
      e.merchant_id = mc.id;
      e.src.merchant = "typed";
      break;
    }
  }
  // new place: "at X" / "from X" (one or two words)
  if (!e.merchant_name && (m = take(/\b(?:at|from) ([\p{L}][\p{L}'&]+(?: [\p{L}][\p{L}'&]+)?)/u, "merchant"))) {
    const start = m.index + m[0].indexOf(m[1]);
    e.merchant_name = titleCase(text.slice(start, start + m[1].length));
    e.src.merchant = "typed";
  }

  // category or subcategory named in the words ("groceries", "coffee")
  if (!e.category_id) {
    const kind = e.type === "income" ? "income" : "expense";
    const sub = subs.find((s) => cats.some((c) => c.id === s.category_id && c.kind === kind) && wordRe(s.name).test(work));
    const cat = cats.find((c) => c.kind === kind && wordRe(c.name).test(work));
    if (cat) {
      take(wordRe(cat.name), "category");
      e.category_id = cat.id;
      e.src.category = "typed";
    }
    if (sub && (!cat || sub.category_id === cat.id)) {
      take(wordRe(sub.name), "category");
      e.category_id = sub.category_id;
      e.subcategory_id = sub.id;
      e.src.category ??= "typed";
      e.src.subcategory = "typed";
    }
  }

  // what this place was last time
  const known = e.merchant_id ? ctx.merchants.find((x) => x.id === e.merchant_id) : undefined;
  if (known) {
    const last = ctx.lastByMerchant[known.id];
    const catId = known.default_category_id ?? last?.category_id ?? "";
    const subId = (known.default_category_id ? known.default_subcategory_id : last?.subcategory_id) ?? "";
    const kindOk = cats.find((c) => c.id === catId)?.kind === (e.type === "income" ? "income" : "expense");
    if (!e.category_id && catId && kindOk) {
      e.category_id = catId;
      e.src.category = "memory";
    }
    if (!e.subcategory_id && subId && e.category_id === catId) {
      e.subcategory_id = subId;
      e.src.subcategory = "memory";
    }
    if (!e.payment_method_id && last?.payment_method_id && pms.some((p) => p.id === last.payment_method_id)) {
      e.payment_method_id = last.payment_method_id;
      e.src.pay = "memory";
    }
  }
  if (e.type === "income" && !e.category_id && ctx.topIncomeCategory) {
    e.category_id = ctx.topIncomeCategory;
    e.src.category = "guess";
  }
  if (!e.payment_method_id && ctx.defaultPaymentId && e.type !== "income") {
    e.payment_method_id = ctx.defaultPaymentId;
    e.src.pay = "default";
  }

  // whatever is left is the note
  const rest = text.split("").map((c, i) => (work[i] === " " ? " " : c)).join("");
  e.description = rest.replace(FILLER, " ").replace(/[,;.!?]+/g, " ").replace(/\s+/g, " ").trim();
  return { entry: e, marks: marks.sort((a, b) => a.start - b.start) };
}
