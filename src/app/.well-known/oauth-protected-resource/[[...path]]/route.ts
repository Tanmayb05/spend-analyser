import { metadataCorsOptionsRequestHandler, protectedResourceHandler } from "mcp-handler";
import { authIssuer } from "@/lib/mcp/auth";

// RFC 9728 protected-resource metadata for the MCP endpoint (/mcp). Served at
// /.well-known/oauth-protected-resource/mcp (path form) and at the bare path for older clients.
// Points MCP clients such as Claude at the Supabase OAuth 2.1 server.
export function GET(req: Request) {
  return protectedResourceHandler({ authServerUrls: [authIssuer()] })(req);
}

export const OPTIONS = metadataCorsOptionsRequestHandler();
