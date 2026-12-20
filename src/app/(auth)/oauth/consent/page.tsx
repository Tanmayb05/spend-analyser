import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { approveConsent, denyConsent } from "./actions";

export const metadata: Metadata = { title: "Allow access" };

const SCOPE_LABELS: Record<string, string> = {
  openid: "Confirm who you are",
  email: "See your email address",
  profile: "See your name",
  phone: "See your phone number",
  offline_access: "Stay connected until you remove it",
};

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function Problem({ title, body }: { title: string; body: string }) {
  return (
    <>
      <h1 className="mb-2 text-2xl font-medium">{title}</h1>
      <p className="text-sm text-muted">{body}</p>
    </>
  );
}

export default async function ConsentPage({ searchParams }: PageProps<"/oauth/consent">) {
  const sp = await searchParams;
  const id = typeof sp.authorization_id === "string" ? sp.authorization_id : "";

  if (sp.error === "expired") {
    return <Problem title="Request expired" body="Start the connection again from the app that asked for access" />;
  }
  if (!id) {
    return <Problem title="Nothing to approve" body="This page opens when another app asks to connect to your Spend Analyser account" />;
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (error || !data) {
    return <Problem title="Request expired" body="Start the connection again from the app that asked for access" />;
  }
  // Already approved earlier: Supabase hands back the redirect straight away.
  if (!("authorization_id" in data)) redirect(data.redirect_url);

  const scopes = (data.scope ?? "").split(" ").filter(Boolean);
  const clientName = data.client.name || hostOf(data.redirect_uri);

  return (
    <>
      <h1 className="mb-2 text-2xl font-medium">Allow {clientName} to use your account?</h1>
      <p className="mb-6 text-sm text-muted">
        Signed in as <span className="text-text">{data.user.email}</span>
      </p>

      <div className="mb-6 space-y-4 text-sm">
        <div>
          <p className="text-label text-muted">It will be able to</p>
          <ul className="mt-2 divide-y divide-border border-y border-border">
            <li className="py-2">Read and add to your transactions, categories and summaries, as you</li>
            {scopes.map((s) => (
              <li key={s} className="py-2">{SCOPE_LABELS[s] ?? s}</li>
            ))}
          </ul>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-faint">Sends you back to</dt>
          <dd className="break-all text-muted">{data.redirect_uri}</dd>
          {data.client.uri ? (
            <>
              <dt className="text-faint">Website</dt>
              <dd className="break-all text-muted">{hostOf(data.client.uri)}</dd>
            </>
          ) : null}
        </dl>
        <p className="text-faint">Only allow apps you set up yourself. You can remove access later in Settings, Security</p>
      </div>

      <div className="flex gap-2">
        <form action={denyConsent} className="flex-1">
          <input type="hidden" name="authorization_id" value={data.authorization_id} />
          <Button type="submit" variant="outline" className="w-full">Deny</Button>
        </form>
        <form action={approveConsent} className="flex-1">
          <input type="hidden" name="authorization_id" value={data.authorization_id} />
          <Button type="submit" variant="accent" className="w-full">Allow</Button>
        </form>
      </div>
    </>
  );
}
