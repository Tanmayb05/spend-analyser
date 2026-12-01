import type { ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { LuggageTag } from "@/components/trips/luggage-tag";
import { formatMoney } from "@/lib/money";
import { parseISO } from "@/lib/dates";
import type { WaitState } from "@/lib/wishlist";
import { cn } from "@/lib/utils";

export const PRIORITY: Record<number, string> = { 1: "High", 2: "Normal", 3: "Low" };

/** "Dec 12" */
export const shortDay = (d: string) => parseISO(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });

const STAMP: Record<Exclude<WaitState, "none">, { tone: string; text: (until: string | null) => string }> = {
  waiting: { tone: "text-warn", text: (u) => `Wait until ${u ? shortDay(u) : ""}` },
  ready: { tone: "text-good", text: () => "Ready" },
  bought: { tone: "text-accent", text: () => "Bought" },
  skipped: { tone: "text-muted", text: () => "Skipped" },
};

/** Rubber stamp: a tilted double-ruled box in one ink. Cooling-off wait, then Ready, then the decision. */
export function WishStamp({ state, waitUntil, className }: { state: WaitState; waitUntil: string | null; className?: string }) {
  if (state === "none") return null;
  const s = STAMP[state];
  return (
    <span className={cn("inline-block -rotate-6 rounded-inset border-2 border-current p-px opacity-90", s.tone, className)}>
      <span className="block whitespace-nowrap rounded-[calc(var(--radius-inset)-3px)] border border-current px-2 py-0.5 text-xs font-medium">{s.text(waitUntil)}</span>
    </span>
  );
}

/** A store hold tag for a planned item: hangs from a loop, name, price and the month it is held for. */
export function HoldTag({ children }: { children: ReactNode }) {
  return <LuggageTag className="h-full [&>div]:h-full">{children}</LuggageTag>;
}

/** Tally marks in fives: the fifth crosses the four before it. Passed months in ink, the rest pencilled. */
function Tally({ total, passed }: { total: number; passed: number }) {
  const n = Math.min(total, 40);
  const marks: ReactNode[] = [];
  const GAP = 6;
  const GROUP = 8;
  let x = 2;
  for (let i = 0; i < n; i++) {
    const inGroup = i % 5;
    const stroke = i < passed ? "var(--text)" : "var(--border)";
    if (inGroup === 4) {
      marks.push(<line key={i} x1={x - 4 * GAP - 2} y1={14} x2={x - GAP + 2} y2={4} stroke={stroke} strokeWidth={1.5} strokeLinecap="round" />);
      x += GROUP - GAP;
    } else {
      marks.push(<line key={i} x1={x} y1={2} x2={x} y2={16} stroke={stroke} strokeWidth={1.5} strokeLinecap="round" />);
      x += GAP;
    }
  }
  return (
    <svg width={x + 2} height={18} viewBox={`0 0 ${x + 2} 18`} role="img" aria-label={`${passed} of ${total} months passed`} className="block max-w-full overflow-visible">
      {marks}
    </svg>
  );
}

/**
 * Cash envelope: the monthly set-aside written under the flap, with a tally of months passed.
 * Time only, not money held: the app doesn't track what was actually put aside.
 */
export function Envelope({ perMonth, currency, monthsLeft, tally, overdue }: { perMonth: number | null; currency: string; monthsLeft: number; tally: { total: number; passed: number }; overdue?: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-inset border border-border bg-surface-2 px-compact pb-3 pt-10">
      <svg aria-hidden viewBox="0 0 100 20" preserveAspectRatio="none" className="absolute inset-x-0 top-0 h-8 w-full">
        <path d="M0 0 L50 19 L100 0" fill="var(--surface)" stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      </svg>
      {overdue || perMonth == null ? (
        <p className="text-sm text-muted">The target month has passed</p>
      ) : (
        <p className="text-sm">
          Put aside <span className="money font-medium">{formatMoney(perMonth, currency)}</span> a month
          <span className="text-muted"> · {monthsLeft === 1 ? "this month" : `${monthsLeft} months left`}</span>
        </p>
      )}
      <div className="mt-2 flex items-center gap-3">
        <Tally total={tally.total} passed={tally.passed} />
        <span className="shrink-0 text-xs text-faint">{tally.passed} of {tally.total} months</span>
      </div>
    </div>
  );
}

/** Half-circle cut into the ticket at the perforation (as on the Plans punch card), painted in the sheet colour it sits on. */
function Notch({ edge }: { edge: "top" | "bottom" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute right-[86px] size-5 rounded-full border border-border bg-surface",
        edge === "top" ? "-top-2.5 [clip-path:inset(50%_0_0_0)]" : "-bottom-2.5 [clip-path:inset(0_0_50%_0)]",
      )}
    />
  );
}

/** Unpunched ticket: the Plans punch card before anything is paid, so the instalment count and cost show up front. */
export function TicketPreview({ kind, months, perMonth, currency, range }: { kind: "spread" | "emi"; months: number; perMonth: number; currency: string; range: string }) {
  const holes = Math.min(months, 48);
  return (
    <div className="relative">
      <div className="flex rounded-card border border-border bg-surface-2">
        <div className="min-w-0 flex-1 p-compact">
          <p className="text-sm font-medium">{kind === "emi" ? "EMI" : "Paid upfront"}</p>
          <span role="img" aria-label={`${months} instalments, none paid`} className="mt-3 flex flex-wrap gap-1.5">
            {Array.from({ length: holes }, (_, i) => (
              <span key={i} aria-hidden className="size-4 rounded-full bg-surface-3 ring-1 ring-inset ring-text/10" />
            ))}
            {months > holes ? <span className="text-xs text-faint">+{months - holes}</span> : null}
          </span>
          <p className="mt-3 text-xs text-muted">{range}</p>
        </div>
        <div className="flex w-24 shrink-0 flex-col items-center justify-center gap-1 border-l border-dashed border-border p-compact text-center">
          <span className="num-lg text-2xl font-medium leading-none">{months}</span>
          <span className="text-xs text-muted">{months === 1 ? "payment" : "payments"}</span>
          <span className="money mt-2 text-sm font-medium">{formatMoney(perMonth, currency)}</span>
          <span className="text-xs text-muted">a month</span>
        </div>
      </div>
      <Notch edge="top" />
      <Notch edge="bottom" />
    </div>
  );
}

/** Markdown sticker: the old price struck through, the new one beside it, arrow toned by direction. */
export function MarkdownSticker({ before, now, currency }: { before: number; now: number; currency: string }) {
  if (before === now) return null;
  const up = now > before;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span className="inline-flex items-center gap-2 rounded-inset border border-border bg-surface-2 px-2 py-1 text-sm">
      <span className="money text-faint line-through">{formatMoney(before, currency)}</span>
      <span className="money font-medium">{formatMoney(now, currency)}</span>
      <span className={cn("inline-flex items-center", up ? "text-bad" : "text-good")}>
        <Icon size={16} aria-hidden />
        <span className="sr-only">{up ? "up" : "down"} from the last price</span>
      </span>
    </span>
  );
}

/** Coin jar outline for the Not spent figure. */
export function JarIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M8 3h8M9 3v3c-2 1-4 3-4 6v6a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-6c0-3-2-5-4-6V3" />
      <circle cx="12" cy="15" r="2.5" />
    </svg>
  );
}
