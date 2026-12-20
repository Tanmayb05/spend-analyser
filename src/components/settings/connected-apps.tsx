import { format } from "date-fns";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/supabase/server";
import { revokeConnectedApp } from "@/app/(app)/settings/actions";

/** Apps the user approved on /oauth/consent (for example the Claude connector), with a way to remove each. */
export async function ConnectedApps() {
  const { supabase } = await requireUser();
  const { data, error } = await supabase.auth.oauth.listGrants();
  const grants = error ? [] : (data ?? []);

  return (
    <Card>
      <CardHeader title="Connected apps" subtitle="Apps you allowed to read and add to your data. Removing one signs it out" />
      {error ? (
        <p className="text-sm text-faint">Couldn&apos;t load connected apps</p>
      ) : grants.length === 0 ? (
        <p className="text-sm text-faint">No apps connected</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {grants.map((g) => (
            <li key={g.client.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{g.client.name || "Unnamed app"}</p>
                <p className="text-xs text-faint">Allowed {format(new Date(g.granted_at), "MMM d, yyyy")}</p>
              </div>
              <form action={revokeConnectedApp}>
                <input type="hidden" name="client_id" value={g.client.id} />
                <Button type="submit" variant="danger" size="sm">Remove</Button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
