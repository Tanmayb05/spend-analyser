import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { Database } from "@/lib/supabase/database.types";

const supabaseUrl = () => process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publishableKey = () => process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

/** Issuer of the Supabase OAuth 2.1 server; listed in the protected-resource metadata. */
export const authIssuer = () => `${supabaseUrl()}/auth/v1`;

/** A Supabase client that acts as the token's user, so RLS and the OAuth request guard apply. */
export function clientForToken(token: string): SupabaseClient<Database> {
  return createClient<Database>(supabaseUrl(), publishableKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/**
 * Verifies a bearer token for the MCP route. Accepts only tokens the Supabase OAuth server issued
 * to a client (they carry `client_id`), so a normal web session token can't be replayed here.
 * Revocation is enforced in the database (private.oauth_request_guard checks the session still exists).
 */
export async function verifyMcpToken(_req: Request, token?: string): Promise<AuthInfo | undefined> {
  if (!token) return undefined;
  const supabase = clientForToken(token);
  const { data, error } = await supabase.auth.getClaims(token);
  const claims = data?.claims as Record<string, unknown> | undefined;
  if (error || !claims?.sub) return undefined;
  if (claims.iss !== authIssuer()) return undefined;
  const clientId = typeof claims.client_id === "string" ? claims.client_id : "";
  if (!clientId) return undefined;

  return {
    token,
    clientId,
    scopes: typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [],
    expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
    extra: { userId: claims.sub as string },
  };
}
