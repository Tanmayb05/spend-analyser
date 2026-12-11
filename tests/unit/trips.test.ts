import { describe, expect, it } from "vitest";
import { hashString, isTripEnded } from "@/lib/trips";

describe("trip helpers", () => {
  it("treats a trip as ended only when its end date is before today", () => {
    expect(isTripEnded("2026-03-01", "2026-11-24")).toBe(true);
    expect(isTripEnded("2026-11-24", "2026-11-24")).toBe(false);
    expect(isTripEnded("2027-01-01", "2026-11-24")).toBe(false);
    expect(isTripEnded(null, "2026-11-24")).toBe(false);
    expect(isTripEnded(undefined, "2026-11-24")).toBe(false);
  });
  it("hashes deterministically", () => {
    expect(hashString("abc")).toBe(hashString("abc"));
    expect(hashString("abc")).not.toBe(hashString("abd"));
  });
});
