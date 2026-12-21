"use client";

// Phase 20: incidents on the public status page (/status). Platform admins open, update and resolve them; each write is audited.
import {
  INCIDENT_IMPACTS,
  INCIDENT_STATUSES,
  STATUS_COMPONENTS,
  type ComponentId,
  type IncidentImpact,
  type IncidentStatus,
  type StatusIncident,
} from "@workforce/shared";
import { ExternalLink, Megaphone, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { RelativeTime } from "@/components/customers/meta";
import { usePlatformAccess } from "@/components/platform/access";
import { EmptyState, ErrorState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApi, useApiQuery } from "@/lib/api";

const PATH = "/platform/status/incidents";

const IMPACT_LABEL: Record<IncidentImpact, string> = {
  degraded: "Degraded performance",
  partial_outage: "Partial outage",
  major_outage: "Major outage",
  maintenance: "Maintenance",
};
const STATUS_LABEL: Record<IncidentStatus, string> = {
  investigating: "Investigating",
  identified: "Identified",
  monitoring: "Monitoring",
  resolved: "Resolved",
};
const IMPACT_BADGE: Record<IncidentImpact, string> = {
  degraded: "border-warning/40 text-warning",
  maintenance: "border-warning/40 text-warning",
  partial_outage: "border-destructive/40 text-destructive",
  major_outage: "border-destructive/40 text-destructive",
};
const componentName = (id: ComponentId) => STATUS_COMPONENTS.find((c) => c.id === id)?.name ?? id;

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE: StatusIncident[] = Array.from({ length: 3 }, (_, i) => ({
  id: `sample-${i}`,
  title: "Sample incident",
  impact: "degraded",
  status: "resolved",
  components: ["api"],
  startedAt: "2026-01-01T00:00:00.000Z",
  resolvedAt: "2026-01-01T00:00:00.000Z",
  updates: [{ status: "resolved", body: "The issue is fixed and everything works normally.", createdAt: "2026-01-01T00:00:00.000Z" }],
}));

export default function StatusIncidentsPage() {
  const { can } = usePlatformAccess();
  const { data, error, reload } = useApiQuery<StatusIncident[]>(PATH);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Status incidents" description="What visitors see on the public status page. Every change is in the audit log.">
        <Button variant="outline" asChild>
          <Link href="/status" target="_blank">
            Status page <ExternalLink />
          </Link>
        </Button>
        {can("incidents") && <IncidentDialog onDone={reload} />}
      </PageHeader>
      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : data?.length === 0 ? (
        <EmptyState icon={Megaphone} title="No incidents" description="When something breaks, open an incident so customers see it on the status page." />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="platform-status" label="Loading incidents">
          {(incidents) => (
            <div className="flex flex-col gap-6">
              <Section title="Open" incidents={incidents.filter((i) => !i.resolvedAt)} onDone={reload} empty="Nothing open. The status page shows only the automatic checks." />
              <Section title="Resolved" incidents={incidents.filter((i) => i.resolvedAt)} onDone={reload} />
            </div>
          )}
        </Skullet>
      )}
    </div>
  );
}

function Section({ title, incidents, onDone, empty }: { title: string; incidents: StatusIncident[]; onDone: () => void; empty?: string }) {
  if (!incidents.length && !empty) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      {incidents.length ? incidents.map((i) => <IncidentCard key={i.id} incident={i} onDone={onDone} />) : <p className="text-sm text-muted-foreground">{empty}</p>}
    </section>
  );
}

