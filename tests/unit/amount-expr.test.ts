import { describe, expect, it } from "vitest";
import { evalAmount, isMathExpr } from "@/lib/amount-expr";

describe("evalAmount", () => {
  it("reads plain amounts", () => {
    expect(evalAmount("12")).toBe(12);
    expect(evalAmount("12.5")).toBe(12.5);
    expect(evalAmount("$1,200.50")).toBe(1200.5);
    expect(evalAmount("12,50")).toBe(12.5);
    expect(evalAmount(".5")).toBe(0.5);
  });
  it("does sums with the usual order", () => {
    expect(evalAmount("24.99+3.50")).toBe(28.49);
    expect(evalAmount("3x4.25")).toBe(12.75);
    expect(evalAmount("3 × 4 + 1")).toBe(13);
    expect(evalAmount("120÷3")).toBe(40);
    expect(evalAmount("(10+5)*2")).toBe(30);
    expect(evalAmount("0.1+0.2")).toBe(0.3);
  });
  it("rejects anything else", () => {
    expect(evalAmount("")).toBeNull();
    expect(evalAmount("abc")).toBeNull();
    expect(evalAmount("12+")).toBeNull();
    expect(evalAmount("1/0")).toBeNull();
    expect(evalAmount("alert(1)")).toBeNull();
  });
  it("knows math from a plain number", () => {
    expect(isMathExpr("12+3")).toBe(true);
    expect(isMathExpr("-12")).toBe(false);
    expect(isMathExpr("12.50")).toBe(false);
  });
});
