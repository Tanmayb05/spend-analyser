/**
 * Splitting a cost with other people. Shares are in the transaction's currency, in cents to avoid float drift.
 * You type the others' shares (or pick Equally); your share is what's left, so it always adds up
 * unless the others' shares go over the total.
 */
export type SplitHow = "equal" | "amount" | "percent";

/** One other person in the split: an existing person (person_id) or a new name. `val` is what's typed (amount or %). */
export type SplitPerson = { person_id: string; name: string; val: string };

export type SplitShares = {
  /** your share */
  me: number;
  /** each other person's share, same order as the people */
  others: number[];
  /** the others' shares are more than the total */
  over: boolean;
  /** your percent (percent mode) */
  myPct: number;
};

export function splitShares(amount: number, how: SplitHow, people: Pick<SplitPerson, "val">[]): SplitShares | null {
  if (!people.length || !(amount > 0)) return null;
  const cents = Math.round(amount * 100);
  const n = people.length + 1;
  const others =
    how === "equal"
      ? people.map(() => Math.floor(cents / n))
      : how === "amount"
        ? people.map((p) => Math.round((Number(p.val) || 0) * 100))
        : people.map((p) => Math.round((cents * (Number(p.val) || 0)) / 100));
  const me = cents - others.reduce((a, b) => a + b, 0);
  const myPct = Math.round((100 - people.reduce((a, p) => a + (Number(p.val) || 0), 0)) * 100) / 100;
  return { me: me / 100, others: others.map((c) => c / 100), over: me < 0, myPct };
}

/** Starting values when switching to Amounts or %: an even split, so nothing starts blank. */
export function evenValues(amount: number, how: SplitHow, count: number): string[] {
  const n = count + 1;
  if (how === "amount") return Array.from({ length: count }, () => (amount > 0 ? (Math.floor((amount * 100) / n) / 100).toFixed(2) : ""));
  if (how === "percent") return Array.from({ length: count }, () => String(Math.round((100 / n) * 100) / 100));
  return Array.from({ length: count }, () => "");
}

/** Typed values for saved shares when an entry is opened again. */
export function valuesFromShares(amount: number, how: SplitHow, shares: number[]): string[] {
  if (how === "amount") return shares.map((s) => s.toFixed(2));
  if (how === "percent") return shares.map((s) => (amount > 0 ? String(Math.round((s / amount) * 10000) / 100) : ""));
  return shares.map(() => "");
}
