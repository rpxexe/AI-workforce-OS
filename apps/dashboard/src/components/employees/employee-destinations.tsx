"use client";

import {
  CALL_OUTCOMES,
  DESTINATION_TYPE_LABELS,
  DESTINATION_TYPES,
  LEAD_STATUS_LABELS,
  LEAD_STATUSES,
  SHEETS_APPS_SCRIPT,
  type CallOutcome,
  type CreatedDestination,
  type DestinationDeliveryRecord,
  type DestinationFilters,
  type DestinationInclude,
  type DestinationInfo,
  type DestinationType,
  type LeadStatus,
  type PhoneNumberInfo,
  type ProviderSettings,
} from "@workforce/shared";
import { ChevronRight, CircleAlert, Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { SecretOnce } from "@/components/developer/developer-api";
import { CopyBlock } from "@/components/employees/employee-channels";
import { timeAgo } from "@/components/inbox/meta";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiRequestError, useApi, useApiQuery } from "@/lib/api";

const OUTCOME_LABELS: Record<CallOutcome, string> = { completed: "Answered", no_answer: "No answer", busy: "Busy", failed: "Failed", canceled: "Canceled" };
const INCLUDE_LABELS: Record<keyof DestinationInclude, string> = { summary: "Summary", variables: "Details taken", transcript: "Transcript", recording: "Recording link" };
const DELIVERY_STATUS: Record<DestinationDeliveryRecord["status"], { label: string; variant: "outline" | "secondary" | "destructive" }> = {
  pending: { label: "Retrying", variant: "outline" },
  succeeded: { label: "Sent", variant: "secondary" },
  failed: { label: "Gave up", variant: "destructive" },
};
/** What each type sends, in one line. */
const SENDS: Record<DestinationType, string> = {
  webhook: "A signed POST (call.analyzed) to your server",
  email: "A short report by email",
  slack: "A message in a Slack channel",
  sheets: "A row in a Google Sheet",
  crm: "The caller as a contact, with the call as a note",
  whatsapp: "A report on WhatsApp, from this employee's WhatsApp number",
  sms: "A report by SMS, from one of your numbers",
};

const errorOf = (err: unknown) =>
  err instanceof ApiRequestError ? (err.issues[0] ? `${err.issues[0].path}: ${err.issues[0].message}` : err.message) : "Something went wrong. Try again.";
/** Addresses or numbers, one per line or separated by commas. */
const list = (text: string) =>
  text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);

