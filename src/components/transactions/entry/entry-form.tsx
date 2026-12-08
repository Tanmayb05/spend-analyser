"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AnimatePresence, m } from "motion/react";
import { ChevronDown, Copy, ExternalLink, Keyboard, Loader2, Trash2, Undo2 } from "lucide-react";
import { useAppData } from "@/components/app-data";
import { useShortcut, useShortcuts } from "@/components/shortcuts/shortcuts-provider";
import { showUndoToast } from "@/components/vendor/kokonut/undo-toast";
import { AmountPad } from "@/components/vendor/kokonut/amount-pad";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/field";
import { ShortcutHint } from "@/components/ui/kbd";
import { Segmented } from "@/components/ui/segmented";
import { categoryColor } from "@/components/charts/colors";
import { createClient } from "@/lib/supabase/client";
import { evalAmount, isMathExpr } from "@/lib/amount-expr";
import { CURRENCIES } from "@/lib/currencies";
import { POPULAR_CURRENCIES, formatMoney } from "@/lib/money";
import { formatDay, formatMonth, monthStart, parseISO, toISO } from "@/lib/dates";
import { buildSchedule, monthsForAmount } from "@/lib/installments";
import { DEFAULT_BIWEEKLY, MAX_BIWEEKLY, biweeklyDates } from "@/lib/biweekly";
import { splitShares, valuesFromShares, type SplitHow } from "@/lib/split";
import { KIND_META, type PaymentKind } from "@/lib/payment-kinds";
import { monogram } from "@/lib/monogram";
import { cn } from "@/lib/utils";
import { deleteTransactions, restoreTransactions, saveTransaction } from "@/app/(app)/transactions/actions";
import { applyPlanExpr, blankValues, toSaveInput, type FormValues } from "@/components/transactions/entry-model";
import { guessPlanKind, parsePlanExpr, planKindReason } from "@/lib/monthly-plan";
import { SectionLabel, ToggleRow, focusSection, rove, rovingKeyDown } from "./entry-ui";
import { WheelPicker, type WheelItem } from "./wheel-picker";
import { SplitSection, payerKey } from "./split-section";
import { useBudgetRoom } from "./use-budget-room";

const CURRENCY_ITEMS: WheelItem[] = [
  ...POPULAR_CURRENCIES.map((c) => CURRENCIES.find(([code]) => code === c)!).filter(Boolean),
  ...CURRENCIES.filter(([c]) => !(POPULAR_CURRENCIES as readonly string[]).includes(c)),
].map(([code, name]) => ({ key: code, main: code, sub: name }));

type Fill = { from: string; prev: Pick<FormValues, "category_id" | "subcategory_id" | "payment_method_id" | "paid_by_id" | "amount" | "spread" | "plan_kind" | "plan_months"> };

/**
 * The add/edit form. Amount first (it does sums), then Where, which fills category, subcategory, card and the
 * usual amount from last time. Every section has an Alt/⌥ shortcut, and Enter on a pick moves to the next section.
 */
