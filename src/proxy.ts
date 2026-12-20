import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

/** Bearer-token routes (MCP connector) and OAuth discovery: no cookie session, no login redirect. */
const isTokenRoute = (path: string) => path === "/mcp" || path.startsWith("/mcp/") || path.startsWith("/.well-known/");

export async function proxy(request: NextRequest) {
  if (isTokenRoute(request.nextUrl.pathname)) return NextResponse.next();
  return updateSession(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|icons/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|mp4)$).*)"],
};
