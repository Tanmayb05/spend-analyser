import { describe, expect, it } from "vitest";
import { evenValues, splitShares, valuesFromShares } from "@/lib/split";

describe("splitShares", () => {
  it("is null without people or amount", () => {
    expect(splitShares(90, "equal", [])).toBeNull();
    expect(splitShares(0, "equal", [{ val: "" }])).toBeNull();
  });
  it("splits equally and gives you the leftover cents", () => {
    expect(splitShares(100, "equal", [{ val: "" }, { val: "" }])).toMatchObject({ me: 33.34, others: [33.33, 33.33], over: false });
  });
  it("amounts: yours is what's left", () => {
    expect(splitShares(90, "amount", [{ val: "50" }, { val: "" }])).toMatchObject({ me: 40, others: [50, 0], over: false });
    expect(splitShares(90, "amount", [{ val: "50" }, { val: "60" }])?.over).toBe(true);
  });
  it("percent: yours is 100 minus the rest", () => {
    const s = splitShares(90, "percent", [{ val: "33.33" }, { val: "33.33" }])!;
    expect(s.others).toEqual([30, 30]);
    expect(s.me).toBe(30);
    expect(s.myPct).toBe(33.34);
  });
});

describe("split values", () => {
  it("starts new modes from an even split", () => {
    expect(evenValues(90, "amount", 2)).toEqual(["30.00", "30.00"]);
    expect(evenValues(90, "percent", 2)).toEqual(["33.33", "33.33"]);
    expect(evenValues(90, "equal", 2)).toEqual(["", ""]);
  });
  it("turns saved shares back into typed values", () => {
    expect(valuesFromShares(80, "amount", [20])).toEqual(["20.00"]);
    expect(valuesFromShares(80, "percent", [20])).toEqual(["25"]);
  });
});