export function EntryForm({ editId, preset, initialQueue, onReceipt }: { editId?: string; preset?: Record<string, string>; initialQueue?: Record<string, string>[]; onReceipt?: () => void }) {
  const app = useAppData();
  const router = useRouter();
  const { openHelp } = useShortcuts();
  const [v, setV] = useState<FormValues>(() => blankValues(app, preset));
  const [loading, setLoading] = useState(Boolean(editId));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [more, setMore] = useState(() => Boolean(v.description || v.trip_id || v.notes || v.external_url));
  const [allCats, setAllCats] = useState(false);
  const [dateOther, setDateOther] = useState(false);
  const [wheel, setWheel] = useState<"currency" | "trip" | "payer" | null>(null);
  const [combo, setCombo] = useState({ open: false, active: 0 });
  const [fill, setFill] = useState<Fill | null>(null);
  // a monthly plan's kind (bill or paid in full) follows the place and category until you pick one
  const [kindPicked, setKindPicked] = useState(() => Boolean(editId || preset?.plan_kind));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();
  const [queue, setQueue] = useState<Record<string, string>[]>(() => initialQueue ?? []);
  const [source, setSource] = useState<string>(preset?.source ?? "manual");
  const root = useRef<HTMLFormElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const curBtn = useRef<HTMLButtonElement>(null);
  const tripBtn = useRef<HTMLButtonElement>(null);
  const payerBtn = useRef<HTMLButtonElement>(null);
  const room = useBudgetRoom();
  // touch devices type the amount on our pad instead of the system keyboard
  const touch = useMediaQuery("(pointer: coarse)");
  const padRef = useRef<HTMLDivElement>(null);
  const [padOpen, setPadOpen] = useState(false);
  const leavesPad = (e: React.FocusEvent) => !(e.relatedTarget instanceof Node && (padRef.current?.contains(e.relatedTarget) || e.relatedTarget === amountRef.current));

  // move focus after the next render (a pick shows or hides the next section first)
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const name = focusNext.current;
    if (!name) return;
    focusNext.current = null;
    focusSection(root.current, name);
  });
  const go = (name: string) => {
    focusNext.current = name;
  };

  const set = <K extends keyof FormValues>(k: K, val: FormValues[K]) => setV((s) => ({ ...s, [k]: val }));
  const setPlan = <K extends keyof FormValues>(k: K, val: FormValues[K]) => setV((s) => ({ ...s, [k]: val, plan_touched: true }));

  // load the transaction being edited, with its plan and split
  useEffect(() => {
    if (!editId) return;
    const supabase = createClient();
    (async () => {
      const [{ data: t }, { data: plan }, { data: splits }] = await Promise.all([
        supabase.from("transactions").select("*, merchants(name)").eq("id", editId).single(),
        supabase.from("spread_plans").select("*").eq("transaction_id", editId).maybeSingle(),
        supabase.from("transaction_splits").select("person_id, amount, people(name)").eq("transaction_id", editId).order("created_at"),
      ]);
      if (!t) {
        toast.error("Transaction not found");
        app.closeTxnSheet();
        return;
      }
      const how = (t.split_method ?? "equal") as SplitHow;
      const shares = (splits ?? []).map((s) => Number(s.amount));
      const vals = valuesFromShares(Number(t.amount), how, shares);
      setV({
        ...blankValues(app),
        id: t.id,
        date: t.date,
        type: t.type,
        amount: String(t.amount),
        currency: t.currency,
        fx_rate: t.currency !== app.currency ? String(t.fx_rate) : "",
        category_id: t.category_id,
        subcategory_id: t.subcategory_id ?? "",
        merchant_name: (t.merchants as { name: string } | null)?.name ?? "",
        description: t.description ?? "",
        external_url: t.external_url ?? "",
        payment_method_id: t.payment_method_id ?? "",
        paid_by_id: t.paid_by_id ?? "",
        trip_id: t.trip_id ?? "",
        receipt_id: t.receipt_id ?? "",
        notes: t.notes ?? "",
        spread: Boolean(plan),
        plan_kind: plan?.kind ?? "spread",
        plan_months: String(plan?.months ?? app.profile.default_spread_months),
        plan_amount: plan?.installment_amount ? String(plan.installment_amount) : "",
        plan_start: (plan?.start_month ?? t.date).slice(0, 7),
        plan_touched: false,
        repeat: false,
        repeat_count: String(DEFAULT_BIWEEKLY),
        split: Boolean(splits?.length),
        split_how: how,
        split_people: (splits ?? []).map((s, i) => ({ person_id: s.person_id, name: (s.people as { name: string } | null)?.name ?? "Someone", val: vals[i] })),
      });
      setMore(Boolean(t.trip_id || t.notes || t.description || t.external_url || splits?.length));
      setLoading(false);
    })();
  }, [editId, app]);

  const kind = v.type === "income" ? "income" : "expense";
  const categories = useMemo(() => app.categories.filter((c) => c.kind === kind && (!c.archived || c.id === v.category_id)), [app.categories, kind, v.category_id]);
  const subcategories = useMemo(
    () => app.subcategories.filter((s) => s.category_id === v.category_id && (!s.archived || s.id === v.subcategory_id)),
    [app.subcategories, v.category_id, v.subcategory_id],
  );

  // the amount box also takes a monthly plan: "98.82 over 6", "553.50 x 6 months"
  const planExpr = v.type === "expense" ? parsePlanExpr(v.amount, v.spread) : null;
  const amount = planExpr ? planExpr.total : evalAmount(v.amount);
  const math = (planExpr != null || isMathExpr(v.amount)) && amount != null;
  const foreign = v.currency !== app.currency;
  const fx = foreign ? Number(v.fx_rate) || null : 1;
  const baseTotal = amount != null && fx ? amount * fx : (amount ?? 0);
  const shares = v.type === "expense" && v.split ? splitShares(amount ?? 0, v.split_how, v.split_people) : null;
  const myBase = shares && fx ? shares.me * fx : baseTotal;
  const linkHref = safeHttpUrl(v.external_url);
  const self = app.people.find((p) => p.is_self);
  const selfId = self?.id ?? "";

  const planMonths = planExpr ? planExpr.months : Number(v.plan_months);
  const schedule = v.spread || planExpr
    ? buildSchedule({
        total: baseTotal,
        months: planMonths,
        startMonth: `${v.plan_start}-01`,
        dayOfMonth: Number(v.date.slice(8, 10)) || 1,
        installmentAmount: planExpr ? null : Number(v.plan_amount) || null,
      })
    : [];

  // Monthly: a bill or paid in full. Guessed from the last plan at this place, else the category, until picked
  const placeId = app.merchants.find((x) => x.name_key === v.merchant_name.trim().toLowerCase())?.id;
  const lastPlan = placeId ? app.entryHints.planByMerchant[placeId] : undefined;
  const kindHint = { categoryName: app.maps.category.get(v.category_id)?.name, lastKind: lastPlan?.kind, place: v.merchant_name.trim() };
  const planKind = kindPicked ? v.plan_kind : (planExpr?.kind ?? guessPlanKind(kindHint));
  const kindReason = kindPicked || planExpr?.kind ? null : planKindReason(kindHint);
  const pickKind = (k: FormValues["plan_kind"]) => {
    setKindPicked(true);
    setPlan("plan_kind", k);
  };
  /** Writes a plan typed in the amount box into the Monthly fields (on Enter, leaving the box, or saving). */
  const commitAmount = () => {
    if (planExpr) {
      if (planExpr.kind) setKindPicked(true);
      setV((s) => applyPlanExpr(s, planExpr));
    } else if (math && amount != null) set("amount", String(amount));
  };

  // what the first month counts toward your budget: your share of the first installment when the cost is split
  const shareRatio = baseTotal > 0 ? myBase / baseTotal : 1;
  const firstMonth = schedule[0] ? Math.round(schedule[0].amount * shareRatio * 100) / 100 : 0;

  const repeating = !editId && v.type === "income" && v.repeat;
  const paychecks = (() => {
    const n = Number(v.repeat_count);
    return repeating && Number.isInteger(n) && n >= 2 && n <= MAX_BIWEEKLY ? biweeklyDates(v.date, n) : [];
  })();

  // categories: recently used first, then most used, then the rest
  const orderedCats = useMemo(() => {
    const byId = (ids: string[]) => ids.map((id) => categories.find((c) => c.id === id)).filter((c): c is (typeof categories)[number] => Boolean(c));
    return [...new Set([...byId(app.entryHints.recentCategories[kind]), ...byId(app.entryHints.topCategories[kind]), ...categories])];
  }, [app.entryHints, categories, kind]);
  const CAT_TILES = 8;
  const shownCats = useMemo(() => {
    if (allCats || orderedCats.length <= CAT_TILES + 1) return orderedCats;
    const top = orderedCats.slice(0, CAT_TILES);
    const sel = orderedCats.find((c) => c.id === v.category_id);
    return sel && !top.includes(sel) ? [...top.slice(0, CAT_TILES - 1), sel] : top;
  }, [orderedCats, allCats, v.category_id]);

  // Where: places matching what's typed, most used first
  const { merchants, entryHints } = app;
  const matches = useMemo(() => {
    const q = v.merchant_name.trim().toLowerCase();
    const rank = new Map<string, number>();
    entryHints.recentMerchants.forEach((id, i) => rank.set(id, i));
    const uses = (id: string) => entryHints.usualByMerchant[id]?.count ?? 0;
    return merchants
      .filter((x) => (!q ? rank.has(x.id) : x.name.toLowerCase().includes(q) && x.name.toLowerCase() !== q))
      .sort((a, b) => (q ? uses(b.id) - uses(a.id) : rank.get(a.id)! - rank.get(b.id)!) || a.name.localeCompare(b.name))
      .slice(0, 6);
  }, [v.merchant_name, merchants, entryHints]);

  const days = useMemo(() => {
    const t = parseISO(app.today);
    return Array.from({ length: 5 }, (_, n) => {
      const d = new Date(t);
      d.setDate(t.getDate() - n);
      return toISO(d);
    });
  }, [app.today]);
  const otherDate = !days.includes(v.date);
  const dayLabel = (iso: string, n: number) => (n === 0 ? "Today" : n === 1 ? "Yesterday" : `${parseISO(iso).toLocaleDateString("en-US", { weekday: "short" })} ${parseISO(iso).getDate()}`);

  const pays = app.paymentMethods.filter((p) => !p.archived || p.id === v.payment_method_id);
  const trips = app.trips;
  const trip = app.maps.trip.get(v.trip_id);
  const tripCover = !v.trip_id ? trips.find((t) => t.start_date && t.end_date && v.date >= t.start_date && v.date <= t.end_date) : undefined;
  const payer = payerKey(v, selfId);
  const payerName = payer === "" ? "you" : (app.maps.person.get(payer)?.name ?? v.paid_by_name);

  /** Picking a known place fills what you used last time: category, subcategory, card, who paid, and the usual amount. */
  function pickMerchant(name: string) {
    const mc = app.merchants.find((x) => x.name_key === name.trim().toLowerCase());
    const last = mc ? app.entryHints.lastByMerchant[mc.id] : undefined;
    const usual = mc ? app.entryHints.usualByMerchant[mc.id] : undefined;
    const catId = mc?.default_category_id ?? last?.category_id ?? null;
    const catOk = catId && app.maps.category.get(catId)?.kind === kind;
    const subId = mc?.default_category_id ? mc.default_subcategory_id : last?.subcategory_id;
    const pay = last?.payment_method_id ? app.paymentMethods.find((p) => p.id === last.payment_method_id && !p.archived) : undefined;
    const who = last?.paid_by_id ? app.people.find((p) => p.id === last.paid_by_id && !p.archived) : undefined;
    // a place you set up as monthly last time (rent, a phone plan) turns Monthly on again, for as many months
    const plan = mc && v.type === "expense" && !v.spread && !editId ? app.entryHints.planByMerchant[mc.id] : undefined;
    const next: FormValues = {
      ...v,
      merchant_name: mc?.name ?? name,
      ...(mc && catOk ? { category_id: catId, subcategory_id: subId ?? "" } : {}),
      ...(mc && pay ? { payment_method_id: pay.id } : {}),
      ...(mc && who && !v.split ? { paid_by_id: who.id, paid_by_name: "" } : {}),
      ...(usual && !v.amount && usual.currency === v.currency && v.type === "expense" ? { amount: String(usual.amount) } : {}),
      ...(plan ? { spread: true, plan_months: String(plan.months), plan_amount: "", plan_touched: true } : {}),
    };
    const filled = mc && (catOk || pay || usual || plan);
    setFill(
      filled
        ? { from: mc.name, prev: { category_id: v.category_id, subcategory_id: v.subcategory_id, payment_method_id: v.payment_method_id, paid_by_id: v.paid_by_id, amount: v.amount, spread: v.spread, plan_kind: v.plan_kind, plan_months: v.plan_months } }
        : null,
    );
    setV(next);
    setCombo({ open: false, active: 0 });
    const subs = app.subcategories.filter((s) => s.category_id === next.category_id && !s.archived);
    go(!next.category_id ? "cats" : subs.length && !next.subcategory_id ? "subs" : "days");
  }

  function setType(t: FormValues["type"]) {
    setV((s) => (s.type === t ? s : { ...s, type: t, category_id: "", subcategory_id: "" }));
    go("amount");
  }

  function pickCategory(id: string) {
    const same = v.category_id === id;
    setV((s) => ({ ...s, category_id: same ? "" : id, subcategory_id: "" }));
    const hasSubs = app.subcategories.some((s) => s.category_id === id && !s.archived);
    go(!same && hasSubs ? "subs" : "days");
  }

  function submit(e?: React.FormEvent, again = false) {
    e?.preventDefault();
    if (pending) return;
    setErrors({});
    startTransition(async () => {
      const res = await saveTransaction(toSaveInput({ ...v, plan_kind: planKind }, { editId, source, baseCurrency: app.currency }));
      if (!res.ok) {
        setErrors(res.fields ?? {});
        toast.error(res.error);
        return;
      }
      const owed =
        shares && !shares.over
          ? payer === ""
            ? ` · ${v.split_people.map((p, i) => `${p.name} owes you ${formatMoney(shares.others[i], v.currency)}`).join(", ")}`
            : ` · you owe ${payerName} ${formatMoney(shares.me, v.currency)}`
          : "";
      toast.success(editId ? "Saved" : res.data.created > 1 ? `${res.data.created} paychecks added` : v.wish_id ? "Added and marked bought" : `Added${owed}`);
      router.refresh();
      if (queue.length) {
        const [first, ...rest] = queue;
        setV(blankValues(app, first));
        setKindPicked(Boolean(first.plan_kind));
        setSource(first.source ?? "text");
        setQueue(rest);
        setFill(null);
        setMore(Boolean(first.description || first.trip_id || first.notes));
        go("amount");
        return;
      }
      if (again) {
        // keep what repeats between entries (type, date, currency, card, payer, trip); clear the rest
        setV({ ...blankValues(app), type: v.type, date: v.date, currency: v.currency, payment_method_id: v.payment_method_id, paid_by_id: v.split ? selfId : v.paid_by_id, trip_id: v.trip_id });
        setSource("manual");
        setKindPicked(false);
        setFill(null);
        setMore(Boolean(v.trip_id));
        setDateOther(false);
        go("amount");
        return;
      }
      app.closeTxnSheet();
    });
  }

  function remove() {
    if (!editId) return;
    if (!confirmDelete) return setConfirmDelete(true);
    startTransition(async () => {
      const res = await deleteTransactions([editId]);
      if (!res.ok) return void toast.error(res.error);
      app.closeTxnSheet();
      router.refresh();
      showUndoToast("Deleted", async () => {
        const r = await restoreTransactions(res.data);
        if (r.ok) router.refresh();
        else toast.error(r.error);
      });
    });
  }

  function duplicate() {
    app.openTxnSheet({
      preset: {
        type: v.type,
        amount: v.amount,
        currency: v.currency,
        category_id: v.category_id,
        subcategory_id: v.subcategory_id,
        merchant_name: v.merchant_name,
        description: v.description,
        external_url: v.external_url,
        payment_method_id: v.payment_method_id,
        paid_by_id: v.paid_by_id,
        trip_id: v.trip_id,
      },
    });
  }

  // shortcuts (Alt/⌥ + letter; shown beside each section on desktop)
  const ready = !loading;
  useShortcut("entry.expense", () => setType("expense"), ready);
  useShortcut("entry.income", () => setType("income"), ready);
  useShortcut("entry.refund", () => setType("refund"), ready);
  useShortcut("entry.amount", () => focusSection(root.current, "amount"), ready);
  useShortcut("entry.currency", () => setWheel("currency"), ready);
  useShortcut("entry.where", () => focusSection(root.current, "where"), ready);
  useShortcut("entry.category", () => focusSection(root.current, "cats"), ready);
  useShortcut("entry.subcategory", () => focusSection(root.current, subcategories.length ? "subs" : "cats"), ready);
  useShortcut("entry.when", () => focusSection(root.current, "days"), ready);
  useShortcut("entry.paidWith", () => focusSection(root.current, "pays"), ready);
  useShortcut(
    "entry.spread",
    () => {
      if (v.type === "expense") setPlan("spread", !v.spread);
      else if (v.type === "income" && !editId) set("repeat", !v.repeat);
      else return;
      go("plan");
    },
    ready,
  );
  useShortcut(
    "entry.more",
    () => {
      setMore(true);
      go(v.type === "expense" ? "split" : "note");
    },
    ready,
  );
  useShortcut("entry.save", () => submit(), ready);
  useShortcut("entry.again", () => (editId || queue.length ? submit() : submit(undefined, true)), ready);
  useShortcut("entry.receipt", () => onReceipt?.(), ready && !editId && Boolean(onReceipt) && app.aiReady);

  if (loading)
    return (
      <p role="status" className="flex h-40 items-center justify-center gap-2 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" /> Loading transaction
      </p>
    );

  const cat = app.maps.category.get(v.category_id);
  const sub = app.maps.subcategory.get(v.subcategory_id);
  const pm = app.maps.payment.get(v.payment_method_id);
  const canSave = amount != null && amount > 0 && Boolean(v.category_id) && !shares?.over;
  const catRoom = v.type === "expense" ? room(v.category_id) : null;

  return (
    <form ref={root} onSubmit={submit} className="space-y-6" noValidate>
      {queue.length ? <p className="rounded-inset border border-border bg-surface-2 px-4 py-2 text-sm text-text">{queue.length} more after this one</p> : null}
      {v.wish_id && !editId ? <p className="rounded-inset border border-border bg-surface-2 px-4 py-2 text-sm text-muted">From your wishlist. Saving marks it bought</p> : null}

      <Segmented
        ariaLabel="Type"
        className="w-full [&>button]:flex-1"
        value={v.type}
        onChange={setType}
        options={[
          { value: "expense", label: <LabelWithKey id="entry.expense">Expense</LabelWithKey> },
          { value: "income", label: <LabelWithKey id="entry.income">Income</LabelWithKey> },
          { value: "refund", label: <LabelWithKey id="entry.refund">Refund</LabelWithKey> },
        ]}
      />

      {/* Amount: the hero. Takes sums like 24.99+3.50 */}
      <div>
        <SectionLabel htmlFor="amount" shortcut="entry.amount" hint={math ? undefined : v.type === "expense" ? "sums like 12+8.50, or 99 over 6" : "sums work, like 12+8.50"}>
          Amount
        </SectionLabel>
        <div className="flex items-stretch gap-2">
          <div className="relative">
            <button
              ref={curBtn}
              type="button"
              aria-label={`Currency ${v.currency}`}
              aria-haspopup="listbox"
              aria-expanded={wheel === "currency"}
              onClick={() => setWheel("currency")}
              className="flex h-16 w-24 items-center justify-center gap-1 rounded-control border border-border bg-surface-2 text-lg font-medium transition-colors hover:bg-surface-3"
            >
              <span className="tabular-nums">{v.currency}</span>
              <ChevronDown size={16} className="text-muted" />
            </button>
            {wheel === "currency" ? (
              <WheelPicker
                label="Currency"
                codeColumn
                items={CURRENCY_ITEMS}
                value={v.currency}
                onPick={(c) => {
                  setV((s) => ({ ...s, currency: c, fx_rate: c === s.currency ? s.fx_rate : "" }));
                  setWheel(null);
                  go("amount");
                }}
                onCancel={() => {
                  setWheel(null);
                  curBtn.current?.focus();
                }}
              />
            ) : null}
          </div>
          <input
            id="amount"
            data-section="amount"
            ref={amountRef}
            aria-label="Amount"
            inputMode={touch ? "none" : "decimal"}
            autoComplete="off"
            onFocus={() => touch && setPadOpen(true)}
            onBlur={(e) => {
              if (leavesPad(e)) setPadOpen(false);
              commitAmount();
            }}
            placeholder="0.00"
            autoFocus={!editId}
            value={v.amount}
            onChange={(e) => set("amount", e.target.value.replace(/[^0-9a-z.,+\-*/×÷() ]/gi, ""))}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.metaKey || e.ctrlKey) return;
              e.preventDefault();
              commitAmount();
              go("where");
              setCombo({ open: true, active: 0 });
            }}
            className={cn(
              "money num-lg h-16 min-w-0 flex-1 rounded-control border bg-surface-2 px-4 text-right text-3xl font-medium outline-none transition-colors placeholder:text-faint focus:border-accent",
              errors.amount ? "border-bad" : "border-border",
            )}
          />
        </div>
        {math ? (
          <p className="mt-2 text-right text-sm text-muted">
            = <span className="money text-text">{formatMoney(amount!, v.currency)}</span>
            {planExpr ? (
              <>
                {" "}
                · {planExpr.perMonth ? <span className="money">{formatMoney(planExpr.perMonth, v.currency)}</span> : "split"} {planExpr.perMonth ? "a month for" : "over"} {planExpr.months} months
              </>
            ) : null}
            <span className="text-faint"> · Enter keeps it</span>
          </p>
        ) : null}
        {errors.amount ? <p className="mt-1 text-sm text-bad">{errors.amount}</p> : null}
        <AnimatePresence initial={false}>
          {touch && padOpen ? (
            <m.div key="pad" ref={padRef} className="overflow-hidden" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} onBlur={(e) => leavesPad(e) && setPadOpen(false)}>
              <AmountPad className="pt-2" value={v.amount} onChange={(x) => set("amount", x)} onDone={() => amountRef.current?.blur()} target={amountRef} />
            </m.div>
          ) : null}
        </AnimatePresence>
        {foreign ? (
          <div className="mt-3 flex items-center gap-2 text-sm text-muted">
            <span>1 {v.currency} =</span>
            <Input aria-label="Exchange rate" inputMode="decimal" type="number" step="any" placeholder="auto" value={v.fx_rate} onChange={(e) => set("fx_rate", e.target.value)} className="h-9 w-28 text-sm" />
            <span>{app.currency}</span>
            {Number(v.fx_rate) > 0 && amount ? <span className="money ml-auto">≈ {formatMoney(baseTotal, app.currency)}</span> : <span className="ml-auto text-xs">Blank uses that day&apos;s rate</span>}
          </div>
        ) : null}
      </div>

      {/* Where: picking a place fills the rest from last time */}
      <div className="relative">
        <SectionLabel htmlFor="merchant" shortcut="entry.where" hint="fills the rest from last time">
          {v.type === "income" ? "From" : "Where"}
        </SectionLabel>
        <input
          id="merchant"
          data-section="where"
          role="combobox"
          aria-expanded={combo.open && matches.length > 0}
          aria-controls="merchant-list"
          aria-autocomplete="list"
          aria-activedescendant={combo.open && matches[combo.active] ? `merchant-opt-${combo.active}` : undefined}
          autoComplete="off"
          placeholder={v.type === "income" ? "e.g. Acme Corp" : "e.g. Kroger"}
          value={v.merchant_name}
          maxLength={120}
          onFocus={() => setCombo({ open: true, active: 0 })}
          onBlur={() => setTimeout(() => setCombo((c) => ({ ...c, open: false })), 120)}
          onChange={(e) => {
            set("merchant_name", e.target.value);
            setFill(null);
            setCombo({ open: true, active: 0 });
          }}
          onKeyDown={(e) => {
            const open = combo.open && matches.length > 0;
            if (e.key === "ArrowDown" && open) {
              e.preventDefault();
              setCombo((c) => ({ ...c, active: Math.min(matches.length - 1, c.active + 1) }));
            } else if (e.key === "ArrowUp" && open) {
              e.preventDefault();
              setCombo((c) => ({ ...c, active: Math.max(0, c.active - 1) }));
            } else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              if (open && matches[combo.active]) pickMerchant(matches[combo.active].name);
              else if (v.merchant_name.trim()) pickMerchant(v.merchant_name);
              else go(v.category_id ? "days" : "cats");
            } else if (e.key === "Escape" && open) {
              e.preventDefault();
              e.stopPropagation();
              setCombo((c) => ({ ...c, open: false }));
            }
          }}
          className="h-12 w-full rounded-control border border-border bg-surface-2 px-4 text-base outline-none transition-[border-color,box-shadow] placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/30"
        />
        {combo.open && matches.length ? (
          <ul id="merchant-list" role="listbox" aria-label="Places" className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-card border border-border bg-surface p-1 shadow-pop">
            {matches.map((mc, i) => {
              const c = app.maps.category.get(mc.default_category_id ?? app.entryHints.lastByMerchant[mc.id]?.category_id ?? "");
              const usual = app.entryHints.usualByMerchant[mc.id];
              return (
                <li
                  key={mc.id}
                  id={`merchant-opt-${i}`}
                  role="option"
                  aria-selected={i === combo.active}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    pickMerchant(mc.name);
                  }}
                  onPointerEnter={() => setCombo((s) => ({ ...s, active: i }))}
                  className={cn("flex cursor-pointer items-center gap-3 rounded-control px-2 py-2", i === combo.active && "bg-surface-3")}
                >
                  <Tile text={monogram(mc.name)} color={categoryColor(c)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{mc.name}</span>
                    <span className="block truncate text-xs text-muted">{c?.name ?? "No usual category"}{usual?.count ? ` · ${usual.count}×` : ""}</span>
                  </span>
                  {usual ? <span className="money text-sm text-muted">{formatMoney(usual.amount, usual.currency)}</span> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {fill ? (
          <p className="mt-2 flex items-center gap-2 text-xs text-muted">
            Filled from last time at {fill.from}
            <button
              type="button"
              onClick={() => {
                setV((s) => ({ ...s, ...fill.prev }));
                setFill(null);
              }}
              className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
            >
              <Undo2 size={14} /> Undo
            </button>
          </p>
        ) : null}
      </div>

      {/* Category tiles with what's left of this month's budget */}
      <div>
        <SectionLabel id="cats-label" shortcut="entry.category" hint={v.type === "expense" ? "left this month" : undefined}>
          Category
        </SectionLabel>
        <div role="radiogroup" aria-labelledby="cats-label" data-section="cats" onKeyDown={(e) => rovingKeyDown(e, true)} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {shownCats.map((c, i) => {
            const r = v.type === "expense" ? room(c.id) : null;
            const selected = v.category_id === c.id;
            return (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={selected}
                data-roving-item
                tabIndex={rove(selected, i === 0, Boolean(v.category_id) && shownCats.some((x) => x.id === v.category_id))}
                onClick={() => pickCategory(c.id)}
                className={cn(
                  "flex min-h-14 flex-col justify-between gap-1.5 rounded-control border px-3 py-2 text-left transition-colors",
                  selected ? "border-accent bg-accent/15" : "border-border bg-surface-2 hover:bg-surface-3",
                )}
              >
                <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: categoryColor(c) }} />
                  <span className="truncate">{c.name}</span>
                </span>
                {r ? (
                  <span className="block">
                    <span className="block h-1 overflow-hidden rounded-full bg-surface-3">
                      <span className={cn("block h-full rounded-full", r.left < 0 ? "bg-bad" : r.spent / r.budget >= 0.8 ? "bg-warn" : "bg-good")} style={{ width: `${Math.min(100, (r.spent / r.budget) * 100)}%` }} />
                    </span>
                    <span className={cn("money mt-1 block text-xs", r.left < 0 ? "text-bad" : "text-muted")}>{r.left < 0 ? `${formatMoney(-r.left, app.currency)} over` : `${formatMoney(r.left, app.currency)} left`}</span>
                  </span>
                ) : (
                  <span className="text-xs text-faint">{v.type === "expense" ? "No budget" : " "}</span>
                )}
              </button>
            );
          })}
          {orderedCats.length > shownCats.length || allCats ? (
            <button
              type="button"
              data-roving-item
              tabIndex={-1}
              onClick={() => setAllCats((a) => !a)}
              className="flex min-h-14 items-center justify-center rounded-control border border-dashed border-border text-sm text-muted transition-colors hover:bg-surface-3 hover:text-text"
            >
              {allCats ? "Fewer" : `All ${orderedCats.length}`}
            </button>
          ) : null}
        </div>
        {errors.category_id ? <p className="mt-2 text-sm text-bad">{errors.category_id}</p> : null}
        {subcategories.length ? (
          <div className="mt-3">
            <SectionLabel id="subs-label" shortcut="entry.subcategory" hint="optional">
              {cat?.name} subcategory
            </SectionLabel>
            <div role="radiogroup" aria-labelledby="subs-label" data-section="subs" onKeyDown={(e) => rovingKeyDown(e)} className="flex flex-wrap gap-2">
              {subcategories.map((sc, i) => {
                const selected = v.subcategory_id === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-roving-item
                    tabIndex={rove(selected, i === 0, Boolean(v.subcategory_id))}
                    onClick={() => {
                      set("subcategory_id", selected ? "" : sc.id);
                      go("days");
                    }}
                    className={cn("h-9 rounded-control border px-3 text-sm transition-colors", selected ? "border-accent bg-accent/15 text-text" : "border-border bg-surface-2 text-muted hover:bg-surface-3 hover:text-text")}
                  >
                    {sc.name}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      {/* When: today and the four days before, then any date */}
      <div>
        <SectionLabel id="days-label" shortcut="entry.when">When</SectionLabel>
        <div role="radiogroup" aria-labelledby="days-label" data-section="days" onKeyDown={(e) => rovingKeyDown(e)} className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {days.map((d, n) => {
            const selected = v.date === d && !dateOther;
            return (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={selected}
                data-roving-item
                tabIndex={rove(selected, n === 0, !otherDate && !dateOther)}
                onClick={() => {
                  set("date", d);
                  setDateOther(false);
                  go("pays");
                }}
                className={cn("h-10 rounded-control border px-2 text-sm transition-colors", selected ? "border-accent bg-accent/15 text-text" : "border-border bg-surface-2 text-muted hover:bg-surface-3 hover:text-text")}
              >
                {dayLabel(d, n)}
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={otherDate || dateOther}
            data-roving-item
            tabIndex={otherDate || dateOther ? 0 : -1}
            onClick={() => {
              setDateOther(true);
              go("date");
            }}
            className={cn("h-10 truncate rounded-control border px-2 text-sm transition-colors", otherDate || dateOther ? "border-accent bg-accent/15 text-text" : "border-dashed border-border text-muted hover:bg-surface-3 hover:text-text")}
          >
            {otherDate ? parseISO(v.date).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "Other"}
          </button>
        </div>
        {dateOther || otherDate ? (
          <Input data-section="date" aria-label="Date" type="date" className="mt-2" value={v.date} onChange={(e) => e.target.value && set("date", e.target.value)} />
        ) : null}
        {errors.date ? <p className="mt-2 text-sm text-bad">{errors.date}</p> : null}
      </div>

      {/* Paid with: card tiles; Paid by for when someone else paid */}
      <div>
        <SectionLabel id="pays-label" shortcut="entry.paidWith">Paid with</SectionLabel>
        <div role="radiogroup" aria-labelledby="pays-label" data-section="pays" onKeyDown={(e) => rovingKeyDown(e)} className="scrollbar-none -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {pays.map((p, i) => {
            const selected = v.payment_method_id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={selected}
                data-roving-item
                tabIndex={rove(selected, i === 0, Boolean(v.payment_method_id))}
                onClick={() => {
                  set("payment_method_id", selected ? "" : p.id);
                  go(v.type === "refund" || (v.type === "income" && editId) ? "save" : "plan");
                }}
                className={cn("flex min-w-32 shrink-0 flex-col gap-2 rounded-control border px-3 py-2 text-left transition-colors", selected ? "border-accent bg-accent/15" : "border-border bg-surface-2 hover:bg-surface-3")}
              >
                <span aria-hidden className="h-1 w-6 rounded-full" style={{ background: categoryColor(p) }} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-muted">{KIND_META[p.kind as PaymentKind]?.label ?? "Other"}</span>
                </span>
              </button>
            );
          })}
        </div>
        {!v.split ? (
          <div className="relative mt-2">
            <button
              ref={payerBtn}
              type="button"
              aria-haspopup="listbox"
              aria-expanded={wheel === "payer"}
              onClick={() => setWheel("payer")}
              className="inline-flex items-center gap-1 text-sm text-muted transition-colors hover:text-text"
            >
              Paid by <span className="font-medium text-text">{payerName}</span>
              <ChevronDown size={16} />
            </button>
            {wheel === "payer" ? (
              <WheelPicker
                label="Paid by"
                value={payer}
                items={[{ key: "", main: "You" }, ...app.people.filter((p) => !p.is_self && (!p.archived || p.id === v.paid_by_id)).map((p) => ({ key: p.id, main: p.name }))]}
                onPick={(k) => {
                  setV((s) => ({ ...s, paid_by_id: k || selfId, paid_by_name: "" }));
                  setWheel(null);
                  payerBtn.current?.focus();
                }}
                onCancel={() => {
                  setWheel(null);
                  payerBtn.current?.focus();
                }}
              />
            ) : null}
            {payer !== "" ? <span className="ml-2 text-xs text-faint">You&apos;ll owe them this</span> : null}
          </div>
        ) : null}
      </div>

      {/* Spread (expense) / bi-weekly paychecks (new income): a direct toggle, details when on */}
      {v.type === "expense" ? (
        <div className="rounded-card border border-border bg-surface-2 p-compact" data-section="plan">
          <ToggleRow
            id="spread-on"
            checked={v.spread || planExpr != null}
            onChange={(on) => setPlan("spread", on)}
            title="Monthly"
            detail="A bill you pay each month, or a purchase counted a slice at a time"
            shortcut="entry.spread"
          />
          {v.spread || planExpr ? (
            <div className="mt-4 space-y-4">
              <div className="flex flex-wrap gap-2">
                {[3, 6, 12, 24].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={planMonths === n && !v.plan_amount}
                    onClick={() => setV((s) => ({ ...s, plan_months: String(n), plan_amount: "", plan_touched: true }))}
                    className={cn("h-9 rounded-control border px-3 text-sm transition-colors", planMonths === n && !v.plan_amount ? "border-accent bg-accent/15 text-text" : "border-border bg-surface text-muted hover:bg-surface-3 hover:text-text")}
                  >
                    {n} months
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-3">
                <MiniField label="Months" htmlFor="pm">
                  <Input id="pm" type="number" inputMode="numeric" min={1} max={360} value={planExpr ? String(planExpr.months) : v.plan_months} onChange={(e) => setV((s) => ({ ...s, plan_months: e.target.value, plan_amount: "", plan_touched: true }))} className="h-10 bg-surface px-3" />
                </MiniField>
                <MiniField label="Per month" htmlFor="pa">
                  <Input
                    id="pa"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    placeholder={schedule[0] ? String(schedule[0].amount) : "auto"}
                    value={v.plan_amount}
                    onChange={(e) => {
                      const per = Number(e.target.value);
                      const months = monthsForAmount(baseTotal, per);
                      setV((s) => ({ ...s, plan_amount: e.target.value, plan_months: months ? String(months) : s.plan_months, plan_touched: true }));
                    }}
                    className="money h-10 bg-surface px-3"
                  />
                </MiniField>
                <MiniField label={planKind === "emi" ? "First payment" : "Starts"} htmlFor="ps">
                  <Input id="ps" type="month" value={v.plan_start} onChange={(e) => setPlan("plan_start", e.target.value)} className="h-10 bg-surface px-3" />
                </MiniField>
              </div>
              {schedule.length ? (
                <>
                  <ScheduleBars amounts={schedule.slice(0, 12).map((s) => ({ label: formatMonth(monthStart(s.due), "short"), amount: s.amount }))} extra={schedule.length - 12} currency={app.currency} />
                  <p className="text-sm text-muted">
                    <span className="money text-text">{formatMoney(baseTotal, app.currency)}</span> → <span className="money text-text">{formatMoney(schedule[0].amount, app.currency)}</span>/mo · {formatMonth(monthStart(schedule[0].due), "short")} – {formatMonth(monthStart(schedule[schedule.length - 1].due), "short")}
                  </p>
                  {catRoom ? (
                    <p className="text-sm text-muted">
                      {cat?.name} this month counts <span className="money text-text">{formatMoney(firstMonth, app.currency)}</span> instead of <span className="money text-text">{formatMoney(myBase, app.currency)}</span>
                      {shares ? " (your share)" : ""}
                      {catRoom.spent + myBase > catRoom.budget && catRoom.spent + firstMonth <= catRoom.budget ? ", so you stay under budget" : ""}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="text-sm text-muted">Enter an amount to see the schedule</p>
              )}
              {/* the one thing that differs: did the money already leave? Guessed, one tap to flip */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-sm">
                <span className="min-w-0 flex-1 text-muted">
                  <span className="font-medium text-text">{planKind === "emi" ? "Monthly bill" : "Paid in full"}</span>
                  {planKind === "emi" ? ": each payment counts in the month it's due" : ": already paid, it counts a slice each month"}
                  {kindReason ? <span className="text-faint"> · {kindReason}</span> : null}
                </span>
                <button type="button" onClick={() => pickKind(planKind === "emi" ? "spread" : "emi")} className="shrink-0 text-sm font-medium text-accent hover:underline">
                  {planKind === "emi" ? "Already paid in full?" : "Paying monthly?"}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : v.type === "income" && !editId ? (
        <div className="rounded-card border border-border bg-surface-2 p-compact" data-section="plan">
          <ToggleRow id="repeat-on" checked={v.repeat} onChange={(on) => set("repeat", on)} title="Repeat as bi-weekly paychecks" detail="A paycheck every 2 weeks, starting on the date above" shortcut="entry.spread" />
          {v.repeat ? (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap gap-2">
                {[6, 13, 26].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={Number(v.repeat_count) === n}
                    onClick={() => set("repeat_count", String(n))}
                    className={cn("h-9 rounded-control border px-3 text-sm transition-colors", Number(v.repeat_count) === n ? "border-accent bg-accent/15 text-text" : "border-border bg-surface text-muted hover:bg-surface-3 hover:text-text")}
                  >
                    {n === 26 ? "A year (26)" : n === 13 ? "6 months (13)" : "3 months (6)"}
                  </button>
                ))}
              </div>
              <MiniField label="Paychecks" htmlFor="rc">
                <Input id="rc" type="number" inputMode="numeric" min={2} max={MAX_BIWEEKLY} value={v.repeat_count} onChange={(e) => set("repeat_count", e.target.value)} className="h-10 w-28 bg-surface px-3" />
              </MiniField>
              {errors.repeat ? <p className="text-sm text-bad">{errors.repeat}</p> : null}
              <p className="text-sm text-muted">
                {paychecks.length ? (
                  <>
                    {paychecks.length} × <span className="money text-text">{formatMoney(baseTotal, app.currency)}</span> · {formatDay(paychecks[0])} – {formatDay(paychecks[paychecks.length - 1])}
                  </>
                ) : (
                  `Enter 2 to ${MAX_BIWEEKLY} paychecks`
                )}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Split, note, trip, link */}
      <div>
        <button
          type="button"
          data-section="more"
          aria-expanded={more}
          onClick={() => {
            setMore((o) => !o);
            if (!more) go(v.type === "expense" ? "split" : "note");
          }}
          className="flex w-full items-center justify-between gap-3 rounded-control py-1 text-sm text-muted transition-colors hover:text-text"
        >
          <span>{v.type === "expense" ? "Split, note, trip, link" : "Note, trip, link"}</span>
          <span className="flex items-center gap-2">
            <ShortcutHint id="entry.more" />
            <ChevronDown size={18} className={cn("transition-transform duration-(--dur-fast)", more && "rotate-180")} />
          </span>
        </button>
        {more ? (
          <div className="mt-3 space-y-3">
            {v.type === "expense" ? (
              <div data-section="split">
                <SplitSection v={v} setV={setV} amount={amount} />
                {errors.split ? <p className="mt-2 text-sm text-bad">{errors.split}</p> : null}
              </div>
            ) : null}
            <Input data-section="note" aria-label="Note" placeholder="Note: what was it for?" maxLength={500} value={v.description} onChange={(e) => set("description", e.target.value)} />
            {v.notes ? <Textarea aria-label="Longer notes" value={v.notes} onChange={(e) => set("notes", e.target.value)} /> : null}
            <div className="relative">
              <button
                ref={tripBtn}
                type="button"
                aria-label="Trip"
                aria-haspopup="listbox"
                aria-expanded={wheel === "trip"}
                onClick={() => setWheel("trip")}
                className="flex h-12 w-full items-center gap-2 rounded-control border border-border bg-surface-2 px-4 text-left transition-colors hover:bg-surface-3"
              >
                <span className={cn("min-w-0 flex-1 truncate", !trip && "text-faint")}>{trip ? trip.name : "Not part of a trip"}</span>
                {trip?.start_date ? <span className="shrink-0 text-xs text-faint">{tripRange(trip.start_date, trip.end_date)}</span> : null}
                <ChevronDown size={16} className="shrink-0 text-muted" />
              </button>
              {wheel === "trip" ? (
                <WheelPicker
                  label="Trip"
                  value={v.trip_id || tripCover?.id || ""}
                  items={[{ key: "", main: "Not part of a trip" }, ...trips.map((t) => ({ key: t.id, main: t.name, right: t.start_date ? tripRange(t.start_date, t.end_date) : "" }))]}
                  onPick={(k) => {
                    set("trip_id", k);
                    setWheel(null);
                    tripBtn.current?.focus();
                  }}
                  onCancel={() => {
                    setWheel(null);
                    tripBtn.current?.focus();
                  }}
                />
              ) : null}
              {tripCover ? (
                <button type="button" onClick={() => set("trip_id", tripCover.id)} className="mt-2 inline-flex h-9 items-center rounded-control border border-dashed border-border px-3 text-sm text-muted transition-colors hover:bg-surface-3 hover:text-text">
                  Add to {tripCover.name}, {tripRange(tripCover.start_date!, tripCover.end_date)}
                </button>
              ) : trip ? (
                <p className="mt-2 text-xs text-faint">{tripHint(trip.include_mode)}</p>
              ) : null}
            </div>
            <div className="flex gap-2">
              <Input
                aria-label="Link"
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                value={v.external_url}
                onChange={(e) => set("external_url", e.target.value)}
                placeholder="Link to the order, booking or receipt"
              />
              {linkHref ? (
                <a
                  href={linkHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open link"
                  title="Open link"
                  className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-control border border-border bg-surface-2 text-text transition-colors hover:bg-surface-3"
                >
                  <ExternalLink size={18} />
                </a>
              ) : null}
            </div>
            {errors.external_url ? <p className="text-sm text-bad">{errors.external_url}</p> : null}
          </div>
        ) : null}
      </div>

      {/* What the list will show */}
      <section aria-label="Preview" className="rounded-card border border-border">
        <div className="flex items-center justify-between gap-3 border-b border-border px-compact py-2 text-xs text-muted">
          <span>Will be added as</span>
          {!canSave ? <span className="text-warn">{!(amount && amount > 0) ? "Needs an amount" : !v.category_id ? "Needs a category" : "Shares add up to more than the total"}</span> : null}
        </div>
        <div className="flex items-center gap-3 px-compact py-3">
          <Tile text={monogram(v.merchant_name || v.description || cat?.name || "?")} color={categoryColor(cat)} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{v.merchant_name || v.description || cat?.name || "No place yet"}</span>
            <span className="block truncate text-xs text-muted">
              {[
                v.date === app.today ? "Today" : formatDay(v.date),
                cat ? (sub ? `${cat.name} › ${sub.name}` : cat.name) : null,
                payer !== "" && !v.split ? `paid by ${payerName}` : pm?.name,
                v.split && v.split_people.length ? `split with ${v.split_people.map((p) => p.name).join(", ")}` : null,
                (v.spread || planExpr) && v.type === "expense" ? (planKind === "emi" ? `${planMonths} monthly payments` : `counted over ${planMonths} mo`) : null,
                repeating ? `every 2 weeks × ${v.repeat_count}` : null,
                trip?.name,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span className="text-right">
            <span className={cn("money block text-sm font-medium", v.type !== "expense" && "text-good")}>{amount != null ? `${v.type === "expense" ? "" : "+"}${formatMoney(amount, v.currency)}` : "—"}</span>
            {shares && !shares.over ? <span className="block text-xs text-faint">yours <span className="money">{formatMoney(shares.me, v.currency)}</span></span> : null}
          </span>
        </div>
        {catRoom && amount ? (
          <BudgetLine name={cat!.name} room={catRoom} add={schedule[0] ? firstMonth : myBase} currency={app.currency} />
        ) : null}
      </section>

      {/* Actions stay in reach while the form scrolls */}
      <div className="sticky bottom-0 -mx-card flex items-center gap-2 border-t border-border bg-surface px-card py-3">
        {editId ? (
          <>
            <Button variant="danger" size="icon" onClick={remove} aria-label={confirmDelete ? "Tap again to delete" : "Delete"} title="Delete" className={cn(confirmDelete && "w-auto px-4")}>
              <Trash2 size={18} />
              {confirmDelete ? "Tap again" : null}
            </Button>
            <Button variant="outline" size="icon" onClick={duplicate} aria-label="Duplicate" title="Duplicate">
              <Copy size={18} />
            </Button>
          </>
        ) : (
          <Button variant="ghost" size="sm" onClick={openHelp} className="hidden px-2 text-muted pointer-fine:inline-flex" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
            <Keyboard size={18} />
          </Button>
        )}
        {!editId && !queue.length ? (
          <Button variant="outline" size="md" disabled={pending || !canSave} onClick={() => submit(undefined, true)} className="ml-auto whitespace-nowrap">
            Add &amp; another
            <ShortcutHint id="entry.again" />
          </Button>
        ) : null}
        <Button type="submit" size="md" className={cn("flex-1 whitespace-nowrap", editId || queue.length ? "ml-auto" : "")} disabled={pending || !canSave}>
          {pending ? "Saving…" : editId ? "Save changes" : queue.length ? "Add & next" : `Add${amount ? ` ${formatMoney(amount, v.currency)}` : ""}`}
          <ShortcutHint id="entry.save" className="[&_kbd]:border-bg/30 [&_kbd]:bg-transparent [&_kbd]:text-bg/80" />
        </Button>
      </div>
      {!editId && app.aiReady && onReceipt ? (
        <button type="button" onClick={onReceipt} className="flex items-center gap-2 text-sm text-accent underline-offset-2 hover:underline">
          Read a receipt instead <ShortcutHint id="entry.receipt" />
        </button>
      ) : null}
    </form>
  );
}

function LabelWithKey({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      {children}
      <ShortcutHint id={id} />
    </span>
  );
}

function Tile({ text, color }: { text: string; color: string }) {
  return (
    <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-inset text-xs font-medium text-text" style={{ background: `color-mix(in srgb, ${color} 24%, var(--surface-3))` }}>
      {text}
    </span>
  );
}

function MiniField({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-xs text-muted">
        {label}
      </label>
      {children}
    </div>
  );
}

function ScheduleBars({ amounts, extra, currency }: { amounts: { label: string; amount: number }[]; extra: number; currency: string }) {
  const max = Math.max(...amounts.map((a) => a.amount), 1);
  return (
    <div role="img" aria-label="Monthly schedule" className="scrollbar-none flex items-end gap-1 overflow-x-auto border-b border-border pb-1">
      {amounts.map((a, i) => (
        <div key={i} title={`${a.label}: ${formatMoney(a.amount, currency)}`} className="flex h-16 min-w-6 flex-1 flex-col items-center justify-end gap-1">
          <span className={cn("w-full max-w-6 rounded-t-sm", i === 0 ? "bg-accent" : "bg-(--chart-n2)")} style={{ height: `${Math.max(8, (a.amount / max) * 40)}px` }} />
          <span className="text-xs whitespace-nowrap text-faint">{a.label}</span>
        </div>
      ))}
      {extra > 0 ? <span className="self-center px-1 text-xs text-faint">+{extra}</span> : null}
    </div>
  );
}

/** "Dining this month: $231 → $245 of $250" with a bar showing the before and after. */
export function BudgetLine({ name, room, add, currency }: { name: string; room: { budget: number; spent: number }; add: number; currency: string }) {
  const after = room.spent + add;
  const over = after > room.budget;
  const pct = (n: number) => `${Math.min(100, (n / room.budget) * 100)}%`;
  return (
    <div className="border-t border-border px-compact py-3">
      <p className="text-xs text-muted">
        {name} this month: <span className="money text-text">{formatMoney(room.spent, currency)}</span> → <span className={cn("money", over ? "text-bad" : "text-text")}>{formatMoney(after, currency)}</span> of <span className="money">{formatMoney(room.budget, currency)}</span>
        {over ? <span className="text-bad"> · {formatMoney(after - room.budget, currency)} over</span> : null}
      </p>
      <span className="relative mt-2 block h-1.5 overflow-hidden rounded-full bg-surface-3">
        <span className={cn("absolute inset-y-0 left-0 rounded-full", over ? "bg-bad/40" : "bg-accent/40")} style={{ width: pct(after) }} />
        <span className="absolute inset-y-0 left-0 rounded-full bg-(--chart-n2)" style={{ width: pct(room.spent) }} />
      </span>
    </div>
  );
}

function tripRange(start: string, end: string | null) {
  const f = (s: string) => parseISO(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return end && end !== start ? `${f(start)} – ${f(end)}` : f(start);
}

function tripHint(mode?: string) {
  if (mode === "excluded") return "This trip isn't counted in your monthly spending (change on the Trips page)";
  if (mode === "lump_sum") return "This trip counts as one lump sum";
  return "Counts in your monthly spending";
}

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname ? url.href : null;
  } catch {
    return null;
  }
}
