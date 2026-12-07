"use client";

import { useUser } from "@clerk/nextjs";
import type { DashboardSummary } from "@workforce/shared";
import { DASHBOARD_DAYS } from "@workforce/shared";
import { ArrowRight, ChartColumn, Inbox, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DescribeComposer } from "@/components/employees/describe-composer";
import { EmployeeAvatar, StatusBadge, formatDate } from "@/components/employees/meta";
import { STARTER_TEMPLATES } from "@/components/employees/starter-templates";
import { GetStarted } from "@/components/get-started";
import { ErrorState, LoadingState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useApiQuery } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";

// Home: hire the next AI employee by describing it, then the setup checklist and the employees worked on last.
// The numbers live on Overview.

export default withWorkspace(function HomePage({ workspace }) {
  const isAdmin = useIsAdmin();
  const firstName = useUser().user?.firstName;
  const { data, error, reload } = useApiQuery<DashboardSummary>(`/workspaces/${workspace.id}/dashboard?days=${DASHBOARD_DAYS}`);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-10 py-6 md:py-12">
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-balance md:text-3xl">
          {firstName ? `Who are you hiring today, ${firstName}?` : "Who are you hiring today?"}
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

      {error && !data ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : !data ? (
        <LoadingState rows={5} />
      ) : (
        <>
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
          <GetStarted data={data} workspaceId={workspace.id} isAdmin={isAdmin} />
          <RecentEmployees data={data} />
        </>
      )}
    </div>
  );
});

/** The describe box: sending hands the description to New employee, which drafts it with the chosen modes at once. */
function HireBox({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const submit = () => router.push(`/employees/new?describe=${encodeURIComponent(text.trim())}`);

  return (
    <div className="flex flex-col gap-4">
      <DescribeComposer workspaceId={workspaceId} value={text} onChange={setText} onSubmit={submit} />
      <div className="flex flex-wrap justify-center gap-2">
        {STARTER_TEMPLATES.map((t) => (
          <Button key={t.label} type="button" variant={text === t.text ? "secondary" : "outline"} size="sm" className="rounded-full" onClick={() => setText(t.text)}>
            <t.icon aria-hidden />
            {t.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** The employees the team worked on last; Overview has the numbers. */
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
            <Link href="/overview">
              <ChartColumn aria-hidden />
              Overview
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
