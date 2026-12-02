import { STATE_LABEL, type StatusIncident, type StatusPage } from "@workforce/shared";
import type { Metadata } from "next";
import { Suspense } from "react";
import { StatusBars } from "@/components/marketing/status-bars";
import { ErrorState, LoadingState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { stateTone, TONE_DOT } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Status · Avoxbot",
  description: "Live status of Avoxbot's API, voice, WhatsApp, web chat, email and AI models, with 90 days of uptime.",
};

// Read per request (the API caches the page for 30 s). Not "use cache": a build-time snapshot of live status would lie.
const API = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

const when = (iso: string) =>
  `${new Date(iso).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;

export default function StatusPage() {
  return (
    <section className="mx-auto flex max-w-4xl flex-col gap-8 px-4 pt-16 pb-24">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-5xl">System status</h1>
      <Suspense fallback={<LoadingState rows={8} />}>
        <StatusContent />
      </Suspense>
    </section>
  );
}

async function StatusContent() {
  let page: StatusPage;
  try {
    const res = await fetch(`${API}/status`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(String(res.status));
    page = (await res.json()) as StatusPage;
  } catch {
    return <ErrorState message="The status service could not be reached. If this persists, some of Avoxbot may be unavailable." />;
  }

  const groups = [...new Set(page.components.map((c) => c.group))];
  return (
    <div className="flex flex-col gap-10">
      <Card className="rounded-2xl">
        <CardHeader className="flex flex-row items-center gap-3">
          <Dot state={page.status} className="size-3" />
          <div className="flex flex-col gap-1">
            <CardTitle className="text-xl">{STATE_LABEL[page.status]}</CardTitle>
            <CardDescription>Updated {when(page.updatedAt)}</CardDescription>
          </div>
        </CardHeader>
      </Card>

      {page.active.length > 0 && (
        <div className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">Active incidents</h2>
          {page.active.map((i) => (
            <Incident key={i.id} incident={i} />
          ))}
        </div>
      )}

      {page.components.length === 0 ? (
        <p className="text-muted-foreground">No checks have run yet. Status appears here within a few minutes.</p>
      ) : (
        groups.map((group) => (
          <div key={group} className="flex flex-col gap-3">
            <h2 className="text-sm font-medium text-muted-foreground">{group}</h2>
            <Card className="gap-0 rounded-2xl py-0">
              {page.components
                .filter((c) => c.group === group)
                .map((c, n) => (
                  <div key={c.id}>
                    {n > 0 && <Separator />}
                    <CardContent className="flex flex-col gap-3 py-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">{c.name}</span>
                        <Badge variant="outline" className="gap-1.5">
                          <Dot state={c.state} /> {c.state === "operational" ? "Operational" : STATE_LABEL[c.state]}
                        </Badge>
                      </div>
                      <StatusBars name={c.name} days={c.days} />
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span className="sm:hidden">30 days ago</span>
                        <span className="hidden sm:inline">90 days ago</span>
                        <span>{c.uptime90 === null ? "No data yet" : `${(c.uptime90 * 100).toFixed(2)}% uptime`}</span>
                        <span>Today</span>
                      </div>
                    </CardContent>
                  </div>
                ))}
            </Card>
          </div>
        ))
      )}

      <div className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">Past incidents</h2>
        {page.past.length === 0 ? (
          <p className="text-muted-foreground">No incidents in the last 14 days.</p>
        ) : (
          page.past.map((i) => <Incident key={i.id} incident={i} />)
        )}
      </div>
    </div>
  );
}

function Dot({ state, className }: { state: StatusPage["status"]; className?: string }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full", TONE_DOT[stateTone(state)], className)} />;
}

const STATUS_LABEL: Record<StatusIncident["status"], string> = {
  investigating: "Investigating",
  identified: "Identified",
  monitoring: "Monitoring",
  resolved: "Resolved",
};

function Incident({ incident }: { incident: StatusIncident }) {
  return (
    <Card className="rounded-2xl">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Dot state={incident.resolvedAt ? "operational" : incident.impact} />
          {incident.title}
          <Badge variant="secondary">{STATUS_LABEL[incident.status]}</Badge>
        </CardTitle>
        <CardDescription>
          {when(incident.startedAt)}
          {incident.resolvedAt && ` to ${when(incident.resolvedAt)}`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-4">
          {incident.updates.map((u) => (
            <li key={u.createdAt} className="flex flex-col gap-1 text-sm">
              <span className="font-medium">
                {STATUS_LABEL[u.status]} <span className="font-normal text-muted-foreground">· {when(u.createdAt)}</span>
              </span>
              <span className="text-muted-foreground whitespace-pre-line">{u.body}</span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
