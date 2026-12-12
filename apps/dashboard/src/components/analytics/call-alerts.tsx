"use client";

// Phase D: call alerts. Admins add them (metric, threshold, window, where to send) and test, pause or delete them;
// members see them.
import { ALERT_METRIC_INFO, ALERT_METRICS, type AlertChannel, type AlertMetric, type CallAlert } from "@workforce/shared";
import { BellRing, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { RelativeTime } from "@/components/customers/meta";
import { ErrorState, LoadingState } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/workspace";

const CHANNELS: Record<AlertChannel, { label: string; placeholder: string }> = {
  email: { label: "Email", placeholder: "ops@company.com, lead@company.com" },
  slack: { label: "Slack", placeholder: "https://hooks.slack.com/services/…" },
  webhook: { label: "Webhook", placeholder: "https://your-system.com/alerts" },
};
const DEFAULTS: Record<AlertMetric, number> = { slow_answers: 3, connect_rate: 30, failed_calls: 5, low_quality: 70 };
const WINDOWS = [15, 30, 60, 180, 1440];
const windowLabel = (m: number) => (m >= 1440 ? "24 hours" : m >= 60 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minutes`);

/** "Fires when the slowest 5% of answers take longer than 3 seconds, over 1 hour." */
const ruleText = (a: Pick<CallAlert, "metric" | "threshold" | "windowMin">) => {
  const info = ALERT_METRIC_INFO[a.metric];
  return `When ${info.when} ${a.threshold}${info.unit === "%" ? "%" : ` ${info.unit}`}, over ${windowLabel(a.windowMin)}.`;
};

export function CallAlerts({ workspaceId }: { workspaceId: string }) {
  const api = useApi();
  const isAdmin = useIsAdmin();
  const path = `/workspaces/${workspaceId}/call-alerts`;
  const alerts = useApiQuery<CallAlert[]>(path);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);

  const toggle = (a: CallAlert, enabled: boolean) =>
    void api(`${path}/${a.id}`, { method: "PATCH", body: { enabled }, toast: enabled ? "Alert on" : "Alert paused" })
      .then(alerts.reload)
      .catch(() => {});
  const test = (a: CallAlert) => void api(`${path}/${a.id}/test`, { method: "POST", toast: { loading: "Sending a test…", success: "Test sent" } }).catch(() => {});
  const remove = (a: CallAlert) =>
    setConfirm({
      title: `Delete the ${ALERT_METRIC_INFO[a.metric].label.toLowerCase()} alert?`,
      description: "Nobody is told about this any more.",
      confirmLabel: "Delete alert",
      onConfirm: () =>
        void api(`${path}/${a.id}`, { method: "DELETE", toast: "Alert deleted" })
          .then(alerts.reload)
          .catch(() => {}),
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRing className="size-4" aria-hidden /> Alerts
        </CardTitle>
        <CardDescription>Get told when calls go wrong. Checked every 5 minutes; after an alert goes out it stays quiet for its window.</CardDescription>
        {isAdmin && (
          <CardAction>
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add alert
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {secret && (
          <Alert>
            <AlertTitle>Webhook signing secret</AlertTitle>
            <AlertDescription>
              <p>Shown once. Requests carry webhook-id, webhook-timestamp and webhook-signature headers (Standard Webhooks), like call.analyzed.</p>
              <code className="break-all font-mono text-xs">{secret}</code>
            </AlertDescription>
          </Alert>
        )}
        {alerts.error ? (
          <ErrorState message={alerts.error.message} onRetry={alerts.reload} />
        ) : !alerts.data ? (
          <LoadingState rows={2} />
        ) : alerts.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No alerts yet.{isAdmin ? " Add one to hear about slow answers, failed calls or a drop in connect rate." : ""}</p>
        ) : (
          alerts.data.map((a) => (
            <Item key={a.id} variant="outline" size="sm">
              <ItemContent>
                <ItemTitle>
                  {ALERT_METRIC_INFO[a.metric].label} · {CHANNELS[a.channel].label}
                </ItemTitle>
                <ItemDescription>
                  {ruleText(a)} To {a.target}.{" "}
                  {a.lastFiredAt ? (
                    <>
                      Last sent <RelativeTime iso={a.lastFiredAt} /> ({a.lastValue}).
                    </>
                  ) : (
                    "Not sent yet."
                  )}
                </ItemDescription>
              </ItemContent>
              {isAdmin && (
                <ItemActions>
                  <Switch checked={a.enabled} onCheckedChange={(on) => toggle(a, on)} aria-label={a.enabled ? "Pause this alert" : "Turn this alert on"} />
                  <Button size="icon" variant="ghost" onClick={() => test(a)} aria-label="Send a test">
                    <Send aria-hidden />
                  </Button>
                  <Button size="icon" variant="ghost" onClick={() => remove(a)} aria-label="Delete this alert">
                    <Trash2 aria-hidden />
                  </Button>
                </ItemActions>
              )}
            </Item>
          ))
        )}
      </CardContent>
      <AddAlert
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={(created) => {
          setAdding(false);
          if (created.secret) setSecret(created.secret);
          alerts.reload();
        }}
        path={path}
      />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </Card>
  );
}

function AddAlert({ open, onClose, onAdded, path }: { open: boolean; onClose: () => void; onAdded: (a: CallAlert) => void; path: string }) {
  const api = useApi();
  const [metric, setMetric] = useState<AlertMetric>("slow_answers");
  const [threshold, setThreshold] = useState(String(DEFAULTS.slow_answers));
  const [windowMin, setWindowMin] = useState(60);
  const [channel, setChannel] = useState<AlertChannel>("email");
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const info = ALERT_METRIC_INFO[metric];

  const save = async () => {
    setSaving(true);
    try {
      onAdded(await api<CallAlert>(path, { method: "POST", body: { metric, threshold: Number(threshold), windowMin, channel, target }, toast: "Alert added" }));
      setTarget("");
    } catch {
      // The toast said why.
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add an alert</DialogTitle>
          <DialogDescription>{ruleText({ metric, threshold: Number(threshold) || 0, windowMin })}</DialogDescription>
        </DialogHeader>
        <form
          id="add-alert"
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="alert-metric">Watch</Label>
            <Select
              value={metric}
              onValueChange={(v) => {
                setMetric(v as AlertMetric);
                setThreshold(String(DEFAULTS[v as AlertMetric]));
              }}
            >
              <SelectTrigger id="alert-metric" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ALERT_METRICS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {ALERT_METRIC_INFO[m].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1.5">
              <Label htmlFor="alert-threshold">Threshold ({info.unit})</Label>
              <Input id="alert-threshold" type="number" min={0} max={info.max} step="any" value={threshold} onChange={(e) => setThreshold(e.target.value)} required />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="alert-window">Over</Label>
              <Select value={String(windowMin)} onValueChange={(v) => setWindowMin(Number(v))}>
                <SelectTrigger id="alert-window" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WINDOWS.map((w) => (
                    <SelectItem key={w} value={String(w)}>
                      {windowLabel(w)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Needs at least {info.minSamples} {metric === "slow_answers" ? "timed answers" : metric === "low_quality" ? "scored calls" : "calls"} in the window before it can go out.</p>
          <div className="grid gap-1.5">
            <Label htmlFor="alert-channel">Send to</Label>
            <Select value={channel} onValueChange={(v) => setChannel(v as AlertChannel)}>
              <SelectTrigger id="alert-channel" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(CHANNELS) as AlertChannel[]).map((c) => (
                  <SelectItem key={c} value={c}>
                    {CHANNELS[c].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input aria-label={channel === "email" ? "Email addresses" : "URL"} value={target} onChange={(e) => setTarget(e.target.value)} placeholder={CHANNELS[channel].placeholder} required />
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-alert" disabled={saving || target.trim() === ""}>
            Add alert
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
