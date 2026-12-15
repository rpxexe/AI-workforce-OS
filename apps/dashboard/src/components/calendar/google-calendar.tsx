"use client";

import type { ExternalCalendarStatus, GoogleCalendarStatus } from "@workforce/shared";
import { CalendarSync, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/workspace";

/**
 * The workspace's Google Calendar: bookings are copied there with a Meet link, and its busy times block slots.
 * Google sends people back to this page with ?code&state (or ?error) after its consent page; this card finishes it.
 */
export function GoogleCalendarCard({ workspaceId, onChange }: { workspaceId: string; onChange?: () => void }) {
  const api = useApi();
  const isAdmin = useIsAdmin();
  const { data, loading, reload } = useApiQuery<GoogleCalendarStatus>(`/workspaces/${workspaceId}/calendar/google`);
  const external = useApiQuery<ExternalCalendarStatus>(`/workspaces/${workspaceId}/calendar/external`);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const code = q.get("code");
    const state = q.get("state");
    const denied = q.get("error");
    if (!code && !denied) return;
    // Cleared first, so a re-render (or React's double effect in development) never sends the one-time code twice.
    window.history.replaceState(null, "", window.location.pathname);
    if (denied) {
      toast.error("Google Calendar was not connected", { description: denied === "access_denied" ? "Access was not allowed on Google's page." : denied });
      return;
    }
    // The loading toast shows progress.
    api("/calendar/google/finish", { method: "POST", body: { code, state }, toast: { loading: "Connecting Google Calendar", success: "Google Calendar connected" } })
      .then(() => {
        reload();
        onChange?.();
      })
      .catch(() => {});
    // Runs once, on arrival from Google.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async () => {
    setWorking(true);
    try {
      const { url } = await api<{ url: string }>(`/workspaces/${workspaceId}/calendar/google/connect`, { method: "POST", toast: false });
      window.location.assign(url);
    } catch (err) {
      toast.error("Could not start the Google sign-in", { description: err instanceof Error ? err.message : undefined });
      setWorking(false);
    }
  };

  const disconnect = async () => {
    setWorking(true);
    try {
      await api(`/workspaces/${workspaceId}/calendar/google`, { method: "DELETE", toast: "Google Calendar disconnected" });
      reload();
    } catch {
      // The toast already says why.
    } finally {
      setWorking(false);
    }
  };

  const connection = data?.connection;
  const otherOn = Boolean(external.data?.connection);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarSync className="size-4 text-muted-foreground" aria-hidden />
          Google Calendar
        </CardTitle>
        <CardDescription>
          {loading && !data ? (
            <Skeleton className="h-4 w-64" />
          ) : connection ? (
            <>
              Connected as <span className="font-medium text-foreground">{connection.email}</span>. Bookings are copied there with a Google Meet link, and its busy
              times are never offered to customers.
            </>
          ) : otherOn ? (
            "One calendar per workspace: disconnect Cal.com or Calendly to use Google Calendar."
          ) : data?.available === false ? (
            "Google Calendar is not set up on this server yet."
          ) : (
            "Connect this workspace's Google Calendar: employees then skip its busy times and copy each booking there with a Google Meet link."
          )}
        </CardDescription>
        {isAdmin && data?.available && (connection || !otherOn) && (
          <CardAction>
            {connection ? (
              <Button variant="outline" onClick={disconnect} disabled={working}>
                {working && <Spinner />}
                Disconnect
              </Button>
            ) : (
              <Button onClick={connect} disabled={working}>
                {working && <Spinner />}
                Connect Google Calendar
              </Button>
            )}
          </CardAction>
        )}
      </CardHeader>
      {connection?.lastError && (
        <CardContent>
          <Alert variant="destructive">
            <TriangleAlert aria-hidden />
            <AlertTitle>Google Calendar is not syncing</AlertTitle>
            <AlertDescription>
              {connection.lastError}. Bookings made meanwhile stay on this calendar only, and busy times on Google are not checked{isAdmin ? ". If it keeps failing, connect again" : ""}.
            </AlertDescription>
          </Alert>
        </CardContent>
      )}
    </Card>
  );
}
