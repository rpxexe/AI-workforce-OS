"use client";

import type { ComponentProps } from "react";
import { CalendarDayButton } from "@/components/ui/calendar";
import { cn } from "@/lib/utils";

/** A day of the month grid, with a dot per meeting (up to three) under the date. */
export function BookedDayButton({ children, count, ...props }: ComponentProps<typeof CalendarDayButton> & { count: number }) {
  return (
    <CalendarDayButton
      {...props}
      className={cn(
        "data-[selected-single=true]:hover:bg-primary/90 data-[selected-single=true]:hover:text-primary-foreground dark:data-[selected-single=true]:hover:text-primary-foreground",
        props.className,
      )}
    >
      {children}
      {count > 0 && (
        <span className="flex gap-0.5" aria-label={`${count} ${count === 1 ? "meeting" : "meetings"}`}>
          {Array.from({ length: Math.min(count, 3) }, (_, i) => (
            <span key={i} className="size-1 rounded-full bg-primary [[data-selected-single=true]_&]:bg-primary-foreground" />
          ))}
        </span>
      )}
    </CalendarDayButton>
  );
}
