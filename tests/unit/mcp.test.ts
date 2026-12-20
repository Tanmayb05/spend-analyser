import { beforeEach, describe, expect, it, vi } from "vitest";

const getClaims = vi.fn();
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getClaims } }) }));

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.test";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "pk";

const { verifyMcpToken } = await import("@/lib/mcp/auth");
const { friendly, ToolError } = await import("@/lib/mcp/tools");

const req = new Request("http://app.test/mcp");
const claims = (c: Record<string, unknown>) => getClaims.mockResolvedValue({ data: { claims: c }, error: null });

describe("verifyMcpToken", () => {
  beforeEach(() => getClaims.mockReset());

  it("returns nothing without a token", async () => {
    expect(await verifyMcpToken(req)).toBeUndefined();
    expect(getClaims).not.toHaveBeenCalled();
  });

  it("accepts an OAuth client token", async () => {
    claims({ sub: "u1", iss: "http://sb.test/auth/v1", client_id: "c1", scope: "openid email", exp: 2_000_000_000 });
    const info = await verifyMcpToken(req, "t");
    expect(info).toMatchObject({ token: "t", clientId: "c1", scopes: ["openid", "email"], expiresAt: 2_000_000_000, extra: { userId: "u1" } });
  });

  it("refuses a web session token (no client_id)", async () => {
    claims({ sub: "u1", iss: "http://sb.test/auth/v1" });
    expect(await verifyMcpToken(req, "t")).toBeUndefined();
  });

  it("refuses a token from another issuer", async () => {
    claims({ sub: "u1", iss: "http://evil.test/auth/v1", client_id: "c1" });
    expect(await verifyMcpToken(req, "t")).toBeUndefined();
  });

  it("refuses an invalid token", async () => {
    getClaims.mockResolvedValue({ data: null, error: new Error("bad jwt") });
    expect(await verifyMcpToken(req, "t")).toBeUndefined();
  });
});

describe("friendly", () => {
  it("maps database errors to widget-safe messages", () => {
    expect(friendly({ code: "PT401", message: "x" }).message).toBe("Access was removed. Connect the app again");
    expect(friendly({ code: "PT429", message: "x" }).message).toBe("Too many entries added. Try again later");
    expect(friendly({ code: "22023", message: "Category not found" }).message).toBe("Category not found");
    expect(friendly({ code: "23505", message: "duplicate key value violates secret_index" }).message).toBe("Something went wrong. Try again");
    expect(friendly({ code: "22023", message: "m" })).toBeInstanceOf(ToolError);
  });
});
