import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { verifyMcpToken } from "@/lib/mcp/auth";
import { registerTools } from "@/lib/mcp/server";

// MCP endpoint for the Claude connector (Home Screen widget): https://<host>/mcp
// Bearer tokens come from the Supabase OAuth 2.1 server; see docs/widget-mcp-plan.md.
const handler = createMcpHandler(registerTools, {
  serverInfo: { name: "spend-analyser", version: "1.0.0" },
});

const authed = withMcpAuth(handler, verifyMcpToken, {
  required: true,
  resourceMetadataPath: "/.well-known/oauth-protected-resource/mcp",
});

export { authed as GET, authed as POST, authed as DELETE };
