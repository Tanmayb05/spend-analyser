"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Keyboard, Loader2, Mic, MicOff, Receipt, X } from "lucide-react";
import { useAppData } from "@/components/app-data";
import { useShortcut, useShortcuts } from "@/components/shortcuts/shortcuts-provider";
import { useRecorder } from "@/hooks/use-recorder";
import { useSpeech } from "@/hooks/use-speech";
import { Button } from "@/components/ui/button";
import { ShortcutHint } from "@/components/ui/kbd";
import { categoryColor } from "@/components/charts/colors";
import { blankValues, toSaveInput } from "@/components/transactions/entry-model";
import { saveTransaction } from "@/app/(app)/transactions/actions";
import { parseTextAction, transcribeAction, type TxnPreset } from "@/app/(app)/ai/actions";
import { parseDescribe, type FieldSource, type Mark, type MarkKind } from "@/lib/entry-parse";
import { formatDay, parseISO, toISO } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { monogram } from "@/lib/monogram";
import { formatClock } from "@/lib/voice";
import { cn } from "@/lib/utils";
import { guessPlanKind } from "@/lib/monthly-plan";
import { BudgetLine } from "./entry-form";
import { WheelPicker, type WheelItem } from "./wheel-picker";
import { useBudgetRoom } from "./use-budget-room";

/** Colours for the words the reader used (token mixes, so they follow the theme). */
const MARK_BG: Record<MarkKind, string> = {
  amount: "color-mix(in srgb, var(--accent) 22%, transparent)",
  merchant: "color-mix(in srgb, var(--c2) 26%, transparent)",
  date: "color-mix(in srgb, var(--c4) 26%, transparent)",
  category: "color-mix(in srgb, var(--c5) 26%, transparent)",
  pay: "color-mix(in srgb, var(--c6) 26%, transparent)",
  type: "color-mix(in srgb, var(--c3) 26%, transparent)",
};
const LEGEND: [MarkKind, string][] = [
  ["amount", "amount"],
  ["merchant", "place"],
  ["date", "day"],
  ["category", "#category"],
  ["pay", "@card"],
];
const SOURCE_LABEL: Record<FieldSource, string> = { typed: "from your words", memory: "from last time", default: "your default", guess: "guessed" };

type Entry = {
  start: number;
  end: number;
  type: "expense" | "income" | "refund";
  amount: number | null;
  currency: string;
  date: string;
  merchant_name: string;
  category_id: string;
  subcategory_id: string;
  payment_method_id: string;
  description: string;
  /** monthly plan from the words ("over 6 months", "x 6 months"); kind null = guess from place and category */
  plan?: { months: number; kind: "spread" | "emi" | null } | null;
  src: Partial<Record<string, FieldSource>>;
};
type Field = "category_id" | "subcategory_id" | "date" | "payment_method_id" | "type";

/**
 * Describe it: type or say what you spent. A local reader fills the row as you type (no AI call) and colours the
 * words it used. Every field is a chip you can change; dashed ones were filled from history or a default.
 * "Ask AI" is there for what the reader can't place. Enter adds; Shift+Enter starts another line.
 */
