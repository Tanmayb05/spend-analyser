import { describe, expect, it } from "vitest";
import { dayIn } from "@/lib/dates";

describe("dayIn", () => {
  it("gives the calendar day in the zone, not the UTC date", () => {
    expect(dayIn("2026-12-01T03:00:00Z", "America/New_York")).toBe("2026-11-30");
    expect(dayIn("2026-11-30T20:00:00Z", "Asia/Kolkata")).toBe("2026-12-01");
    expect(dayIn("2026-11-30T20:00:00Z", "UTC")).toBe("2026-11-30");
  });
});
