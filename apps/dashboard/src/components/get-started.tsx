"use client";

import type { DashboardSummary } from "@workforce/shared";
import { CircleCheck, Compass, Lock, SkipForward, Undo2, X } from "lucide-react";
import Link from "next/link";
import { startTour } from "@/components/tour/guided-tour";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { currentStep, parseSkipped, setupSteps, skippedKey, type SetupStep } from "@/lib/setup-steps";
import { useStored, writeStored } from "@/lib/stored";
import { TOUR_NAMES, type TourId } from "@/lib/tours";
import { cn } from "@/lib/utils";

/**
 * The dashboard's first card for a new workspace: five steps to a live employee, one at a time. The current step has
 * its guided tour, a link and Skip; later steps wait their turn; skipped steps can be picked up again.
 */
export function GetStarted({ data, workspaceId, isAdmin }: { data: DashboardSummary; workspaceId: string; isAdmin: boolean }) {
  const dismissKey = `get-started-dismissed:${workspaceId}`;
  const skipKey = skippedKey(workspaceId);
  const dismissed = useStored("local", dismissKey) !== null;
  const skipped = parseSkipped(useStored("local", skipKey));
  const steps = setupSteps(data);
  const done = steps.filter((s) => s.done);
  if (dismissed || done.length === steps.length) return null;
  const current = currentStep(steps, skipped);
  const employeeId = data.employees.list[0]?.id ?? null;

  const setSkipped = (next: TourId[]) => writeStored("local", skipKey, next.length ? JSON.stringify(next) : null);
  const tour = (s: SetupStep) => startTour(s.key, employeeId, { done: [...done.map((d) => d.key), ...skipped.filter((k) => k !== s.key)], skipKey });

  const row = (s: SetupStep, index: number) => {
    const isSkipped = !s.done && skipped.includes(s.key);
    const isCurrent = s === current;
    // Waiting for an earlier step: shown, but nothing to do yet.
    const locked = !s.done && !isSkipped && !isCurrent;
    return (
      <Item
        key={s.key}
        variant="outline"
        size="sm"
        aria-current={isCurrent ? "step" : undefined}
        className={cn(isCurrent ? "border-primary/50 bg-muted/40" : "opacity-70", locked && "opacity-50")}
      >
        <ItemMedia variant="icon">
          {s.done ? (
            <CircleCheck className="text-success" aria-label="Done" />
          ) : isSkipped ? (
            <SkipForward className="text-muted-foreground" aria-label="Skipped" />
          ) : locked ? (
            <Lock className="text-muted-foreground" aria-label="Later" />
          ) : (
            <span className="text-sm font-semibold tabular-nums" aria-label={`Step ${index + 1}`}>
              {index + 1}
            </span>
          )}
        </ItemMedia>
        <ItemContent>
          <ItemTitle className={s.done ? "line-through" : undefined}>
            {s.title}
            {isSkipped && <Badge variant="outline">Skipped</Badge>}
          </ItemTitle>
          {(isCurrent || isSkipped) && <ItemDescription>{s.description}</ItemDescription>}
        </ItemContent>
        {/* Members can read the steps; only admins can do them. */}
        {isAdmin && isCurrent && (
          <ItemActions>
            <Button variant="ghost" size="sm" onClick={() => setSkipped([...skipped, s.key])}>
              <SkipForward aria-hidden />
              Skip
            </Button>
            <Button variant="ghost" size="sm" asChild>
              <Link href={s.href}>Open</Link>
            </Button>
            <Button size="sm" onClick={() => tour(s)}>
              <Compass aria-hidden />
              {TOUR_NAMES.showMe}
            </Button>
          </ItemActions>
        )}
        {isAdmin && isSkipped && (
          <ItemActions>
            <Button variant="outline" size="sm" onClick={() => setSkipped(skipped.filter((k) => k !== s.key))}>
              <Undo2 aria-hidden />
              Do it now
            </Button>
          </ItemActions>
        )}
      </Item>
    );
  };

  const at = current ? steps.indexOf(current) + 1 : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{TOUR_NAMES.checklist}</CardTitle>
        <CardDescription>
          {at ? `Step ${at} of ${steps.length}: ${current!.title}.` : "You skipped the rest. Pick a step up again any time."} {TOUR_NAMES.checklistHint}
        </CardDescription>
        <CardAction className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => startTour("welcome", employeeId)}>
            {TOUR_NAMES.welcome}
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Hide Getting started" onClick={() => writeStored("local", dismissKey, "1")}>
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
        <ItemGroup className="gap-2">{steps.map(row)}</ItemGroup>
      </CardContent>
    </Card>
  );
}