export function DescribeEntry({ onEdit, onReceipt, initialText }: { onEdit: (presets: TxnPreset[]) => void; onReceipt: () => void; initialText?: string }) {
  const app = useAppData();
  const router = useRouter();
  const { openHelp } = useShortcuts();
  const room = useBudgetRoom();
  const [text, setText] = useState(initialText ?? "");
  const [overrides, setOverrides] = useState<Record<number, Partial<Entry>>>({});
  const [ai, setAi] = useState<{ text: string; entries: Entry[] } | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [picker, setPicker] = useState<{ i: number; field: Field } | null>(null);
  const [asking, startAsk] = useTransition();
  const [saving, startSave] = useTransition();
  const [transcribing, startTranscribe] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);

  const ctx = useMemo(
    () => ({
      today: app.today,
      baseCurrency: app.currency,
      categories: app.categories,
      subcategories: app.subcategories,
      merchants: app.merchants,
      paymentMethods: app.paymentMethods,
      lastByMerchant: app.entryHints.lastByMerchant,
      defaultPaymentId: app.profile.default_payment_method_id ?? "",
      topIncomeCategory: app.entryHints.topCategories.income[0] ?? app.categories.find((c) => c.kind === "income" && !c.archived)?.id,
    }),
    [app],
  );
  const parsed = useMemo(() => parseDescribe(text, ctx), [text, ctx]);
  const aiLive = ai && ai.text === text ? ai : null;
  const base: Entry[] = aiLive ? aiLive.entries : parsed.entries;
  const SRC_KEY: Record<string, string> = { category_id: "category", subcategory_id: "subcategory", payment_method_id: "pay", date: "date", type: "type" };
  const entries = base.map((e, i) => ({ ...e, ...overrides[i], src: { ...e.src, ...Object.fromEntries(Object.keys(overrides[i] ?? {}).map((k) => [SRC_KEY[k] ?? k, "typed" as FieldSource])) } }));
  const readyOf = (e: Entry) => e.amount != null && e.amount > 0 && Boolean(e.category_id);
  const ready = entries.filter(readyOf);
  const gaps = entries.some((e) => !readyOf(e));

  const update = (t: string) => {
    setText(t);
    setOverrides({});
    setPicker(null);
  };

  // voice: browser speech recognition, or server transcription when the AI provider can
  const spokenBase = useRef("");
  const fill = (spoken: string) => update([spokenBase.current, spoken].filter(Boolean).join(" "));
  const speech = useSpeech({ onText: fill, onError: (m) => toast.error(m), onEnd: () => box.current?.focus() });
  const recorder = useRecorder({
    onDone: (wav) =>
      startTranscribe(async () => {
        const form = new FormData();
        form.append("audio", wav, "voice.wav");
        const res = await transcribeAction(form);
        if (!res.ok) return void toast.error(res.error);
        fill(res.text);
        box.current?.focus();
      }),
    onError: (m) => toast.error(m),
  });
  const server = app.voiceReady && recorder.supported;
  const listening = server ? recorder.recording : speech.listening;
  const micAvailable = server || speech.supported;
  const toggleMic = () => {
    if (!micAvailable) return;
    if (!listening) spokenBase.current = text.trim();
    if (!server) return speech.toggle();
    if (recorder.recording) recorder.stop();
    else void recorder.start();
  };

  /** a bill or paid in full: what the words said, else the last plan at this place, else the category */
  const planKindOf = (e: Entry) => {
    const mc = app.merchants.find((x) => x.name_key === e.merchant_name.trim().toLowerCase());
    return e.plan?.kind ?? guessPlanKind({ categoryName: app.maps.category.get(e.category_id)?.name, lastKind: mc ? app.entryHints.planByMerchant[mc.id]?.kind : null });
  };
  const toPreset = (e: Entry): TxnPreset => ({
    ...(e.plan ? { spread: "1", plan_months: String(e.plan.months), plan_kind: planKindOf(e), plan_start: e.date.slice(0, 7) } : {}),
    type: e.type,
    amount: e.amount != null ? String(e.amount) : "",
    currency: e.currency,
    date: e.date,
    merchant_name: e.merchant_name,
    category_id: e.category_id,
    subcategory_id: e.subcategory_id,
    payment_method_id: e.payment_method_id,
    description: e.description,
    source: listening || transcribing ? "voice" : "text",
  });

  const save = () =>
    startSave(async () => {
      if (!ready.length) return;
      let ok = 0;
      const left: string[] = [];
      for (const e of entries) {
        if (!readyOf(e)) {
          left.push(text.slice(e.start, e.end).trim());
          continue;
        }
        const res = await saveTransaction(toSaveInput(blankValues(app, toPreset(e)), { source: "text", baseCurrency: app.currency }));
        if (!res.ok) {
          toast.error(res.error);
          left.push(text.slice(e.start, e.end).trim());
          continue;
        }
        ok += 1;
        setAdded((a) => [`${formatMoney(e.amount!, e.currency)} ${e.merchant_name || e.description || app.maps.category.get(e.category_id)?.name || ""}`.trim(), ...a]);
      }
      if (ok) {
        toast.success(ok > 1 ? `${ok} transactions added` : "Added");
        router.refresh();
      }
      // keep what couldn't be added, so it can be fixed
      update(left.filter(Boolean).join("\n"));
      setAi(null);
      box.current?.focus();
    });

  const askAi = () =>
    startAsk(async () => {
      const res = await parseTextAction(text);
      if (!res.ok) return void toast.error(res.error);
      if (!res.presets.length) return void toast.message("The AI couldn't find a transaction in that either. Add an amount");
      if (res.note) toast.message(res.note);
      const all: Entry[] = res.presets.map((p) => {
        const v = blankValues(app, p);
        const guess: FieldSource = "guess";
        return {
          start: 0,
          end: text.length,
          type: v.type,
          amount: Number(v.amount) || null,
          currency: v.currency,
          date: v.date,
          merchant_name: v.merchant_name,
          category_id: v.category_id,
          subcategory_id: v.subcategory_id,
          payment_method_id: v.payment_method_id,
          description: v.description,
          src: { amount: guess, category: guess, subcategory: guess, date: guess, pay: guess, merchant: guess },
        };
      });
      setOverrides({});
      setAi({ text, entries: all });
    });

  const drop = (i: number) => {
    const e = entries[i];
    if (aiLive) {
      setAi({ ...aiLive, entries: aiLive.entries.filter((_, j) => j !== i) });
      return;
    }
    update((text.slice(0, e.start) + text.slice(e.end)).replace(/^[\s,;]+|[\s,;]+$/g, "").replace(/\n{2,}/g, "\n"));
  };

  const setField = (i: number, patch: Partial<Entry>) => setOverrides((o) => ({ ...o, [i]: { ...o[i], ...patch } }));

  const ready_ = !saving;
  useShortcut("entry.amount", () => box.current?.focus(), ready_);
  useShortcut("entry.speak", toggleMic, micAvailable);
  useShortcut("entry.receipt", onReceipt, app.aiReady);
  useShortcut("entry.save", save, ready_);

  // the words the reader used, painted behind the textarea
  const painted = paint(text, parsed.marks, Boolean(aiLive));

  const { entryHints, merchants } = app;
  const recent = useMemo(
    () =>
      entryHints.recentMerchants
        .map((id) => merchants.find((x) => x.id === id))
        .filter((x): x is (typeof merchants)[number] => Boolean(x))
        .slice(0, 5),
    [entryHints, merchants],
  );

  return (
    <div className="space-y-4">
      <div className="rounded-card border border-border bg-surface-2 p-compact focus-within:border-accent">
        <div className="relative">
          <div ref={mirror} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words text-base leading-7 text-transparent">
            {painted}
            {"​"}
          </div>
          <textarea
            ref={box}
            autoFocus
            rows={Math.min(6, Math.max(2, text.split("\n").length))}
            aria-label="Describe a transaction"
            aria-describedby="describe-legend"
            placeholder={listening ? "Listening…" : transcribing ? "Transcribing…" : "54.20 kroger yesterday"}
            value={text}
            readOnly={transcribing}
            onChange={(e) => update(e.target.value)}
            onScroll={(e) => {
              if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              save();
            }}
            className="relative block w-full resize-none bg-transparent text-base leading-7 text-text outline-none placeholder:text-faint"
          />
        </div>
        <div className="mt-2 flex items-center gap-2">
          <p id="describe-legend" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            {LEGEND.map(([k, label]) => (
              <span key={k} className="rounded-sm px-1" style={{ background: MARK_BG[k] }}>
                {label}
              </span>
            ))}
            <span className="text-faint">· Shift+Enter for another</span>
          </p>
          {server && recorder.recording ? <span className="shrink-0 text-xs tabular-nums text-muted">{formatClock(recorder.seconds)}</span> : null}
          {micAvailable ? (
            <button
              type="button"
              onClick={toggleMic}
              disabled={transcribing}
              aria-label={listening ? "Stop listening" : "Speak"}
              aria-pressed={listening}
              title="Speak"
              className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-control transition-colors disabled:opacity-50", listening ? "bg-surface-3 text-bad" : "text-muted hover:bg-surface-3")}
            >
              {transcribing ? <Loader2 size={18} className="animate-spin" /> : listening ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
          ) : null}
          {app.aiReady ? (
            <button type="button" onClick={onReceipt} aria-label="Read a receipt" title="Read a receipt" className="grid h-9 w-9 shrink-0 place-items-center rounded-control text-muted transition-colors hover:bg-surface-3">
              <Receipt size={18} />
            </button>
          ) : null}
        </div>
        {micAvailable ? (
          <p className="mt-1 text-xs text-faint">
            {server ? "Your recording is sent to the AI provider to transcribe and isn't saved in the app" : speech.local ? "Voice is transcribed on this device" : "Voice is transcribed by your browser's speech service"}
          </p>
        ) : null}
      </div>

      {!text.trim() && recent.length ? (
        <section aria-label="Again">
          <p className="mb-2 text-sm font-medium">Again</p>
          <div className="flex flex-wrap gap-2">
            {recent.map((mc) => {
              const usual = app.entryHints.usualByMerchant[mc.id];
              const line = `${usual ? `${usual.amount} ${usual.currency !== app.currency ? usual.currency + " " : ""}` : ""}${mc.name}`;
              return (
                <button
                  key={mc.id}
                  type="button"
                  onClick={() => {
                    update(line + (usual ? "" : " "));
                    box.current?.focus();
                  }}
                  className="inline-flex h-9 items-center gap-2 rounded-control border border-border bg-surface-2 px-3 text-sm transition-colors hover:bg-surface-3"
                >
                  {mc.name}
                  {usual ? <span className="money text-xs text-muted">{formatMoney(usual.amount, usual.currency)}</span> : null}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {entries.length ? (
        <section aria-label="Will be added" className="rounded-card border border-border">
          <div className="flex items-center justify-between gap-3 border-b border-border px-compact py-2 text-xs text-muted">
            <span>{entries.length > 1 ? `${entries.length} entries` : "Will be added as"}{aiLive ? " · read by AI" : ""}</span>
            {app.aiReady && gaps && !aiLive ? (
              <button type="button" onClick={askAi} disabled={asking} className="inline-flex items-center gap-1 font-medium text-accent hover:underline disabled:opacity-60">
                {asking ? <Loader2 size={14} className="animate-spin" /> : null}
                {asking ? "Asking AI…" : "Ask AI to fill the gaps"}
              </button>
            ) : null}
          </div>
          <ul className="divide-y divide-border">
            {entries.map((e, i) => {
              const cat = app.maps.category.get(e.category_id);
              const sub = app.maps.subcategory.get(e.subcategory_id);
              const pm = app.maps.payment.get(e.payment_method_id);
              const kind = e.type === "income" ? "income" : "expense";
              const subs = app.subcategories.filter((s) => s.category_id === e.category_id && !s.archived);
              const r = e.type === "expense" ? room(e.category_id) : null;
              const open = (field: Field) => setPicker({ i, field });
              const close = () => {
                setPicker(null);
                box.current?.focus();
              };
              const pick = (field: Field) => (key: string) => {
                setField(i, field === "category_id" ? { category_id: key, subcategory_id: "" } : field === "type" ? { type: key as Entry["type"], category_id: "", subcategory_id: "" } : { [field]: key });
                close();
              };
              const wheel = (field: Field, items: WheelItem[], value: string, label: string) =>
                picker?.i === i && picker.field === field ? <WheelPicker label={label} items={items} value={value} onPick={pick(field)} onCancel={close} /> : null;
              return (
                <li key={i} className="px-compact py-3">
                  <div className="flex items-center gap-3">
                    <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-inset text-xs font-medium" style={{ background: `color-mix(in srgb, ${categoryColor(cat)} 24%, var(--surface-3))` }}>
                      {monogram(e.merchant_name || e.description || cat?.name || "?")}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{e.merchant_name || e.description || cat?.name || "No place"}</span>
                      {e.merchant_name && e.description ? <span className="block truncate text-xs text-muted">{e.description}</span> : null}
                    </span>
                    <span className={cn("money text-sm font-medium", e.type !== "expense" && "text-good", e.amount == null && "text-warn")}>
                      {e.amount != null ? `${e.type === "expense" ? "" : "+"}${formatMoney(e.amount, e.currency)}` : "No amount"}
                    </span>
                    <button type="button" onClick={() => drop(i)} aria-label="Remove this entry" className="grid h-7 w-7 place-items-center rounded-inset text-faint transition-colors hover:bg-surface-3 hover:text-text">
                      <X size={16} />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5 pl-12">
                    <FieldChip label={cat ? cat.name : "Needs a category"} src={e.src.category} warn={!cat} onClick={() => open("category_id")}>
                      {wheel("category_id", app.categories.filter((c) => c.kind === kind && !c.archived).map((c) => ({ key: c.id, main: c.name })), e.category_id, "Category")}
                    </FieldChip>
                    {subs.length ? (
                      <FieldChip label={sub ? sub.name : "+ Subcategory"} src={sub ? e.src.subcategory : undefined} faint={!sub} onClick={() => open("subcategory_id")}>
                        {wheel("subcategory_id", [{ key: "", main: "None" }, ...subs.map((s) => ({ key: s.id, main: s.name }))], e.subcategory_id, "Subcategory")}
                      </FieldChip>
                    ) : null}
                    <FieldChip label={e.date === app.today ? "Today" : formatDay(e.date)} src={e.src.date ?? "default"} onClick={() => open("date")}>
                      {wheel("date", lastDays(app.today, 60), e.date, "Date")}
                    </FieldChip>
                    {e.type !== "income" ? (
                      <FieldChip label={pm ? pm.name : "No card"} src={e.src.pay} onClick={() => open("payment_method_id")}>
                        {wheel("payment_method_id", [{ key: "", main: "None" }, ...app.paymentMethods.filter((p) => !p.archived).map((p) => ({ key: p.id, main: p.name }))], e.payment_method_id, "Paid with")}
                      </FieldChip>
                    ) : null}
                    <FieldChip label={e.type === "expense" ? "Expense" : e.type === "income" ? "Income" : "Refund"} src={e.src.type ?? "default"} onClick={() => open("type")}>
                      {wheel("type", [{ key: "expense", main: "Expense" }, { key: "income", main: "Income" }, { key: "refund", main: "Refund" }], e.type, "Type")}
                    </FieldChip>
                    {e.currency !== app.currency ? <span className="inline-flex h-7 items-center rounded-control border border-border px-2 text-xs text-muted">{e.currency}</span> : null}
                    {e.plan ? (
                      <button
                        type="button"
                        onClick={() => setField(i, { plan: { months: e.plan!.months, kind: planKindOf(e) === "emi" ? "spread" : "emi" } })}
                        title="Tap to switch between a monthly bill and paid in full"
                        className="inline-flex h-7 items-center rounded-control border border-border px-2 text-xs text-text transition-colors hover:bg-surface-3"
                      >
                        {planKindOf(e) === "emi" ? `Monthly bill × ${e.plan.months}` : `Paid in full · over ${e.plan.months} mo`}
                      </button>
                    ) : null}
                    <button type="button" onClick={() => onEdit(entries.slice(i).map(toPreset))} className="inline-flex h-7 items-center px-1 text-xs font-medium text-accent hover:underline">
                      Edit in form
                    </button>
                  </div>
                  {r && cat && e.amount ? (
                    <div className="-mx-compact mt-3 -mb-3">
                      <BudgetLine name={cat.name} room={r} add={e.currency !== app.currency ? 0 : e.plan ? Math.round((e.amount / e.plan.months) * 100) / 100 : e.amount} currency={app.currency} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <div className="sticky bottom-0 -mx-card flex items-center gap-2 border-t border-border bg-surface px-card py-3">
        <Button variant="ghost" size="sm" onClick={openHelp} className="hidden px-2 text-muted pointer-fine:inline-flex" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
          <Keyboard size={18} />
        </Button>
        {gaps && ready.length ? <span className="text-xs text-muted">{entries.length - ready.length} not ready, kept in the box</span> : null}
        <Button size="lg" className="ml-auto min-w-32" disabled={!ready.length || saving} onClick={save}>
          {saving ? "Adding…" : ready.length > 1 ? `Add ${ready.length}` : "Add"}
          <ShortcutHint id="entry.save" className="[&_kbd]:border-bg/30 [&_kbd]:bg-transparent [&_kbd]:text-bg/80" />
        </Button>
      </div>

      {added.length ? (
        <ul aria-label="Added just now" className="divide-y divide-border text-sm">
          {added.map((a, i) => (
            <li key={i} className="py-2 text-muted">
              Added · <span className="text-text">{a}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** A field on a preview row. Dashed = filled from history or a default, not from your words. */
function FieldChip({ label, src, warn, faint, onClick, children }: { label: string; src?: FieldSource; warn?: boolean; faint?: boolean; onClick: () => void; children?: React.ReactNode }) {
  const soft = src && src !== "typed";
  return (
    <span className="relative">
      <button
        type="button"
        onClick={onClick}
        aria-haspopup="listbox"
        title={src ? SOURCE_LABEL[src] : undefined}
        className={cn(
          "inline-flex h-7 max-w-48 items-center rounded-control border px-2 text-xs transition-colors hover:bg-surface-3",
          warn ? "border-warn text-warn" : soft || faint ? "border-dashed border-border text-muted" : "border-border text-text",
        )}
      >
        <span className="truncate">{label}</span>
      </button>
      {children}
    </span>
  );
}

function lastDays(today: string, n: number): WheelItem[] {
  const t = parseISO(today);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(t);
    d.setDate(t.getDate() - i);
    const iso = toISO(d);
    return { key: iso, main: i === 0 ? "Today" : i === 1 ? "Yesterday" : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) };
  });
}

function paint(text: string, marks: Mark[], dim: boolean) {
  if (dim || !marks.length) return text;
  const out: React.ReactNode[] = [];
  let at = 0;
  marks.forEach((m, i) => {
    if (m.start < at) return;
    out.push(text.slice(at, m.start));
    out.push(
      <mark key={i} className="rounded-sm text-transparent" style={{ background: MARK_BG[m.kind] }}>
        {text.slice(m.start, m.end)}
      </mark>,
    );
    at = m.end;
  });
  out.push(text.slice(at));
  return out;
}
