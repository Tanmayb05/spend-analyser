"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const authorizationId = z.string().trim().min(1).max(200);

/** Approve or deny an OAuth authorization request, then send the browser back to the client. */
async function decide(form: FormData, approve: boolean) {
  const parsed = authorizationId.safeParse(form.get("authorization_id"));
  if (!parsed.success) redirect("/oauth/consent?error=missing");

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) redirect(`/login?next=${encodeURIComponent(`/oauth/consent?authorization_id=${parsed.data}`)}`);

  const { data, error } = approve
    ? await supabase.auth.oauth.approveAuthorization(parsed.data, { skipBrowserRedirect: true })
    : await supabase.auth.oauth.denyAuthorization(parsed.data, { skipBrowserRedirect: true });

  if (error || !data?.redirect_url) {
    console.error("oauth consent", approve ? "approve" : "deny", error?.code ?? "no_redirect");
    redirect(`/oauth/consent?error=expired`);
  }
  redirect(data.redirect_url);
}

export async function approveConsent(form: FormData) {
  await decide(form, true);
}

export async function denyConsent(form: FormData) {
  await decide(form, false);
}
