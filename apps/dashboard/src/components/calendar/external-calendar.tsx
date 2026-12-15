"use client";

import type { ExternalCalendarStatus, GoogleCalendarStatus } from "@workforce/shared";
import { CalendarCheck, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/workspace";

const NAMES = { calcom: "Cal.com", calendly: "Calendly" } as const;
type Provider = keyof typeof NAMES;

/** The workspace's Cal.com or Calendly account: its bookings block slots, and employees book on its event type. */
/** `status` and `otherConnected` (Google) come from the page, which fetches each once; `onChange` reloads them. */
export function ExternalCalendarCard({ workspaceId, status: { data, loading }, otherConnected: googleOn, onChange }: { workspaceId: string; status: { data?: ExternalCalendarStatus; loading: boolean }; otherConnected: boolean; onChange: () => void }) {
  const api = useApi();
  const isAdmin = useIsAdmin();
  const path = `/workspaces/${workspaceId}/calendar/external`;
  const connection = data?.connection;
  const types = useApiQuery<{ id: string; name: string }[]>(connection ? `${path}/event-types` : null);
  const [provider, setProvider] = useState<Provider>("calcom");
  const [token, setToken] = useState("");
  const [working, setWorking] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setWorking(true);
    try {
      await fn();
      onChange();
    } catch {
      // The toast already says why.
    } finally {
      setWorking(false);
    }
  };
  const connect = () =>
    run(async () => {
      await api(path, { method: "POST", body: { provider, token }, toast: `${NAMES[provider]} connected` });
      setToken("");
    });
  const disconnect = () => run(() => api(path, { method: "DELETE", toast: "Calendar disconnected" }));
  const pick = (eventTypeId: string) => run(() => api(path, { method: "PATCH", body: { eventTypeId }, toast: "Event type saved" }));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarCheck className="size-4 text-muted-foreground" aria-hidden />
          Cal.com or Calendly
        </CardTitle>
        <CardDescription>
          {loading && !data ? (
            <Skeleton className="h-4 w-64" />
          ) : connection ? (
            <>
              Connected to {NAMES[connection.provider]} as <span className="font-medium text-foreground">{connection.label}</span>. Its bookings are never offered to
              customers, and employees book on the event type below.
            </>
          ) : googleOn ? (
            "One calendar per workspace: disconnect Google Calendar to use Cal.com or Calendly."
          ) : (
            "Connect this workspace's Cal.com or Calendly account: employees then skip its busy times and book on one of its event types."
          )}
        </CardDescription>
        {isAdmin && connection && (
          <CardAction>
            <Button variant="outline" onClick={disconnect} disabled={working}>
              {working && <Spinner />}
              Disconnect
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {isAdmin && data && !connection && !googleOn && (
        <CardContent className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" variant="outline" value={provider} onValueChange={(v) => v && setProvider(v as Provider)} aria-label="Calendar provider">
            <ToggleGroupItem value="calcom">Cal.com</ToggleGroupItem>
            <ToggleGroupItem value="calendly">Calendly</ToggleGroupItem>
          </ToggleGroup>
          <Input
            type="password"
            autoComplete="off"
            className="w-72"
            aria-label={provider === "calcom" ? "Cal.com API key" : "Calendly personal access token"}
            placeholder={provider === "calcom" ? "Cal.com API key" : "Calendly personal access token"}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <Button onClick={connect} disabled={working || token.trim().length < 10}>
            {working && <Spinner />}
            Connect
          </Button>
        </CardContent>
      )}
      {connection && (
        <CardContent className="flex flex-col gap-3">
          {isAdmin ? (
            <Select value={connection.eventType?.id ?? ""} onValueChange={pick} disabled={working || types.loading}>
              <SelectTrigger aria-label="Event type" className="w-72">
                <SelectValue placeholder="Choose an event type to book on" />
              </SelectTrigger>
              <SelectContent>
                {(types.data ?? []).map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-sm text-muted-foreground">Event type: {connection.eventType?.name ?? "not chosen yet"}</p>
          )}
          <p className="text-sm text-muted-foreground">Bookings are copied only when the customer gives an email.</p>
          {connection.provider === "calendly" && <p className="text-sm text-muted-foreground">Calendly books only on plans with its Scheduling API; otherwise busy times only.</p>}
          {connection.lastError && (
            <Alert variant="destructive">
              <TriangleAlert aria-hidden />
              <AlertTitle>{NAMES[connection.provider]} is not syncing</AlertTitle>
              <AlertDescription>
                {connection.lastError}. Bookings made meanwhile stay on this calendar only{isAdmin ? ". If it keeps failing, disconnect and connect again" : ""}.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      )}
    </Card>
  );
}
