"use client";

import type { StatusPage } from "@workforce/shared";
import { useState } from "react";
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
const date = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" });

/**
 * 90 day-bars, oldest first; phones show the last 30. One tooltip per row follows the pointer (or a tap), instead of
 * a tooltip per bar. Screen readers get the same facts as text: uptime and every day that had an incident or a dip.
 */
export function StatusBars({ name, days }: { name: string; days: Day[] }) {
  const [active, setActive] = useState<number | null>(null);
  const day = active === null ? null : days[active];
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const bar = (e.target as HTMLElement).closest<HTMLElement>("[data-day]");
    setActive(bar ? Number(bar.dataset.day) : null);
  };
  const notable = days.filter((d) => d.incidents.length || (d.level !== "none" && d.level !== "success"));

  return (
    <>
      <TooltipProvider delayDuration={0}>
        <Tooltip open={day !== null}>
          <TooltipTrigger asChild>
            <div aria-hidden className="flex h-8 items-stretch gap-[2px]" onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setActive(null)}>
              {days.map((d, i) => (
                <span
                  key={d.day}
                  data-day={i}
                  className={cn("flex-1 rounded-[2px]", LEVEL_BAR[d.level], active === i && "opacity-70", i < days.length - 30 && "hidden sm:block")}
                />
              ))}
            </div>
          </TooltipTrigger>
          {day && (
            <TooltipContent className="max-w-64">
              <p className="font-medium">{date(day.day)}</p>
              <p>{day.uptime === null ? "No data" : `${pct(day.uptime)} uptime`}</p>
              {day.incidents.map((t, n) => (
                <p key={`${n}-${t}`}>{t}</p>
              ))}
            </TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>
      <div className="sr-only">
        <p>{name}, last 90 days:</p>
        {notable.length === 0 ? (
          <p>No incidents or dips.</p>
        ) : (
          <ul>
            {notable.map((d) => (
              <li key={d.day}>
                {date(d.day)}: {d.uptime === null ? "no data" : `${pct(d.uptime)} uptime`}
                {d.incidents.length > 0 && `, ${d.incidents.join("; ")}`}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
