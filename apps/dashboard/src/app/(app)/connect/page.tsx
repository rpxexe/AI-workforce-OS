"use client";

import { API_SCOPE_LABELS, API_SCOPES, OAUTH_TOKEN_DAYS, type ApiScope, type OAuthClientInfo } from "@workforce/shared";
import { ShieldCheck, TriangleAlert, Unplug } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { Choices, WorkspacePicker } from "@/components/developer/developer-api";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin, useWorkspaces } from "@/lib/workspace";

/** On by default: reading only. What reaches people or changes things is the admin's own choice. */
const READ_SCOPES = API_SCOPES.filter((s) => s.endsWith(":read"));

/** Where an AI tool (Claude, Cursor, ...) sends an admin to approve its access over MCP: the OAuth authorization page. */
function Connect() {
  const query = useSearchParams();
  const api = useApi();
  const isAdmin = useIsAdmin();
  const { workspace } = useWorkspaces();
  const clientId = query.get("client_id") ?? "";
  const redirectUri = query.get("redirect_uri") ?? "";
  const codeChallenge = query.get("code_challenge") ?? "";
  const state = query.get("state") ?? undefined;
  const valid = clientId && redirectUri && codeChallenge && query.get("response_type") === "code" && query.get("code_challenge_method") === "S256";
  const client = useApiQuery<OAuthClientInfo>(isAdmin && valid ? `/oauth/client?${new URLSearchParams({ clientId, redirectUri })}` : null);
  const [picked, setPicked] = useState<string>();
  const [scopes, setScopes] = useState<ApiScope[]>(READ_SCOPES);
  const [busy, setBusy] = useState(false);
  const workspaceId = picked ?? workspace?.id ?? "";

  if (!isAdmin) return <EmptyState icon={ShieldCheck} title="Ask an admin" description="Only organization admins can connect an app." />;
  if (!valid) return <EmptyState icon={Unplug} title="This link is incomplete" description="Start again from the app you want to connect." />;
  if (client.error) return <ErrorState message={client.error.message} />;

  const approve = async () => {
    setBusy(true);
    try {
      const { redirectTo } = await api<{ redirectTo: string }>("/oauth/approve", {
        method: "POST",
        body: { clientId, redirectUri, codeChallenge, state, workspaceId, scopes },
      });
      // The API checked this address against the app's registration.
      window.location.assign(redirectTo);
    } catch {
      setBusy(false); // The toast in useApi shows why it failed.
    }
  };

  return (
    <Skullet loading={!client.data} id="connect-app" label="Loading the app">
      <Card className="mx-auto w-full max-w-xl">
        <CardHeader>
          <CardTitle>Connect {client.data?.name ?? "Sample app"}?</CardTitle>
          <CardDescription>It will be able to use one workspace for {OAUTH_TOKEN_DAYS} days. You can stop it at any time under Settings, API Keys.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <Alert>
            <TriangleAlert aria-hidden />
            <AlertTitle>Continue only if you started this</AlertTitle>
            <AlertDescription>
              <p>
                The app chose its own name. Access is sent to <code className="font-mono text-xs break-all">{redirectUri}</code>.
              </p>
            </AlertDescription>
          </Alert>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="workspace">Workspace</Label>
            <WorkspacePicker value={workspaceId} onChange={setPicked} />
          </div>
          <div className="flex flex-col gap-3">
            <h2 className="text-sm font-medium">What it may do</h2>
            <Choices all={API_SCOPES} labels={API_SCOPE_LABELS} value={scopes} onChange={setScopes} idPrefix="connect" />
          </div>
        </CardContent>
        <CardFooter className="justify-end gap-2">
          <Button onClick={() => void approve()} disabled={busy || !workspaceId || scopes.length === 0}>
            {busy ? "Connecting" : "Allow access"}
          </Button>
        </CardFooter>
      </Card>
    </Skullet>
  );
}

export default function ConnectPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <Connect />
    </Suspense>
  );
}
