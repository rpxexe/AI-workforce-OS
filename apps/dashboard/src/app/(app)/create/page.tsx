"use client";

import { Skeleton as Skullet } from "skullet/react";
import { useAuth } from "@/lib/auth-client";
import type { DashboardSummary } from "@workforce/shared";
import { ATTENTION_DEFAULTS, DASHBOARD_DAYS } from "@workforce/shared";
import { ArrowRight, Inbox, LayoutDashboard, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DescribeComposer } from "@/components/employees/describe-composer";
import { EmployeeAvatar, StatusBadge, formatDate } from "@/components/employees/meta";
import { TemplateGallery } from "@/components/employees/template-gallery";
import { GetStarted } from "@/components/get-started";
import { ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useApiQuery } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE: DashboardSummary = {
  days: DASHBOARD_DAYS,
  conversations: 0,
  handoffs: 0,
  handoffRate: null,
  previousHandoffRate: null,
  open: { queue: 0, assigned: 0, humanActive: 0 },
  setup: { knowledgeSources: 1, testChats: 1, channels: 1 },
  quality: { evaluations: 0, averageScore: null, passRate: null, failures: 0, topFailure: null },
  employees: {
    counts: { ACTIVE: 4, PAUSED: 0, DRAFT: 0, ARCHIVED: 0 },
    list: Array.from({ length: 4 }, (_, i) => ({
      id: `sample-${i}`,
      tags: [],
      name: "Sample employee",
      role: "Customer support agent",
      description: "",
      avatar: "bot",
      language: "en",
      status: "ACTIVE",
      latestVersion: 1,
      publishedVersion: 1,
      updatedAt: "2026-01-01T00:00:00.000Z",
    })),
  },
  attention: ATTENTION_DEFAULTS,
  billing: { planName: "", periodEnd: "2026-01-01T00:00:00.000Z", workspaceUsd: 0, organizationUsd: 0, usdToInr: null, limits: [] },
};

// Quick create: hire the next AI employee by describing it, then the setup checklist and the employees worked on last.
// The numbers live on the dashboard.

export default withWorkspace(function QuickCreatePage({ workspace }) {
  const isAdmin = useIsAdmin();
  const firstName = useAuth().user?.name.split(" ")[0];
  const { data, error, reload } = useApiQuery<DashboardSummary>(`/workspaces/${workspace.id}/dashboard?days=${DASHBOARD_DAYS}`);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 pb-6">
      <section aria-labelledby="hire-title" className="relative isolate flex flex-col items-center gap-8 pt-6 md:pt-12">
        {/* A soft glow in the theme's primary color behind the heading and box. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 mx-auto h-72 max-w-2xl rounded-full bg-primary/15 blur-3xl" />
        <div className="flex flex-col items-center gap-3 text-center">
          {/* Where the team stands, once the numbers load; nothing before, so the heading does not jump. */}
          <p className="h-5 text-sm text-muted-foreground">{data && teamLine(data.employees.counts)}</p>
          <h1 id="hire-title" className="text-3xl font-semibold tracking-tight text-balance md:text-4xl">
            {firstName ? (
              <>
                Who are you hiring today, <span className="text-primary">{firstName}</span>?
              </>
            ) : (
              "Who are you hiring today?"
            )}
          </h1>
          <p className="max-w-xl text-sm text-balance text-muted-foreground md:text-base">
            Describe the job in plain words. We draft the AI employee; you check it before anything goes live.
          </p>
        </div>

        {isAdmin ? (
          <HireBox workspaceId={workspace.id} />
        ) : (
          <p className="text-center text-sm text-muted-foreground">Only organization admins can create AI employees. Ask one to hire the next.</p>
        )}
      </section>

      {error && !data ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="create-home" label="Loading your team">
          {(data) => (
            <div className="flex flex-col gap-10">
              {data.open.queue > 0 && (
                <Item variant="outline" size="sm" className="border-warning/40 bg-warning/5">
                  <ItemMedia variant="icon">
                    <Inbox className="text-warning" aria-hidden />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>
                      {data.open.queue} {data.open.queue === 1 ? "conversation is" : "conversations are"} waiting for a person
                    </ItemTitle>
                  </ItemContent>
                  <ItemActions>
                    <Button variant="outline" size="sm" asChild>
                      <Link href="/conversations">Open inbox</Link>
                    </Button>
                  </ItemActions>
                </Item>
              )}
              {/* Side by side on wide screens; either one alone takes the full width. */}
              <div className="grid items-start gap-6 lg:auto-cols-fr lg:grid-flow-col">
                <GetStarted data={data} workspaceId={workspace.id} isAdmin={isAdmin} />
                <RecentEmployees data={data} />
              </div>
            </div>
          )}
        </Skullet>
      )}
    </div>
  );
});

/** The describe box and the templates under it: sending hands the description to New employee, which drafts it at once. */
/** "3 employees working · 1 draft", or a first-hire nudge for an empty team. */
function teamLine(counts: DashboardSummary["employees"]["counts"]) {
  const parts = [
    counts.ACTIVE > 0 && `${counts.ACTIVE} ${counts.ACTIVE === 1 ? "employee" : "employees"} working`,
    counts.PAUSED > 0 && `${counts.PAUSED} paused`,
    counts.DRAFT > 0 && `${counts.DRAFT} ${counts.DRAFT === 1 ? "draft" : "drafts"}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Your team is empty: start with your first hire";
}

function HireBox({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const submit = () => router.push(`/employees/new?describe=${encodeURIComponent(text.trim())}`);

  return (
    <div className="flex w-full flex-col gap-6">
      <div className="mx-auto w-full max-w-3xl">
        <DescribeComposer workspaceId={workspaceId} value={text} onChange={setText} onSubmit={submit} className="shadow-lg" />
      </div>
      <div className="flex flex-col gap-3">
        <p className="text-center text-xs font-medium text-muted-foreground">Or start from a template</p>
        <TemplateGallery workspaceId={workspaceId} columns="lg:grid-cols-4" />
      </div>
    </div>
  );
}

/** The employees the team worked on last; the dashboard has the numbers. */
function RecentEmployees({ data }: { data: DashboardSummary }) {
  const list = data.employees.list.slice(0, 5);
  if (list.length === 0) return null;
  return (
    <section aria-labelledby="recent-title" className="flex flex-col gap-3">
      <div className="flex items-center gap-2 px-1">
        <Users className="size-4 text-muted-foreground" aria-hidden />
        <h2 id="recent-title" className="text-sm font-medium text-muted-foreground">
          Recent employees
        </h2>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/dashboard">
              <LayoutDashboard aria-hidden />
              Dashboard
            </Link>
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/employees">
              View all
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        </div>
      </div>
      <ItemGroup className="overflow-hidden rounded-lg border">
        {list.map((e, i) => (
          <Item key={e.id} size="sm" asChild className={cn("rounded-none px-(--card-pad) [--card-pad:max(1rem,var(--radius))] hover:bg-muted/50", i > 0 && "border-t")}>
            <Link href={`/employees/${e.id}`}>
              <ItemMedia>
                <EmployeeAvatar avatar={e.avatar} />
              </ItemMedia>
              <ItemContent className="min-w-0">
                <ItemTitle className="truncate">{e.name}</ItemTitle>
                <ItemDescription className="truncate">{e.role}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <span className="hidden text-xs text-muted-foreground sm:inline">{formatDate(e.updatedAt)}</span>
                <StatusBadge status={e.status} />
              </ItemActions>
            </Link>
          </Item>
        ))}
      </ItemGroup>
    </section>
  );
}
