"use client";

import { useRef, useState } from "react";
import { ChevronDown, Split, X } from "lucide-react";
import { useAppData } from "@/components/app-data";
import { Segmented } from "@/components/ui/segmented";
import { formatMoney } from "@/lib/money";
import { monogram } from "@/lib/monogram";
import { evenValues, splitShares, type SplitHow } from "@/lib/split";
import { cn } from "@/lib/utils";
import type { FormValues } from "@/components/transactions/entry-model";
import { ToggleRow } from "./entry-ui";
import { WheelPicker } from "./wheel-picker";

const NEW = "__new";

/** Who paid, as one key: a person id, "new:<name>" for a payer typed in this split, or "" for you. */
export function payerKey(
  v: Pick<FormValues, "paid_by_id" | "paid_by_name">,
  selfId: string,
) {
  if (v.paid_by_name) return `new:${v.paid_by_name}`;
  return v.paid_by_id === selfId ? "" : v.paid_by_id;
}

/**
 * Split with someone: pick people from a wheel (or type a new name), split equally, by amounts or by percent,
 * and say who paid. You type the others' shares; yours is what's left and is what counts as your spending.
 */
export function SplitSection({
  v,
  setV,
  amount,
}: {
  v: FormValues;
  setV: React.Dispatch<React.SetStateAction<FormValues>>;
  amount: number | null;
}) {
  const app = useAppData();
  const self = app.people.find((p) => p.is_self);
  const selfId = self?.id ?? "";
  const [wheel, setWheel] = useState<"people" | "payer" | null>(null);
  const [adding, setAdding] = useState(false);
  const newName = useRef<HTMLInputElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  const payerBtn = useRef<HTMLButtonElement>(null);
  const cur = v.currency;
  const shares = splitShares(amount ?? 0, v.split_how, v.split_people);
  const payer = payerKey(v, selfId);
  const keyOf = (p: FormValues["split_people"][number]) =>
    p.person_id || `new:${p.name}`;
  const payerName =
    payer === ""
      ? "you"
      : (v.split_people.find((p) => keyOf(p) === payer)?.name ??
        app.maps.person.get(payer)?.name ??
        v.paid_by_name ??
        "someone");
  const youPaid = payer === "";

  const setPayer = (key: string) =>
    setV((s) =>
      key.startsWith("new:")
        ? { ...s, paid_by_id: "", paid_by_name: key.slice(4) }
        : { ...s, paid_by_id: key || selfId, paid_by_name: "" },
    );

  const addPerson = (person_id: string, name: string) =>
    setV((s) => {
      const exists = s.split_people.some((p) =>
        person_id
          ? p.person_id === person_id
          : !p.person_id && p.name.toLowerCase() === name.toLowerCase(),
      );
      if (exists) return s;
      const val = s.split_how === "equal" ? "" : "0";
      return {
        ...s,
        split_people: [...s.split_people, { person_id, name, val }],
      };
    });

  const removePerson = (i: number) =>
    setV((s) => {
      const gone = s.split_people[i];
      const people = s.split_people.filter((_, j) => j !== i);
      const payerGone = gone && payerKey(s, selfId) === keyOf(gone);
      return {
        ...s,
        split_people: people,
        ...(payerGone ? { paid_by_id: selfId, paid_by_name: "" } : {}),
      };
    });

  const setHow = (how: SplitHow) =>
    setV((s) => {
      const vals = evenValues(amount ?? 0, how, s.split_people.length);
      return {
        ...s,
        split_how: how,
        split_people: s.split_people.map((p, i) => ({ ...p, val: vals[i] })),
      };
    });

  const candidates = app.people.filter(
    (p) =>
      !p.archived &&
      !p.is_self &&
      !v.split_people.some((x) => x.person_id === p.id),
  );
  const focusAdd = () => setTimeout(() => addBtn.current?.focus(), 0);
  const money = (n: number | null | undefined) =>
    n != null ? formatMoney(n, cur) : "—";

  return (
    <div className="rounded-card border border-border bg-surface-2 p-compact">
      <ToggleRow
        id="split-on"
        checked={v.split}
        onChange={(on) => {
          setV((s) => ({ ...s, split: on }));
          // turning it on goes straight to picking who, even if people are left from before
          if (on) setTimeout(() => setWheel("people"), 0);
          else setWheel(null);
        }}
        icon={<Split size={16} />}
        title="Split with someone"
        detail="Only your share counts toward your spending"
      />
      {v.split ? (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              ariaLabel="How to split"
              size="sm"
              value={v.split_how}
              onChange={setHow}
              options={[
                { value: "equal", label: "Equally" },
                { value: "amount", label: "Amounts" },
                { value: "percent", label: "%" },
              ]}
            />
            <div className="relative">
              <button
                ref={payerBtn}
                type="button"
                aria-haspopup="listbox"
                aria-expanded={wheel === "payer"}
                onClick={() => setWheel("payer")}
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-sm transition-colors hover:bg-surface-3"
              >
                <span className="text-muted">Paid by</span>{" "}
                <span className="font-medium">{payerName}</span>
                <ChevronDown size={16} className="text-muted" />
              </button>
              {wheel === "payer" ? (
                <WheelPicker
                  label="Paid by"
                  value={payer}
                  items={[
                    { key: "", main: "You" },
                    ...v.split_people.map((p) => ({
                      key: keyOf(p),
                      main: p.name,
                    })),
                  ]}
                  onPick={(k) => {
                    setPayer(k);
                    setWheel(null);
                    payerBtn.current?.focus();
                  }}
                  onCancel={() => {
                    setWheel(null);
                    payerBtn.current?.focus();
                  }}
                />
              ) : null}
            </div>
          </div>

          <ul className="mt-3 divide-y divide-border border-t border-border">
            <li className="flex items-center gap-3 py-2">
              <Avatar text="You" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">You</span>
                <span className="block truncate text-xs text-faint">
                  {youPaid
                    ? `paid ${amount ? formatMoney(amount, cur) : ""}`
                    : `you owe ${payerName}`}
                  {v.split_how !== "equal" ? " · what's left" : ""}
                </span>
              </span>
              {v.split_how === "percent" && shares ? (
                <span className="text-xs text-faint">{shares.myPct}%</span>
              ) : null}
              <span className="money text-sm">{money(shares?.me)}</span>
              <span className="w-7" />
            </li>
            {v.split_people.map((p, i) => {
              const key = keyOf(p);
              const line = youPaid
                ? "owes you"
                : payer === key
                  ? "paid"
                  : `owes ${payerName}`;
              return (
                <li key={key} className="flex items-center gap-3 py-2">
                  <Avatar text={monogram(p.name)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {p.name}
                    </span>
                    <span className="block truncate text-xs text-faint">
                      {line}
                      {v.split_how === "percent" && shares
                        ? ` · ${formatMoney(shares.others[i], cur)}`
                        : ""}
                    </span>
                  </span>
                  {v.split_how === "equal" ? (
                    <span className="money text-sm">
                      {money(shares?.others[i])}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1">
                      <input
                        aria-label={
                          v.split_how === "amount"
                            ? `${p.name}'s share`
                            : `${p.name}'s percent`
                        }
                        inputMode="decimal"
                        value={p.val}
                        placeholder="0"
                        onChange={(e) => {
                          const val = e.target.value.replace(/[^0-9.]/g, "");
                          setV((s) => ({
                            ...s,
                            split_people: s.split_people.map((x, j) =>
                              j === i ? { ...x, val } : x,
                            ),
                          }));
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== "Enter" || e.metaKey || e.ctrlKey)
                            return;
                          e.preventDefault();
                          const next = e.currentTarget
                            .closest("li")
                            ?.nextElementSibling?.querySelector("input");
                          if (next) next.focus();
                          else addBtn.current?.focus();
                        }}
                        className="money h-9 w-24 rounded-control border border-border bg-surface px-3 text-right text-sm outline-none focus:border-accent"
                      />
                      {v.split_how === "percent" ? (
                        <span className="text-xs text-faint">%</span>
                      ) : null}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => removePerson(i)}
                    aria-label={`Remove ${p.name}`}
                    className="grid h-7 w-7 place-items-center rounded-inset text-faint transition-colors hover:bg-surface-3 hover:text-text"
                  >
                    <X size={16} />
                  </button>
                </li>
              );
            })}
            {adding ? (
              <li className="flex items-center gap-3 py-2">
                <Avatar text="+" />
                <input
                  ref={newName}
                  autoFocus
                  aria-label="New person's name"
                  placeholder="Name, then Enter"
                  maxLength={60}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setAdding(false);
                      focusAdd();
                    }
                    if (e.key !== "Enter" || e.metaKey || e.ctrlKey) return;
                    e.preventDefault();
                    const name = e.currentTarget.value
                      .trim()
                      .replace(/\s+/g, " ");
                    if (!name) return;
                    const known = app.people.find(
                      (x) => x.name.toLowerCase() === name.toLowerCase(),
                    );
                    if (known?.is_self) return;
                    addPerson(known?.id ?? "", known?.name ?? name);
                    setAdding(false);
                    focusAdd();
                  }}
                  className="h-9 min-w-0 flex-1 rounded-control border border-border bg-surface px-3 text-sm outline-none focus:border-accent"
                />
              </li>
            ) : null}
          </ul>

          {/* Add person on the left, the running summary beside it */}
          <div className="mt-2 flex items-center gap-3">
            <div className="relative shrink-0">
              <button
                ref={addBtn}
                type="button"
                aria-haspopup="listbox"
                aria-expanded={wheel === "people"}
                onClick={() => setWheel("people")}
                className="inline-flex h-9 items-center rounded-control border border-dashed border-border px-3 text-sm text-muted transition-colors hover:bg-surface-3 hover:text-text"
              >
                + Add person
              </button>
              {wheel === "people" ? (
                <WheelPicker
                  label="Add person"
                outside="cancel"
                  value={candidates[0]?.id ?? NEW}
                  items={[
                    ...candidates.map((p) => ({ key: p.id, main: p.name })),
                    { key: NEW, main: "New person", sub: "type a name" },
                  ]}
                  onPick={(k) => {
                    setWheel(null);
                    if (k === NEW) return setAdding(true);
                    const p = app.maps.person.get(k);
                    if (p) addPerson(p.id, p.name);
                    focusAdd();
                  }}
                  onCancel={(how) => {
                    setWheel(null);
                    if (how === "key") focusAdd();
                  }}
                />
              ) : null}
            </div>

            <p
              className={cn(
                "min-w-0 flex-1 text-right text-sm",
                shares?.over ? "text-bad" : "text-muted",
              )}
            >
              {!v.split_people.length ? (
                "Add who you split it with"
              ) : !shares ? (
                "Enter an amount to see the shares"
              ) : shares.over ? (
                `Shares add up to more than ${formatMoney(amount ?? 0, cur)}. Lower someone's share`
              ) : youPaid ? (
                <>
                  You get back{" "}
                  <span className="money text-text">
                    {formatMoney(amount! - shares.me, cur)}
                  </span>{" "}
                  ·{" "}
                  <span className="money text-text">
                    {formatMoney(shares.me, cur)}
                  </span>{" "}
                  counts as your spending
                </>
              ) : (
                <>
                  You owe {payerName}{" "}
                  <span className="money text-text">
                    {formatMoney(shares.me, cur)}
                  </span>
                  , and that counts as your spending
                </>
              )}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Avatar({ text }: { text: string }) {
  return (
    <span
      aria-hidden
      className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-surface-3 text-xs font-medium"
    >
      {text}
    </span>
  );
}
