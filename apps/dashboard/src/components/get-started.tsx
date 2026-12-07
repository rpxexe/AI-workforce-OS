"use client";

import type { DashboardSummary } from "@workforce/shared";
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { setupSteps } from "@/lib/setup-steps";
import { useStored, writeStored } from "@/lib/stored";
import { cn } from "@/lib/utils";

/**
 * The home page checklist: five steps to a live employee, each ticked from the workspace's real data; a step opens the
 * page where it is done. Gone once every step is done or the workspace dismisses it.
 */
export function GetStarted({ data, workspaceId, isAdmin }: { data: DashboardSummary; workspaceId: string; isAdmin: boolean }) {
  const dismissKey = `get-started-dismissed:${workspaceId}`;
  const dismissed = useStored("local", dismissKey) !== null;
  const steps = setupSteps(data);
  if (dismissed || steps.every((s) => s.done)) return null;

  return (
    <section aria-labelledby="checklist-title" className="flex flex-col gap-3">
      <div className="flex items-center gap-2 px-1">
        <CircleCheck className="size-4 text-muted-foreground" aria-hidden />
        <h2 id="checklist-title" className="text-sm font-medium text-muted-foreground">
          Checklist
        </h2>
        <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" onClick={() => writeStored("local", dismissKey, "1")}>
          Dismiss
        </Button>
      </div>
      <ItemGroup className="overflow-hidden rounded-lg border">
        {steps.map((s, i) => {
          const row = (
            <>
              <ItemMedia>
                {/* Ticked from the data, not by hand. */}
                <Checkbox checked={s.done} tabIndex={-1} aria-label={s.done ? "Done" : "To do"} className="pointer-events-none size-5 rounded-md" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle className={cn(s.done && "text-muted-foreground line-through")} title={s.description}>
                  {s.title}
                </ItemTitle>
              </ItemContent>
            </>
          );
          const className = cn("rounded-none px-(--card-pad) [--card-pad:max(1rem,var(--radius))]", i > 0 && "border-t");
          // Members can read the steps; only admins can do them.
          return isAdmin && !s.done ? (
            <Item key={s.key} size="sm" asChild className={cn(className, "hover:bg-muted/50")}>
              <Link href={s.href}>{row}</Link>
            </Item>
          ) : (
            <Item key={s.key} size="sm" className={className}>
              {row}
            </Item>
          );
        })}
      </ItemGroup>
    </section>
  );
}
