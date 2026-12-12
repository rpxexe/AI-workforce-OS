"use client";

import type { BridgeAfterCall, BridgeFallback, PhoneNumberInfo, RoutingOutcome } from "@workforce/shared";
import { KeyRound, Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApi } from "@/lib/api";

const OUTCOME_LABELS: Record<RoutingOutcome["outcome"], string> = {
  bridge: "Bridged",
  no_number: "No number (fallback)",
  error: "Error (fallback)",
  timeout: "Too slow (fallback)",
};
export const outcomeLabel = (o: RoutingOutcome) => `${OUTCOME_LABELS[o.outcome]}${o.status ? `, HTTP ${o.status}` : ""}, ${o.latencyMs} ms`;

/**
 * How one number routes calls: to the AI employee, or bridged to the person the organization's routing webhook names
 * (human bridge). The routing secret is shown once, when it is made.
 */
export function NumberRouting({ base, number, canEdit, onSaved }: { base: string; number: PhoneNumberInfo; canEdit: boolean; onSaved: () => void }) {
  const api = useApi();
  const [routing, setRouting] = useState(number.routing);
  const [url, setUrl] = useState(number.routingUrl ?? "");
  const [fallback, setFallback] = useState<BridgeFallback>(number.bridgeFallback);
  const [after, setAfter] = useState<BridgeAfterCall>(number.bridgeAfterCall);
  const [secret, setSecret] = useState<string | null>(null);
  const [test, setTest] = useState<(RoutingOutcome & { to?: string }) | null>(null);
  const [busy, setBusy] = useState<"save" | "rotate" | "test">();
  const id = `routing-${number.id}`;

  if (!canEdit)
    return number.routing === "bridge" ? <p className="text-xs text-muted-foreground">Calls are bridged to a person ({number.routingUrl}).</p> : null;

  const run = async (what: typeof busy, action: () => Promise<void>) => {
    setBusy(what);
    try {
      await action();
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(undefined);
    }
  };
  const changed = routing !== number.routing || url.trim() !== (number.routingUrl ?? "") || fallback !== number.bridgeFallback || after !== number.bridgeAfterCall;
  const save = (event: FormEvent) => {
    event.preventDefault();
    void run("save", async () => {
      const saved = await api<PhoneNumberInfo>(`${base}/phone-numbers/${number.id}`, {
        method: "PATCH",
        body: { routing, routingUrl: url.trim() || null, bridgeFallback: fallback, bridgeAfterCall: after },
        toast: "Call routing saved",
      });
      if (saved.routingSecret) setSecret(saved.routingSecret);
      onSaved();
    });
  };
  const rotate = () =>
    void run("rotate", async () => {
      const { secret } = await api<{ secret: string }>(`${base}/phone-numbers/${number.id}/routing-secret`, { method: "POST", toast: "New routing secret made" });
      setSecret(secret);
      onSaved();
    });
  const sendTest = () =>
    void run("test", async () => {
      setTest(await api<RoutingOutcome & { to?: string }>(`${base}/phone-numbers/${number.id}/routing-test`, { method: "POST" }));
    });

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs">Who answers</Label>
        <ToggleGroup type="single" variant="outline" size="sm" value={routing} onValueChange={(v) => v && setRouting(v as typeof routing)} aria-label="Who answers">
          <ToggleGroupItem value="ai">AI employee</ToggleGroupItem>
          <ToggleGroupItem value="bridge">Bridge to a person</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {routing === "bridge" && (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-url`} className="text-xs">
              Routing webhook URL
            </Label>
            <Input id={`${id}-url`} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://crm.example.com/route-call" inputMode="url" aria-describedby={`${id}-url-hint`} />
            <p id={`${id}-url-hint`} className="text-xs text-muted-foreground">
              We post each incoming call here and connect the caller to the number it answers. It must answer within 2 seconds.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <div className="flex min-w-48 flex-1 flex-col gap-1.5">
              <Label htmlFor={`${id}-fallback`} className="text-xs">
                If nobody is bridged
              </Label>
              <Select value={fallback} onValueChange={(v) => setFallback(v as BridgeFallback)}>
                <SelectTrigger id={`${id}-fallback`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ai">The AI employee answers</SelectItem>
                  <SelectItem value="message">Callback message (no AI)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex min-w-48 flex-1 flex-col gap-1.5">
              <Label htmlFor={`${id}-after`} className="text-xs">
                After the call
              </Label>
              <Select value={after} onValueChange={(v) => setAfter(v as BridgeAfterCall)}>
                <SelectTrigger id={`${id}-after`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="record">Recording only</SelectItem>
                  <SelectItem value="transcript">Recording and transcript</SelectItem>
                  <SelectItem value="summary">Recording, transcript and summary</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </>
      )}
      {secret && (
        <Alert>
          <KeyRound />
          <AlertTitle>Routing secret: copy it now, it is shown once</AlertTitle>
          <AlertDescription>
            <code className="font-mono text-xs break-all">{secret}</code>
            <span>Check the webhook-signature header of our requests with it (Standard Webhooks, like our other webhooks).</span>
          </AlertDescription>
        </Alert>
      )}
      {test && (
        <p className="text-xs text-muted-foreground" role="status">
          Test: {outcomeLabel(test)}
          {test.to ? `, to ${test.to}` : ""}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="outline" disabled={busy !== undefined || !changed}>
          {busy === "save" ? "Saving" : "Save routing"}
        </Button>
        {number.routing === "bridge" && (
          <>
            <Button type="button" size="sm" variant="ghost" onClick={sendTest} disabled={busy !== undefined}>
              <Send />
              {busy === "test" ? "Sending" : "Send test"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={rotate} disabled={busy !== undefined}>
              <KeyRound />
              {number.hasRoutingSecret ? "Rotate secret" : "Make secret"}
            </Button>
          </>
        )}
      </div>
    </form>
  );
}