function IncidentCard({ incident, onDone }: { incident: StatusIncident; onDone: () => void }) {
  const { can } = usePlatformAccess();
  const api = useApi();
  const [confirming, setConfirming] = useState<Confirmation | null>(null);
  const latest = incident.updates[0];
  const askDelete = () =>
    setConfirming({
      title: "Delete this incident?",
      description: `"${incident.title}" and all its updates leave the status page and its history. This cannot be undone.`,
      confirmLabel: "Delete incident",
      onConfirm: () => {
        setConfirming(null);
        void api(`${PATH}/${incident.id}`, { method: "DELETE", toast: "Incident deleted" })
          .then(onDone)
          .catch(() => {});
      },
    });
  return (
    <Card>
      <ConfirmDialog request={confirming} onClose={() => setConfirming(null)} />
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {incident.title}
          <Badge variant="outline" className={IMPACT_BADGE[incident.impact]}>
            {IMPACT_LABEL[incident.impact]}
          </Badge>
          <Badge variant="secondary">{STATUS_LABEL[incident.status]}</Badge>
        </CardTitle>
        <CardDescription>
          {incident.components.map(componentName).join(", ")} · started <RelativeTime iso={incident.startedAt} />
          {incident.resolvedAt && (
            <>
              {" "}
              · resolved <RelativeTime iso={incident.resolvedAt} />
            </>
          )}
        </CardDescription>
        {can("incidents") && (
          <CardAction className="flex gap-2">
            {!incident.resolvedAt && (
              <>
                <UpdateDialog incident={incident} onDone={onDone} />
                <UpdateDialog incident={incident} onDone={onDone} resolve />
              </>
            )}
            <Button size="sm" variant="ghost" onClick={askDelete} aria-label={`Delete ${incident.title}`}>
              <Trash2 />
              Delete
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {latest && (
        <CardContent className="text-sm">
          <span className="font-medium">{STATUS_LABEL[latest.status]}:</span> <span className="text-muted-foreground whitespace-pre-line">{latest.body}</span>
        </CardContent>
      )}
    </Card>
  );
}

function IncidentDialog({ onDone }: { onDone: () => void }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [impact, setImpact] = useState<IncidentImpact>("degraded");
  const [components, setComponents] = useState<ComponentId[]>([]);
  const [body, setBody] = useState("");
  const valid = title.trim() && components.length > 0 && body.trim();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    const ok = await api(PATH, { method: "POST", body: { title, impact, components, body }, toast: "Incident opened on the status page" })
      .then(() => true)
      .catch(() => false);
    setBusy(false);
    if (!ok) return;
    setOpen(false);
    setTitle("");
    setImpact("degraded");
    setComponents([]);
    setBody("");
    onDone();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> New incident
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>New incident</DialogTitle>
            <DialogDescription>It appears on the public status page at once, as Investigating.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="incident-title">Title</FieldLabel>
              <Input id="incident-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Calls are failing to connect" />
            </Field>
            <Field>
              <FieldLabel htmlFor="incident-impact">Impact</FieldLabel>
              <Select value={impact} onValueChange={(v) => setImpact(v as IncidentImpact)}>
                <SelectTrigger id="incident-impact">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INCIDENT_IMPACTS.map((i) => (
                    <SelectItem key={i} value={i}>
                      {IMPACT_LABEL[i]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Affected services</FieldLabel>
              <ToggleGroup type="multiple" variant="outline" value={components} onValueChange={(v) => setComponents(v as ComponentId[])} className="flex-wrap justify-start">
                {STATUS_COMPONENTS.map((c) => (
                  <ToggleGroupItem key={c.id} value={c.id} className="px-3">
                    {c.name}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
            <Field>
              <FieldLabel htmlFor="incident-body">First update</FieldLabel>
              <Textarea id="incident-body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} placeholder="We are looking into it." />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={!valid || busy}>
              {busy && <Spinner />} Open incident
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UpdateDialog({ incident, onDone, resolve = false }: { incident: StatusIncident; onDone: () => void; resolve?: boolean }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<IncidentStatus>(resolve ? "resolved" : incident.status);
  const [body, setBody] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    const ok = await api(`${PATH}/${incident.id}/updates`, {
      method: "POST",
      body: { status, body },
      toast: status === "resolved" ? "Incident resolved" : "Update posted",
    })
      .then(() => true)
      .catch(() => false);
    setBusy(false);
    if (!ok) return;
    setOpen(false);
    setBody("");
    onDone();
  };

  // Opening re-reads the incident's current status, so an update never moves it back to a stale one.
  const onOpenChange = (next: boolean) => {
    if (next) setStatus(resolve ? "resolved" : incident.status);
    setOpen(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" variant={resolve ? "default" : "outline"}>
          {resolve ? "Resolve" : "Post update"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>{resolve ? "Resolve incident" : "Post an update"}</DialogTitle>
            <DialogDescription>{incident.title}</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            {!resolve && (
              <Field>
                <FieldLabel htmlFor={`status-${incident.id}`}>Status</FieldLabel>
                <Select value={status} onValueChange={(v) => setStatus(v as IncidentStatus)}>
                  <SelectTrigger id={`status-${incident.id}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INCIDENT_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={`body-${incident.id}`}>Message</FieldLabel>
              <Textarea
                id={`body-${incident.id}`}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={5000}
                placeholder={resolve ? "The issue is fixed and calls are connecting normally." : "We have found the cause and are fixing it."}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={!body.trim() || busy}>
              {busy && <Spinner />} {resolve ? "Resolve" : "Post update"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
