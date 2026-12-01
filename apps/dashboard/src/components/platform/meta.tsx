"use client";

import { PLANS, type PlanId } from "@workforce/shared";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** "AC" for "Acme Corp"; "?" when there is nothing to show. */
export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";

/** Square for an organization, round for a person, as in the workspace switcher and NavUser. The name beside it carries who it is. */
export function PlatformAvatar({ name, kind, className }: { name: string; kind: "organization" | "person"; className?: string }) {
  const square = kind === "organization";
  return (
    <Avatar className={cn("size-8", square && "rounded-md after:rounded-md", className)} aria-hidden>
      <AvatarFallback className={cn("bg-primary/10 text-xs font-medium text-primary", square && "rounded-md")}>{initialsOf(name)}</AvatarFallback>
    </Avatar>
  );
}

/** Free is outlined; paid plans are filled, so paying organizations stand out in a list. */
export function PlanBadge({ plan }: { plan: PlanId }) {
  return <Badge variant={plan === "free" ? "outline" : "secondary"}>{PLANS[plan].name}</Badge>;
}

export const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const count = (v: number) => v.toLocaleString("en-US");

/** Provider failure rate (last 24 hours) at or above which the dashboard and Health raise it. */
export const PROVIDER_FAILURE_ALERT = 0.05;