type Form = {
  name: string;
  type: DestinationType;
  url: string;
  to: string;
  connectionId: string;
  phoneNumberId: string;
  dltEntityId: string;
  dltSenderId: string;
  dltTemplateId: string;
  templateName: string;
  templateLanguage: string;
  filters: DestinationFilters;
  include: DestinationInclude;
};
const emptyForm = (): Form => ({
  name: "",
  type: "webhook",
  url: "",
  to: "",
  connectionId: "",
  phoneNumberId: "",
  dltEntityId: "",
  dltSenderId: "",
  dltTemplateId: "",
  templateName: "",
  templateLanguage: "en",
  filters: { outcomes: [], sendFor: "all", leadStatuses: [] },
  include: { summary: true, transcript: false, variables: true, recording: false },
});
const formOf = (d: DestinationInfo): Form => {
  const c = d.config as Record<string, unknown>;
  const dlt = c.dlt as { entityId?: string; senderId?: string; templateId?: string } | undefined;
  const template = c.template as { name?: string; language?: string } | undefined;
  return {
    ...emptyForm(),
    name: d.name,
    type: d.type,
    // Secret URLs are never sent back: left empty, the stored one is kept.
    url: typeof c.url === "string" ? c.url : "",
    to: Array.isArray(c.to) ? (c.to as string[]).join("\n") : "",
    connectionId: typeof c.connectionId === "string" ? c.connectionId : "",
    phoneNumberId: typeof c.phoneNumberId === "string" ? c.phoneNumberId : "",
    dltEntityId: dlt?.entityId ?? "",
    dltSenderId: dlt?.senderId ?? "",
    dltTemplateId: dlt?.templateId ?? "",
    templateName: template?.name ?? "",
    templateLanguage: template?.language ?? "en",
    filters: d.filters,
    include: d.include,
  };
};
const configOf = (f: Form) => {
  switch (f.type) {
    case "webhook":
    case "slack":
    case "sheets":
      return { type: f.type, url: f.url.trim() };
    case "email":
      return { type: f.type, to: list(f.to) };
    case "crm":
      return { type: f.type, connectionId: f.connectionId };
    case "whatsapp":
      return { type: f.type, to: list(f.to), ...(f.templateName.trim() && { template: { name: f.templateName.trim(), language: f.templateLanguage.trim() } }) };
    case "sms":
      return {
        type: f.type,
        phoneNumberId: f.phoneNumberId,
        to: list(f.to),
        ...(f.dltEntityId.trim() && { dlt: { entityId: f.dltEntityId.trim(), senderId: f.dltSenderId.trim(), templateId: f.dltTemplateId.trim() } }),
      };
  }
};
const secretUrl = (type: DestinationType) => type === "slack" || type === "sheets";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Deliveries({ path, isAdmin }: { path: string; isAdmin: boolean }) {
  const api = useApi();
  const log = useApiQuery<DestinationDeliveryRecord[]>(`${path}/deliveries`);
  const again = (id: string) =>
    api(`${path}/deliveries/${id}/redeliver`, { method: "POST", toast: { loading: "Sending again…", success: "Sent again" } }).then(log.reload, () => {
      // The toast in useApi shows why it failed.
    });
  if (log.error) return <ErrorState message={log.error.message} onRetry={log.reload} />;
  if (!log.data) return <LoadingState rows={2} />;
  if (log.data.length === 0) return <p className="text-sm text-muted-foreground">Nothing sent yet. Each call appears here about a minute after it ends.</p>;
  return (
    <div className="flex flex-col gap-3">
      <Button size="sm" variant="outline" className="self-end" onClick={log.reload}>
        Refresh
      </Button>
      {log.data.map((d) => {
        const last = d.log.at(-1);
        return (
          <Card key={d.id} size="sm">
            <CardContent>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs">{d.callId ?? "Test"}</span>
                <Badge variant={DELIVERY_STATUS[d.status].variant}>{DELIVERY_STATUS[d.status].label}</Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {timeAgo(d.createdAt)} · {d.attempts} {d.attempts === 1 ? "attempt" : "attempts"}
                {last?.error && ` · last: ${last.error}`}
                {d.nextAttemptAt && ` · next try ${new Date(d.nextAttemptAt).toLocaleTimeString()}`}
              </p>
              {d.log.length > 1 && (
                <Collapsible className="mt-2">
                  <CollapsibleTrigger asChild>
                    <Button variant="link" size="xs" className="group h-auto px-0 text-xs font-normal text-muted-foreground">
                      <ChevronRight className="transition-transform group-data-[state=open]:rotate-90" aria-hidden />
                      Attempts
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <ul className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
                      {d.log.map((a) => (
                        <li key={a.at}>
                          {new Date(a.at).toLocaleString()}: {a.ok ? "sent" : a.error}, {a.durationMs} ms
                        </li>
                      ))}
                    </ul>
                  </CollapsibleContent>
                </Collapsible>
              )}
              {isAdmin && d.status !== "pending" && (
                <Button size="sm" variant="ghost" className="mt-1 px-0" onClick={() => again(d.id)}>
                  Send again
                </Button>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

type Panel = { mode: "create" } | { mode: "edit"; destination: DestinationInfo } | { mode: "log"; destination: DestinationInfo } | { mode: "secret"; created: CreatedDestination };

/** Phase B: where this employee's calls are sent after each one is analyzed. Admins change them. */
export function EmployeeDestinations({ workspaceId, employeeId, canEdit }: { workspaceId: string; employeeId: string; canEdit: boolean }) {
  const api = useApi();
  const path = `/workspaces/${workspaceId}/employees/${employeeId}/destinations`;
  const destinations = useApiQuery<DestinationInfo[]>(path);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  // Only needed by the form; loaded when it opens.
  const editing = panel?.mode === "create" || panel?.mode === "edit";
  const settings = useApiQuery<ProviderSettings>(editing && form.type === "crm" ? "/providers/settings" : null);
  const numbers = useApiQuery<PhoneNumberInfo[]>(editing && form.type === "sms" ? `/workspaces/${workspaceId}/phone-numbers` : null);
  const crms = (settings.data?.connections ?? []).filter((c) => c.providerType === "crm");

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const open = (next: Panel) => {
    setError(undefined);
    if (next.mode === "create") setForm(emptyForm());
    if (next.mode === "edit") setForm(formOf(next.destination));
    setPanel(next);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (panel?.mode !== "create" && panel?.mode !== "edit") return;
    setSaving(true);
    setError(undefined);
    try {
      if (panel.mode === "create") {
        const created = await api<CreatedDestination>(path, { method: "POST", body: { name: form.name, config: configOf(form), filters: form.filters, include: form.include }, toast: "Destination added" });
        setPanel(created.secret ? { mode: "secret", created } : null);
      } else {
        // A secret URL left empty keeps the stored one: the config is sent only when there is something to replace it with.
        const keep = secretUrl(form.type) && !form.url.trim();
        await api(`${path}/${panel.destination.id}`, {
          method: "PATCH",
          body: { name: form.name, filters: form.filters, include: form.include, ...(!keep && { config: configOf(form) }) },
          toast: "Destination saved",
        });
        setPanel(null);
      }
      destinations.reload();
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setSaving(false);
    }
  };

  const sendTest = (d: DestinationInfo) => {
    setNotice(undefined);
    api<DestinationDeliveryRecord>(`${path}/${d.id}/test`, { method: "POST", toast: { loading: "Sending a sample call…", success: "Sample call sent" } }).then(
      (r) => {
        const last = r.log.at(-1);
        setNotice(r.status === "succeeded" ? `${d.name}: the sample call was delivered.` : `${d.name}: not delivered (${last?.error ?? "no answer"}). It will be retried; see Deliveries.`);
        destinations.reload();
      },
      () => {
        // The toast in useApi shows why it failed.
      },
    );
  };
  const setEnabled = (d: DestinationInfo, enabled: boolean) =>
    api(`${path}/${d.id}`, { method: "PATCH", body: { enabled }, toast: enabled ? "Destination turned on" : "Destination turned off" }).then(destinations.reload, () => {
      // The toast in useApi shows why it failed.
    });
  const remove = (d: DestinationInfo) =>
    setConfirm({
      title: `Delete ${d.name}?`,
      description: "Calls stop going there, and its delivery log is deleted.",
      confirmLabel: "Delete destination",
      onConfirm: () => {
        setConfirm(null);
        api(`${path}/${d.id}`, { method: "DELETE", toast: "Destination deleted" }).then(destinations.reload, () => {
          // The toast in useApi shows why it failed.
        });
      },
    });

  const toggleList = <T extends string>(all: readonly T[], labels: Record<T, string>, value: T[], onChange: (next: T[]) => void, label: string) => (
    <ToggleGroup type="multiple" variant="outline" size="sm" className="flex-wrap justify-start" value={value} onValueChange={(v) => onChange(v as T[])} aria-label={label}>
      {all.map((item) => (
        <ToggleGroupItem key={item} value={item}>
          {labels[item]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );

  return (
    <div className="flex flex-col gap-3">
      {notice && (
        <Alert role="status">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      {destinations.error ? (
        <ErrorState message={destinations.error.message} onRetry={destinations.reload} />
      ) : !destinations.data ? (
        <LoadingState rows={2} />
      ) : destinations.data.length === 0 ? (
        <EmptyState icon={Send} title="Calls are not sent anywhere yet" description="Send each call's summary, lead status and details to your CRM, a sheet, Slack, email, WhatsApp, SMS or your own server.">
          {canEdit && <Button onClick={() => open({ mode: "create" })}>Add a destination</Button>}
        </EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Destination</TableHead>
                  <TableHead>Last 7 days</TableHead>
                  <TableHead>On</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {destinations.data.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell>
                      <span className="block font-medium">{d.name}</span>
                      <span className="block text-xs text-muted-foreground">{DESTINATION_TYPE_LABELS[d.type]}</span>
                    </TableCell>
                    <TableCell className="text-sm">
                      {d.failed > 0 && <Badge variant="destructive">{d.failed} failed</Badge>} {d.pending > 0 && <Badge variant="outline">{d.pending} retrying</Badge>}
                      {d.failed === 0 && d.pending === 0 && <span className="text-muted-foreground">No problems</span>}
                    </TableCell>
                    <TableCell>
                      <Switch checked={d.enabled} disabled={!canEdit} onCheckedChange={(on) => setEnabled(d, on)} aria-label={`Send calls to ${d.name}`} />
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" onClick={() => open({ mode: "log", destination: d })}>
                        Deliveries
                      </Button>
                      {canEdit && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => sendTest(d)}>
                            Send test
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => open({ mode: "edit", destination: d })}>
                            Edit
                          </Button>
                          <Button size="sm" variant="destructive-soft" onClick={() => remove(d)}>
                            Delete
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {canEdit && (
            <Button variant="outline" className="self-start" onClick={() => open({ mode: "create" })}>
              Add a destination
            </Button>
          )}
        </>
      )}

      <Sheet open={panel !== null} onOpenChange={(o) => !o && setPanel(null)}>
        <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{panel?.mode === "log" ? "Deliveries" : panel?.mode === "secret" ? "Signing secret" : panel?.mode === "edit" ? "Edit destination" : "Add a destination"}</SheetTitle>
            <SheetDescription>
              {panel?.mode === "log"
                ? panel.destination.name
                : panel?.mode === "secret"
                  ? "Check each request's webhook-signature with it (Standard Webhooks, as in Settings > Developer)."
                  : "Each call is sent about a minute after it ends, once its summary and lead status are ready. Failures are retried for about 3 days."}
            </SheetDescription>
          </SheetHeader>
          {panel?.mode === "log" ? (
            <div className="p-4">
              <Deliveries path={`${path}/${panel.destination.id}`} isAdmin={canEdit} />
            </div>
          ) : panel?.mode === "secret" ? (
            <SecretOnce label="Signing secret" secret={panel.created.secret!} onDone={() => setPanel(null)} />
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-5 p-4">
              <Field id="dest-name" label="Name">
                <Input id="dest-name" value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={80} placeholder="Sales team" required />
              </Field>
              <Field id="dest-type" label="Send to" hint={SENDS[form.type]}>
                <Select value={form.type} onValueChange={(t) => set("type", t as DestinationType)} disabled={panel?.mode === "edit"}>
                  <SelectTrigger id="dest-type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DESTINATION_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {DESTINATION_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              {(form.type === "webhook" || form.type === "slack" || form.type === "sheets") && (
                <Field
                  id="dest-url"
                  label={form.type === "webhook" ? "Address" : form.type === "slack" ? "Slack incoming webhook URL" : "Apps Script web app URL"}
                  hint={panel?.mode === "edit" && secretUrl(form.type) ? "Stored securely and not shown. Leave empty to keep it." : undefined}
                >
                  <Input
                    id="dest-url"
                    type="url"
                    value={form.url}
                    onChange={(e) => set("url", e.target.value)}
                    placeholder={form.type === "slack" ? "https://hooks.slack.com/services/…" : form.type === "sheets" ? "https://script.google.com/macros/s/…/exec" : "https://example.com/calls"}
                    required={!(panel?.mode === "edit" && secretUrl(form.type))}
                  />
                </Field>
              )}
              {form.type === "sheets" && (
                <Collapsible>
                  <CollapsibleTrigger asChild>
                    <Button variant="link" size="xs" className="group h-auto px-0 text-xs">
                      <ChevronRight className="transition-transform group-data-[state=open]:rotate-90" aria-hidden />
                      How to get this URL
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="mt-2 flex flex-col gap-2 text-xs text-muted-foreground">
                    <p>
                      In your Google Sheet, open Extensions &gt; Apps Script, replace the code with the script below and save. Then Deploy &gt; New deployment &gt; Web app,
                      execute as yourself, access &quot;Anyone&quot;, and copy the web app URL here. Each call adds a row; new details get their own column.
                    </p>
                    <CopyBlock label="Apps Script" value={SHEETS_APPS_SCRIPT} />
                  </CollapsibleContent>
                </Collapsible>
              )}
              {(form.type === "email" || form.type === "whatsapp" || form.type === "sms") && (
                <Field id="dest-to" label={form.type === "email" ? "Email addresses" : "Phone numbers"} hint="One per line, up to 10. Numbers in international format, e.g. +919800000001.">
                  <Textarea id="dest-to" rows={3} value={form.to} onChange={(e) => set("to", e.target.value)} required />
                </Field>
              )}
              {form.type === "crm" && (
                <Field id="dest-crm" label="CRM connection" hint={crms.length === 0 && settings.data ? "Connect HubSpot or Salesforce in Settings > Providers first." : undefined}>
                  <Select value={form.connectionId} onValueChange={(v) => set("connectionId", v)}>
                    <SelectTrigger id="dest-crm" className="w-full">
                      <SelectValue placeholder="Choose a connection" />
                    </SelectTrigger>
                    <SelectContent>
                      {crms.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.displayName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              {form.type === "sms" && (
                <>
                  <Field id="dest-number" label="Send from">
                    <Select value={form.phoneNumberId} onValueChange={(v) => set("phoneNumberId", v)}>
                      <SelectTrigger id="dest-number" className="w-full">
                        <SelectValue placeholder="Choose a number" />
                      </SelectTrigger>
                      <SelectContent>
                        {(numbers.data ?? []).map((n) => (
                          <SelectItem key={n.id} value={n.id}>
                            {n.number}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field id="dlt-entity" label="DLT entity id">
                      <Input id="dlt-entity" value={form.dltEntityId} onChange={(e) => set("dltEntityId", e.target.value)} />
                    </Field>
                    <Field id="dlt-sender" label="Sender id">
                      <Input id="dlt-sender" value={form.dltSenderId} onChange={(e) => set("dltSenderId", e.target.value)} />
                    </Field>
                    <Field id="dlt-template" label="Template id">
                      <Input id="dlt-template" value={form.dltTemplateId} onChange={(e) => set("dltTemplateId", e.target.value)} />
                    </Field>
                  </div>
                  <p className="-mt-3 text-xs text-muted-foreground">India only: the DLT registration the report is sent under. Leave empty elsewhere.</p>
                </>
              )}
              {form.type === "whatsapp" && (
                <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
                  <Field id="wa-template" label="Approved template (optional)" hint="Needed for numbers that have not written to you in 24 hours. Its {{1}} gets the report.">
                    <Input id="wa-template" value={form.templateName} onChange={(e) => set("templateName", e.target.value)} placeholder="call_report" />
                  </Field>
                  <Field id="wa-language" label="Language">
                    <Input id="wa-language" value={form.templateLanguage} onChange={(e) => set("templateLanguage", e.target.value)} />
                  </Field>
                </div>
              )}

              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">Calls that ended as</span>
                {toggleList(CALL_OUTCOMES, OUTCOME_LABELS, form.filters.outcomes, (outcomes) => set("filters", { ...form.filters, outcomes }), "Call outcomes")}
                <span className="text-sm font-medium">With the lead status</span>
                {toggleList(LEAD_STATUSES, LEAD_STATUS_LABELS, form.filters.leadStatuses, (leadStatuses: LeadStatus[]) => set("filters", { ...form.filters, leadStatuses }), "Lead statuses")}
                <span className="text-sm font-medium">Direction</span>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  className="justify-start"
                  value={form.filters.sendFor}
                  onValueChange={(v) => v && set("filters", { ...form.filters, sendFor: v as DestinationFilters["sendFor"] })}
                  aria-label="Direction"
                >
                  <ToggleGroupItem value="all">All calls</ToggleGroupItem>
                  <ToggleGroupItem value="inbound">Incoming</ToggleGroupItem>
                  <ToggleGroupItem value="outbound">Outgoing</ToggleGroupItem>
                </ToggleGroup>
                <p className="text-xs text-muted-foreground">Nothing chosen in a row means every one.</p>
              </div>

              {form.type !== "crm" && (
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium">Include</span>
                  {(Object.keys(INCLUDE_LABELS) as (keyof DestinationInclude)[]).map((key) => (
                    <div key={key} className="flex items-center justify-between gap-3">
                      <Label htmlFor={`include-${key}`} className="font-normal">
                        {INCLUDE_LABELS[key]}
                      </Label>
                      <Switch id={`include-${key}`} checked={form.include[key]} onCheckedChange={(on) => set("include", { ...form.include, [key]: on })} />
                    </div>
                  ))}
                </div>
              )}

              {error && (
                <Alert variant="destructive">
                  <CircleAlert aria-hidden />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : panel?.mode === "edit" ? "Save" : "Add destination"}
              </Button>
            </form>
          )}
        </SheetContent>
      </Sheet>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
