"use client";

import type { DashboardSummary } from "@workforce/shared";
import { ChevronDown, Circle, CircleCheck, Compass, X } from "lucide-react";
import Link from "next/link";
import { startTour } from "@/components/tour/guided-tour";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { setupSteps } from "@/lib/setup-steps";
import { useStored, writeStored } from "@/lib/stored";
import { TOUR_NAMES } from "@/lib/tours";

/** The dashboard's first card for a new workspace: five steps to a live employee, each with a guided tour. */
export function GetStarted({ data, workspaceId, isAdmin }: { data: DashboardSummary; workspaceId: string; isAdmin: boolean }) {
  const key = `get-started-dismissed:${workspaceId}`;
  const dismissed = useStored("local", key) !== null;
  const steps = setupSteps(data);
  const done = steps.filter((s) => s.done);
  const todo = steps.filter((s) => !s.done);
  if (dismissed || todo.length === 0) return null;
  const employeeId = data.employees.list[0]?.id ?? null;
  const next = todo[0]!;

  const row = (s: (typeof steps)[number]) => (
    <Item key={s.key} variant="outline" size="sm" className={s.done ? "opacity-70" : undefined}>
      <ItemMedia variant="icon">{s.done ? <CircleCheck className="text-success" aria-label="Done" /> : <Circle className="text-muted-foreground" aria-label="To do" />}</ItemMedia>
      <ItemContent>
        <ItemTitle className={s.done ? "line-through" : undefined}>{s.title}</ItemTitle>
        <ItemDescription>{s.description}</ItemDescription>
      </ItemContent>
      {/* Members can read the steps; only admins can do them. */}
      {!s.done && isAdmin && (
        <ItemActions>
          <Button variant="ghost" size="sm" asChild>
            <Link href={s.href}>Open</Link>
          </Button>
          <Button variant={s === next ? "default" : "outline"} size="sm" onClick={() => startTour(s.key, employeeId, { done: done.map((d) => d.key) })}>
            <Compass aria-hidden />
            {TOUR_NAMES.showMe}
          </Button>
        </ItemActions>
      )}
    </Item>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{TOUR_NAMES.checklist}</CardTitle>
        <CardDescription>{TOUR_NAMES.checklistHint}</CardDescription>
        <CardAction className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => startTour("welcome", employeeId)}>
            {TOUR_NAMES.welcome}
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Hide Getting started" onClick={() => writeStored("local", key, "1")}>
            <X aria-hidden />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Progress value={(done.length / steps.length) * 100} className="h-2" aria-label="Setup progress" />
          <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
            {done.length} of {steps.length} done
          </span>
        </div>
        <ItemGroup className="gap-2">{todo.map(row)}</ItemGroup>
        {done.length > 0 && (
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="group w-fit">
                <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" aria-hidden />
                Done ({done.length})
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ItemGroup className="mt-2 gap-2">{done.map(row)}</ItemGroup>
            </CollapsibleContent>
          </Collapsible>
        )}
      </CardContent>
    </Card>
  );
}
