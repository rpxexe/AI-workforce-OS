"use client";

// "Test on WhatsApp": two QR codes for the platform's Twilio sandbox. Hidden when the server has no sandbox (404).
import { ExternalLink, RefreshCw } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiRequestError, useApi } from "@/lib/api";

type Sandbox = { number: string; joinText: string; joinUrl: string; testText: string; testUrl: string; expiresAt: string };

function Step({ n, title, text, url }: { n: number; title: string; text: string; url: string }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm font-medium">
        {n}. {title}
      </p>
      {/* QR scanners need dark modules on white, in either theme: not a theme token on purpose. */}
      <div className="rounded-lg border bg-white p-3">
        <QRCodeSVG value={url} size={152} />
      </div>
      <Button variant="link" size="sm" className="h-auto p-0" asChild>
        <a href={url} target="_blank" rel="noreferrer">
          Open on this device <ExternalLink />
        </a>
      </Button>
      <p className="text-xs text-muted-foreground">
        Or send <code className="rounded bg-muted px-1 py-0.5">{text}</code> yourself.
      </p>
    </div>
  );
}

export function WhatsAppSandbox({ workspaceId, employeeId }: { workspaceId: string; employeeId: string }) {
  const api = useApi();
  const [state, setState] = useState<{ status: "loading" } | { status: "hidden" } | { status: "error"; message: string } | { status: "ready"; sandbox: Sandbox }>({ status: "loading" });
  const load = useCallback(
    () =>
      api<Sandbox>(`/workspaces/${workspaceId}/employees/${employeeId}/whatsapp-sandbox`, { method: "POST" })
        .then((sandbox) => setState({ status: "ready", sandbox }))
        .catch((err: unknown) => setState(err instanceof ApiRequestError && err.status === 404 ? { status: "hidden" } : { status: "error", message: err instanceof Error ? err.message : "Could not load" })),
    [api, workspaceId, employeeId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (state.status === "hidden") return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Test on WhatsApp</CardTitle>
        <CardDescription>Try this employee on your own phone in a minute, without a WhatsApp number of your own. The test lasts 24 hours.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {state.status === "loading" && <Skeleton className="h-48 w-full" />}
        {state.status === "error" && <p className="text-sm text-destructive">{state.message}</p>}
        {state.status === "ready" && (
          <>
            <div className="flex flex-wrap gap-8">
              <Step n={1} title="Join the sandbox" text={state.sandbox.joinText} url={state.sandbox.joinUrl} />
              <Step n={2} title="Connect to this employee" text={state.sandbox.testText} url={state.sandbox.testUrl} />
            </div>
            <p className="text-xs text-muted-foreground">
              Scan with your phone camera and press send in WhatsApp, step 1 first. The second code works for 15 minutes and once.
            </p>
          </>
        )}
        <Button variant="outline" size="sm" className="self-start" onClick={() => void load()}>
          <RefreshCw /> New code
        </Button>
      </CardContent>
    </Card>
  );
}
