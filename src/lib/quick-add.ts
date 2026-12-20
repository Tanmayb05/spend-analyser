/**
 * Quick add from a link: iOS Shortcuts (or any bookmark) open the app with `?new=1` and the add sheet opens filled in.
 * The link only fills the sheet; nothing is saved until the user taps Save, so a crafted link can't add entries.
 *
 *   ?new=1&amount=5&category=Dining%20%26%20Drinks&note=Coffee   form, filled in
 *   ?new=1&type=income&amount=200&category=Side%20Hustle          income works the same way
 *   ?new=1&describe=12%20lunch%20at%20chipotle                    Describe it, with the text typed in (voice Shortcuts)
 *   ?new=1                                                        a plain new entry
 */

export const QUICK_ADD_KEYS = ["new", "type", "amount", "category", "note", "date", "describe"] as const;

type CategoryRef = { id: string; name: string; kind: string; archived: boolean };

export type QuickAdd =
  | { mode: "form"; preset: Record<string, string> }
  | { mode: "describe"; text: string }
  | { mode: "blank" };

const MAX_AMOUNT = 10_000_000;

function amountOf(raw: string | null): string | null {
  if (!raw) return null;
  const n = Number(raw.trim().replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n <= 0 || n > MAX_AMOUNT) return null;
  return String(Math.round(n * 100) / 100);
}

function dateOf(raw: string | null): string | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw ? null : raw;
}

/** Category by id or by name (case and spacing ignored), active and of the right kind only. */
function categoryOf(raw: string | null, kind: string, categories: CategoryRef[]): string | null {
  const want = raw?.trim().toLowerCase().replace(/\s+/g, " ");
  if (!want) return null;
  const pool = categories.filter((c) => !c.archived && c.kind === kind);
  return (pool.find((c) => c.id === raw?.trim()) ?? pool.find((c) => c.name.trim().toLowerCase().replace(/\s+/g, " ") === want))?.id ?? null;
}

/** Reads a quick-add link. Returns null when the URL is not one (no `new=1`). Bad values are dropped, not guessed. */
export function parseQuickAdd(params: URLSearchParams, categories: CategoryRef[]): QuickAdd | null {
  if (params.get("new") !== "1") return null;

  const describe = params.get("describe")?.trim().slice(0, 500);
  if (describe) return { mode: "describe", text: describe };

  const type = params.get("type") === "income" ? "income" : "expense";
  const preset: Record<string, string> = {};
  const amount = amountOf(params.get("amount"));
  const category = categoryOf(params.get("category"), type, categories);
  const note = params.get("note")?.trim().slice(0, 200);
  const date = dateOf(params.get("date"));
  if (amount) preset.amount = amount;
  if (category) preset.category_id = category;
  if (note) preset.description = note;
  if (date) preset.date = date;
  if (Object.keys(preset).length === 0 && type === "expense") return { mode: "blank" };
  preset.type = type;
  return { mode: "form", preset };
}
