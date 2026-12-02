"use client";

import type { StatusPage } from "@workforce/shared";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type Day = StatusPage["components"][number]["days"][number];

const LEVEL_BAR: Record<Day["level"], string> = {
  none: "bg-muted",
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
};

const pct = (u: number) => `${(u * 100).toFixed(2)}%`;

/** 90 day-bars, oldest first; phones show the last 30. Each bar's tooltip has the date, uptime and incidents. */
export function StatusBars({ days }: { days: Day[] }) {
  return (
    <TooltipProvider delayDuration={100}>
      <div className="flex h-8 items-stretch gap-[2px]" aria-hidden>
        {days.map((d, i) => (
          <Tooltip key={d.day}>
            <TooltipTrigger asChild>
              <span className={cn("flex-1 rounded-[2px] transition-opacity hover:opacity-70", LEVEL_BAR[d.level], i < days.length - 30 && "hidden sm:block")} />
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              <p className="font-medium">{new Date(`${d.day}T00:00:00Z`).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" })}</p>
              <p>{d.uptime === null ? "No data" : `${pct(d.uptime)} uptime`}</p>
              {d.incidents.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
    </TooltipProvider>
  );
}
