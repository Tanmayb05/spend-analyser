import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "@/lib/quick-add";

const cats = [
  { id: "c-dining", name: "Dining & Drinks", kind: "expense", archived: false },
  { id: "c-groc", name: "Groceries", kind: "expense", archived: false },
  { id: "c-old", name: "Old Stuff", kind: "expense", archived: true },
  { id: "c-side", name: "Side Hustle", kind: "income", archived: false },
];
const q = (s: string) => parseQuickAdd(new URLSearchParams(s), cats);

describe("parseQuickAdd", () => {
  it("ignores URLs without new=1", () => {
    expect(q("amount=5")).toBeNull();
    expect(q("new=true&amount=5")).toBeNull();
  });

  it("fills an expense by category name, case and spacing ignored", () => {
    expect(q("new=1&amount=5&category=dining%20%26%20%20drinks&note=Coffee")).toEqual({
      mode: "form",
      preset: { type: "expense", amount: "5", category_id: "c-dining", description: "Coffee" },
    });
  });

  it("accepts a category id and an income type", () => {
    expect(q("new=1&type=income&amount=200&category=c-side")).toEqual({ mode: "form", preset: { type: "income", amount: "200", category_id: "c-side" } });
  });

  it("does not match a category of the other kind or an archived one", () => {
    expect(q("new=1&type=income&amount=5&category=Groceries")).toEqual({ mode: "form", preset: { type: "income", amount: "5" } });
    expect(q("new=1&amount=5&category=Old%20Stuff")).toEqual({ mode: "form", preset: { type: "expense", amount: "5" } });
  });

  it("cleans amounts and drops bad ones", () => {
    expect(q("new=1&amount=%241%2C234.567")).toEqual({ mode: "form", preset: { type: "expense", amount: "1234.57" } });
    expect(q("new=1&amount=-5")).toEqual({ mode: "blank" });
    expect(q("new=1&amount=abc")).toEqual({ mode: "blank" });
    expect(q("new=1&amount=0")).toEqual({ mode: "blank" });
  });

  it("keeps only real dates", () => {
    expect(q("new=1&amount=5&date=2026-12-19")).toEqual({ mode: "form", preset: { type: "expense", amount: "5", date: "2026-12-19" } });
    expect(q("new=1&amount=5&date=2026-02-30")).toEqual({ mode: "form", preset: { type: "expense", amount: "5" } });
  });

  it("opens Describe it with the text, ahead of other fields", () => {
    expect(q("new=1&describe=%2012%20lunch%20at%20chipotle%20&amount=5")).toEqual({ mode: "describe", text: "12 lunch at chipotle" });
    expect(q(`new=1&describe=${"a".repeat(600)}`)).toEqual({ mode: "describe", text: "a".repeat(500) });
  });

  it("opens a plain sheet for new=1 alone", () => {
    expect(q("new=1")).toEqual({ mode: "blank" });
    expect(q("new=1&describe=%20%20")).toEqual({ mode: "blank" });
  });
});
